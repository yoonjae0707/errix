"""Check only repository-authored fixtures. Requires GCC/G++, Python, Java and vnu.jar."""

import argparse
from collections import Counter
import json
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
DOCUMENT = '<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>Fixture</title></head><body>{}</body></html>'


def run(command, directory):
    return subprocess.run(command, cwd=directory, text=True, capture_output=True, timeout=30)


def verify_native(entry, kind, language, source, directory, interpreter, version):
    verification = entry['verification']
    pattern = verification.get('expected_by_language', {}).get(language, verification['pattern'])
    severity = entry['severity']
    if language == 'python':
        pattern = verification.get('python_versions', {}).get(version, pattern)
        result = run([str(interpreter), '-I', '-W', 'always', *verification.get('python_flags', []), str(source)], directory)
    else:
        c = language == 'c'
        standard = verification.get('native_standards', {}).get(language, 'c17' if c else 'c++17')
        command = ['gcc' if c else 'g++', '-std=' + standard, '-fdiagnostics-color=never',
                   '-fdiagnostics-plain-output', *verification.get('native_flags', ['-pedantic-errors'])]
        if entry['category'] == 'runtime':
            command += ['-fsanitize=undefined', '-fno-sanitize-recover=undefined']
        if entry['category'] == 'compile':
            command += ['-fsyntax-only']
        sources = [str(source)]
        if extra := entry.get('extra_source'):
            secondary = directory / f'secondary.{language}'
            secondary.write_text(extra + '\n', encoding='utf-8')
            sources.append(str(secondary))
        result = run(command + sources + ['-o', 'fixture'], directory)
        if result.returncode == 0 and entry['category'] == 'runtime':
            result = run(['./fixture'], directory)
    if kind == 'good':
        return result.returncode == 0 and pattern not in result.stderr, result.stderr
    return (result.returncode != 0) == (severity == 'error') and pattern in result.stderr, result.stderr


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--vnu-jar', required=True, type=Path)
    parser.add_argument('--python', action='append', default=[], type=Path,
                        help='Additional Python executable for recorded version-matrix fixtures')
    args = parser.parse_args()
    interpreters = {}
    for interpreter in [Path(sys.executable), *args.python]:
        interpreter = interpreter.resolve(strict=True)
        reported = subprocess.check_output([str(interpreter), '--version'], text=True).strip()
        interpreters[reported.removeprefix('Python ')] = interpreter
    default_version = next(iter(interpreters))
    jar = args.vnu_jar.resolve(strict=True)
    entries = [entry for name in ('python', 'c', 'cpp', 'native', 'html')
               for entry in json.loads((ROOT / f'src/data/{name}.json').read_text())]
    reference_only = [entry for entry in entries if entry['verification']['status'] != 'example-verified']
    entries = [entry for entry in entries if entry['verification']['status'] == 'example-verified']
    failures = []
    checked = 0
    unavailable = set()
    missed_cases = 0
    by_interpreter = Counter()
    with tempfile.TemporaryDirectory(prefix='errix-', dir=ROOT.parent / 'scratch' if (ROOT.parent / 'scratch').is_dir() else None) as temp:
        directory = Path(temp)
        html_cases = []
        for entry in entries:
            languages = ('c', 'cpp') if entry['language'] == 'native' else (entry['language'],)
            for language in languages:
                matrix = entry['verification'].get('python_versions') if language == 'python' else None
                versions = tuple(matrix) if matrix else (default_version,)
                for version in versions:
                    if version not in interpreters:
                        unavailable.add(version)
                        missed_cases += 2
                        continue
                    for kind in ('bad', 'good'):
                        extension = {'python': 'py', 'cpp': 'cpp', 'c': 'c', 'html': 'html'}[language]
                        case = f"{entry['id']}-{language}-{version}-{kind}" if language == 'python' else f"{entry['id']}-{language}-{kind}"
                        case_directory = directory if language == 'html' else directory / case
                        case_directory.mkdir(exist_ok=True)
                        source = case_directory / f'{case}.{extension}'
                        code = entry[kind]
                        if language == 'html':
                            if entry['verification']['mode'] != 'document':
                                code = DOCUMENT.format(code)
                            html_cases.append((source, case, kind, entry['verification']['pattern'], entry['severity']))
                        source.write_text(code if language == 'html' else code + '\n', encoding='utf-8')
                        if language != 'html':
                            passed, diagnostics = verify_native(entry, kind, language, source, case_directory,
                                                                 interpreters[version], version)
                            checked += 1
                            if language == 'python':
                                by_interpreter[version] += 1
                            if not passed:
                                failures.append(f'{case}\n{diagnostics}')
        result = run(['java', '-jar', str(jar), '--format', 'json',
                      *[str(source) for source, *_ in html_cases]], directory)
        # Nu prints JSON to stderr and returns 1 when deliberately invalid fixtures fail.
        messages = json.loads(result.stderr)['messages']
        if result.returncode != 1 or any('url' not in item for item in messages):
            raise RuntimeError(result.stderr)
        for source, case, kind, pattern, severity in html_cases:
            actual = [(item.get('subType', item['type']), item['message']) for item in messages
                      if item['url'].endswith('/' + source.name)]
            passed = (
                not any(level in ('error', 'fatal') or (level == severity and pattern in message)
                        for level, message in actual) if kind == 'good'
                else any(level == severity and pattern in message for level, message in actual)
            )
            checked += 1
            if not passed:
                failures.append(f'{case}\n{actual!r}')
    for failure in failures:
        print(failure, file=sys.stderr)
    print(f'{checked - len(failures)}/{checked} example checks passed ({len(entries)} records)')
    print(f'{len(reference_only)} reference-only records excluded from execution')
    print('Python cases by interpreter:', dict(sorted(by_interpreter.items())))
    if unavailable:
        print(f'{missed_cases} Python matrix cases skipped; interpreters unavailable: {", ".join(sorted(unavailable))}')
    return int(bool(failures))


if __name__ == '__main__':
    sys.exit(main())
