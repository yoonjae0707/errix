#!/usr/bin/env python3
"""Build src/data/<name>.json from catalog-src/<name>.json.

Every record with a runnable kind is executed: `bad` must reproduce `expect`
(default: messages[0]) and `good` must pass. Only then is it example-verified.
Records with kind "none" are published as definition-reviewed and need `note`.

  python3 scripts/build_catalog.py [--vnu-jar PATH] [--check] [--no-run] [file ...]
"""
import argparse, concurrent.futures, json, os, pathlib, re, subprocess, sys, tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
LANGUAGES = {'python', 'c', 'cpp', 'html', 'javascript', 'typescript', 'java', 'css'}
KINDS = {'python', 'node', 'node-esm', 'tsc', 'javac', 'java', 'gcc', 'gcc-run', 'g++', 'g++-run',
         'clang', 'clang++', 'html', 'css', 'none'}
REQUIRED = ('id', 'language', 'category', 'name', 'messages', 'title', 'cause', 'fix', 'keywords', 'checks', 'sources', 'kind')

def norm(text):
    for a, b in ('‘\'', '’\'', '“"', '”"'):
        text = text.replace(a, b)
    return ' '.join(text.split()).lower()

def run(command, cwd):
    env = {k: v for k, v in os.environ.items() if k != 'JAVA_TOOL_OPTIONS'}
    env.update(LC_ALL='C.UTF-8', NO_COLOR='1', FORCE_COLOR='0')
    try:
        done = subprocess.run(command, cwd=cwd, env=env, capture_output=True, text=True, errors='replace', timeout=40)
    except subprocess.TimeoutExpired:
        return 124, 'timeout'
    return done.returncode, done.stdout + done.stderr

def execute(kind, code, args, vnu):
    with tempfile.TemporaryDirectory() as tmp:
        d = pathlib.Path(tmp)
        def write(name):
            (d / name).write_text(code, encoding='utf-8')
            return name
        if kind == 'python':
            return run([sys.executable, *args, write('main.py')], d)
        if kind in ('node', 'node-esm'):
            return run(['node', *args, write('main.cjs' if kind == 'node' else 'main.mjs')], d)
        if kind == 'tsc':
            flags = args or ['--strict', '--target', 'es2022', '--module', 'es2022']
            return run(['tsc', '--noEmit', '--pretty', 'false', *flags, write('main.ts')], d)
        if kind in ('javac', 'java'):
            public = re.search(r'\bpublic\s+(?:final\s+|abstract\s+)?(?:class|interface|record|enum)\s+(\w+)', code)
            name = public.group(1) if public else 'Main'
            status, output = run(['javac', '-J-Duser.language=en', '-encoding', 'utf8', '-d', 'out',
                                  *(args if kind == 'javac' else []), write(name + '.java')], d)
            if kind == 'javac':
                return status, output
            if status:
                return 125, 'compile failed: ' + output
            return run(['java', '-Duser.language=en', *args, '-cp', 'out', name], d)
        if kind in ('gcc', 'g++', 'clang', 'clang++', 'gcc-run', 'g++-run'):
            cxx = kind in ('g++', 'g++-run', 'clang++')
            tool = kind.removesuffix('-run')
            source = write('main.cpp' if cxx else 'main.c')
            if not kind.endswith('-run'):
                return run([tool, *(args or ['-c']), source, '-o', 'out.o'], d)
            status, output = run([tool, *args, source, '-o', 'app'], d)
            if status:
                return 125, 'compile failed: ' + output
            return run([str(d / 'app')], d)
        if kind in ('html', 'css'):
            if not vnu:
                raise SystemExit('--vnu-jar is required for html/css records')
            extra = ['--css'] if kind == 'css' else []
            return run(['java', '-jar', vnu, *extra, *args, write('main.' + kind)], d)
    raise ValueError(kind)

def verify(record, vnu):
    kind, args = record['kind'], record.get('args', [])
    expect = record.get('expect') or record['messages'][0]
    status, output = execute(kind, record['bad'], args, vnu)
    if status == 125 or norm(expect) not in norm(output):
        return f'bad example did not show {expect!r} (exit {status}): {output.strip()[:400]}'
    status, output = execute(kind, record['good'], args, vnu)
    if status != 0 or norm(expect) in norm(output):
        return f'good example failed (exit {status}): {output.strip()[:400]}'
    return None

def versions():
    def first(command, pattern):
        try:
            found = re.search(pattern, run(command, ROOT)[1])
        except FileNotFoundError:
            return None
        return found.group(1) if found else None
    python = f'CPython {sys.version.split()[0]}'
    node = f"Node.js {first(['node', '--version'], r'v(\S+)')}"
    jdk = f"JDK {first(['javac', '-version'], r'javac (\S+)')}"
    gcc = f"GCC {first(['gcc', '-dumpfullversion'], r'([\d.]+)')}"
    clang = f"Clang {first(['clang', '--version'], r'version ([\d.]+)')}"
    tsc = f"TypeScript {first(['tsc', '--version'], r'Version (\S+)')}"
    return {'python': python, 'node': node, 'node-esm': node, 'tsc': tsc, 'javac': jdk, 'java': jdk,
            'gcc': gcc, 'gcc-run': gcc, 'g++': gcc, 'g++-run': gcc, 'clang': clang, 'clang++': clang,
            'html': 'Nu Html Checker 26.12.17', 'css': 'Nu Html Checker 26.12.17 (CSS)'}

def lint(record):
    missing = [key for key in REQUIRED if not record.get(key)]
    if missing:
        return f'missing {missing}'
    if record['language'] not in LANGUAGES or record['kind'] not in KINDS:
        return 'unknown language or kind'
    if len(record['checks']) < 2:
        return 'needs at least two specific checks'
    if record['kind'] == 'none' and not record.get('note'):
        return 'kind none needs note (why no executed example)'
    if record['kind'] != 'none' and not (record.get('bad') and record.get('good')):
        return 'runnable kind needs bad and good'
    if not all(url.startswith('https://') for url in record['sources']):
        return 'sources must be https URLs'
    return None

def publish(record, tools):
    kind = record['kind']
    ran = kind != 'none'
    out = {key: record[key] for key in ('id', 'language', 'category', 'name', 'messages', 'title', 'cause', 'fix')}
    out.update(bad=record.get('bad', ''), good=record.get('good', ''), keywords=record['keywords'],
               environment=tools[kind] if ran else record.get('environment', '공식 문서'), sources=record['sources'],
               severity=record.get('severity', 'error'), versions=[tools[kind] if ran else '공식 문서 기준'], checks=record['checks'],
               verification={'pattern': record.get('expect') or record['messages'][0], 'mode': kind,
                             'status': 'example-verified' if ran else 'definition-reviewed',
                             **({'note': record['note']} if record.get('note') else {})})
    for key in ('spec_ids', 'patterns', 'applicability', 'lifecycle', 'policies'):
        if record.get(key):
            out[key] = record[key]
    return out

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('files', nargs='*')
    parser.add_argument('--vnu-jar', default=os.environ.get('VNU_JAR'))
    parser.add_argument('--check', action='store_true', help='verify only, write nothing')
    parser.add_argument('--no-run', action='store_true', help='lint only')
    options = parser.parse_args()
    vnu = options.vnu_jar and str(pathlib.Path(options.vnu_jar).resolve())
    files = [pathlib.Path(f).resolve() for f in options.files] or sorted((ROOT / 'catalog-src').glob('*.json'))
    existing = {entry['id'] for path in (ROOT / 'src/data').glob('*.json')
                if not (ROOT / 'catalog-src' / path.name).exists()
                for entry in (json.loads(path.read_text()) if path.name not in ('nu-types.json', 'python-hierarchy.json') else [])}
    seen, failures, tools = set(), [], versions()
    for path in files:
        records = json.loads(path.read_text(encoding='utf-8'))
        for record in records:
            problem = lint(record)
            if record.get('id') in existing | seen:
                problem = problem or 'duplicate id'
            seen.add(record.get('id'))
            if problem:
                failures.append(f"{path.name}:{record.get('id')}: {problem}")
        if not options.no_run and not failures:
            runnable = [r for r in records if r['kind'] != 'none']
            with concurrent.futures.ThreadPoolExecutor(4) as pool:
                for record, problem in zip(runnable, pool.map(lambda r: verify(r, vnu), runnable)):
                    if problem:
                        failures.append(f"{path.name}:{record['id']}: {problem}")
        ran = sum(r.get('kind') != 'none' for r in records)
        print(f'{path.name}: {len(records)} records, {ran} executable')
        if not options.check and not options.no_run and not failures:
            (ROOT / 'src/data' / path.name).write_text(
                json.dumps([publish(r, tools) for r in records], ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    for failure in failures:
        print('FAIL', failure)
    sys.exit(1 if failures else 0)

if __name__ == '__main__':
    main()
