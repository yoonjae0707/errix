"""Build DEV-002 inventory from pinned upstream snapshots and Nu JSON batches."""
import argparse
from collections import Counter, defaultdict
import csv
from hashlib import sha256
import json
from pathlib import Path
import re
import unicodedata
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
HTML_TEST_DIRS = {'html', 'html-aria', 'html-its', 'html-math', 'html-rdfa', 'html-rdfalite', 'html-svg'}
NU = '70eb67a6b667376bea7ff6adb8002144b6b968f8'
HTML = 'dfb63a41172a0a91253f9165cf6db69cd6a396ca'
EXCERPT = str.maketrans('‘’“”', "\x27\x27\"\"")
UNSUPPORTED = {
    'eof-in-cdata': 'Nu reports open elements, without a dedicated CDATA EOF diagnostic for the fixture.',
    'eof-in-processing-instruction': 'Nu rejects <? as an unsupported construct without distinguishing EOF.',
    'incorrectly-closed-comment': 'Nu did not report a dedicated diagnostic for --!> in the authored fixture.',
    'invalid-first-character-of-processing-instruction-target': 'Nu does not distinguish the first target character.',
    'invalid-processing-instruction-target': 'Nu does not distinguish the target syntax.',
    'missing-doctype-system-identifier': 'The Nu fixture emitted a public-identifier message, so the mapping was withheld.',
    'surrogate-in-input-stream': 'An isolated surrogate is not a UTF-8 scalar; CLI bytes and parser input are different test surfaces.',
    'unknown-named-character-reference': 'Nu emitted no diagnostic for the authored unknown named-reference fixture.',
}


def normalized(value):
    return ' '.join(unicodedata.normalize('NFKC', value).casefold().translate(EXCERPT).split())


def write_tsv(path, header, rows):
    with path.open('w', encoding='utf-8', newline='') as output:
        writer = csv.writer(output, delimiter='\t', lineterminator='\n')
        writer.writerow(header)
        writer.writerows(rows)


def whatwg_rows(source, catalog):
    mapped = {code: entry['id'] for entry in catalog for code in entry.get('spec_ids', [])}
    for code in re.findall(r'<dfn data-x="parse-error-([^"]+)"', source.read_text(encoding='utf-8')):
        anchor = f'parse-error-{code}'
        entry = mapped.get(anchor)
        yield (code, 'supported' if entry else 'unsupported', entry or '',
               '' if entry else UNSUPPORTED[code],
               f'https://html.spec.whatwg.org/multipage/parsing.html#{anchor}')


def nu_diagnostics(batches, test_root, tests, catalog):
    groups = defaultdict(Counter)
    for batch in batches:
        for item in json.loads(batch.read_text(encoding='utf-8'))['messages']:
            url = urlsplit(item['url'])
            if url.scheme != 'file':
                raise ValueError(f'Unexpected diagnostic URL: {url.scheme}')
            path = Path(unquote(url.path)).relative_to(test_root).as_posix()
            if path not in tests:
                raise ValueError(f'Unexpected fixture: {path}')
            key = (item.get('subType', item['type']), item['message'])
            groups[key][path] += 1

    for (severity, message), occurrences in sorted(groups.items()):
        value = normalized(message)
        matched = []
        for entry in catalog:
            if entry['severity'] != severity:
                continue
            full_messages = map(normalized, entry['messages'])
            fragments = [normalized(p['text']) for p in entry.get('patterns', []) if p['status'] == 'observed']
            if value in full_messages or any(
                re.search(r'(?<![\w-])' + re.escape(fragment) + r'(?![\w-])', value)
                for fragment in fragments
            ):
                matched.append(entry['id'])
        first = min(occurrences)
        category = '/'.join(Path(first).parts[:2])
        reason = ('follow-on recovery message' if severity == 'fatal'
                  else 'structural variant lacks a verified repair mapping')
        identifier = sha256(message.encode()).hexdigest()[:16]
        yield (severity, identifier, sum(occurrences.values()), category,
               ','.join(matched), '' if matched else reason,
               json.dumps(occurrences, ensure_ascii=False, separators=(',', ':')))


def source_sites(nu):
    # Lexical candidates, including calls made through custom error handlers.
    # Runtime output and the fixture index complement dynamic/schema-derived messages.
    emitter = re.compile(r'\b(err|errNoCheck|error|fatalError|warn|warning|info|note|newDatatypeException|reportError)\s*\(')
    for component in ('src', 'htmlparser/src', 'jing-trang', 'css-validator'):
        for path in sorted((nu / component).rglob('*.java')):
            for line, text in enumerate(path.read_text(encoding='utf-8', errors='replace').splitlines(), 1):
                if text.lstrip().startswith(('//', '*')):
                    continue
                for match in emitter.finditer(text):
                    yield (component, path.relative_to(nu).as_posix(), line, match[1])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--snapshot', required=True, type=Path)
    parser.add_argument('--nu-batches', required=True, type=Path)
    args = parser.parse_args()
    target = ROOT / 'docs/coverage'
    target.mkdir(parents=True, exist_ok=True)
    upstream = args.snapshot.resolve(strict=True)
    nu = upstream / 'nu'
    test_root = nu / 'tests'
    catalog = json.loads((ROOT / 'src/data/html.json').read_text(encoding='utf-8'))

    whatwg = list(whatwg_rows(upstream / 'html', catalog))
    write_tsv(target / 'whatwg-parse-errors.tsv', ('code', 'status', 'catalog_id', 'reason', 'standard'), whatwg)

    expected = json.loads((test_root / 'messages.json').read_text(encoding='utf-8'))
    paths = sorted(path.relative_to(test_root).as_posix() for directory in HTML_TEST_DIRS
                   for path in (test_root / directory).rglob('*.html'))
    batches = sorted(args.nu_batches.glob('nu-suite-*.json'))
    if not batches:
        raise ValueError('No Nu CLI JSON batches found.')
    diagnostics = list(nu_diagnostics(batches, test_root, set(paths), catalog))
    by_test = Counter(path for row in diagnostics for path in json.loads(row[-1]))
    write_tsv(target / 'nu-fixtures.tsv', ('fixture', 'expectation', 'distinct_observed_outputs', 'source'), [
        (path, {'novalid': 'error', 'haswarn': 'warning', 'hasinfo': 'info', 'isvalid': 'valid'}.get(
            Path(path).stem.rsplit('-', 1)[-1], 'unspecified'),
         by_test[path], f'https://github.com/validator/validator/blob/{NU}/tests/{path}')
        for path in paths
    ])
    write_tsv(target / 'nu-observed.tsv',
              ('severity', 'message_fingerprint', 'occurrences', 'first_fixture_category',
               'catalog_ids', 'unsupported_reason', 'fixtures_with_counts'), diagnostics)
    sites = list(source_sites(nu))
    write_tsv(target / 'nu-source-sites.tsv', ('component', 'source_path', 'line', 'emitter'), sites)
    schemas = [path.relative_to(nu).as_posix() for path in sorted((nu / 'schema').rglob('*'))
               if path.suffix in ('.rnc', '.rng', '.sch') and path.is_file()]
    write_tsv(target / 'nu-schemas.tsv', ('schema',), ((path,) for path in schemas))

    clang_rows = []
    for path in sorted(upstream.glob('clang-*.td')):
        for match in re.finditer(r'(?m)^\s*def\s+(\w+)\s*:\s*(\w+)\s*<', path.read_text()):
            clang_rows.append((path.stem.removeprefix('clang-'), *match.groups(), ''))
    for component, source in [('GCC C semantics', 'c-typeck.cc'), ('GCC C parsing', 'c-parser.cc'),
                              ('GCC C++ parsing', 'parser.cc'), ('GCC C++ templates', 'pt.cc'),
                              ('GCC C++ semantics', 'typeck.cc'), ('GCC preprocessor lexical', 'lex.cc'),
                              ('GCC include handling', 'files.cc')]:
        path = upstream / f'gcc-{source}'
        for line, text in enumerate(path.read_text(encoding='utf-8').splitlines(), 1):
            for match in re.finditer(r'\b(error_at|error|warning_at|warning|pedwarn|inform|cpp_error|cpp_error_with_line)\s*\(', text):
                clang_rows.append((component, source, match[1], line))
    write_tsv(target / 'native-source-sites.tsv', ('component', 'definition_or_file', 'emitter_or_class', 'line'), clang_rows)

    py = json.loads((ROOT / 'src/data/python.json').read_text(encoding='utf-8'))
    hierarchy = json.loads((ROOT / 'src/data/python-hierarchy.json').read_text(encoding='utf-8'))
    covered = defaultdict(list)
    for entry in py:
        covered[entry['exception']].append(entry['id'])
    reasons = {
        **dict.fromkeys(('BaseException', 'Exception', 'ArithmeticError', 'LookupError', 'OSError',
                         'ConnectionError', 'UnicodeError', 'Warning'), 'Superclass represented in the hierarchy'),
        **dict.fromkeys(('BaseExceptionGroup', 'KeyboardInterrupt', 'GeneratorExit', 'SystemExit'),
                        'Control-flow signal or group, with no validated standalone repair fixture'),
        **dict.fromkeys(('MemoryError', 'SystemError', 'FloatingPointError'),
                        'Needs a reliable and safe fixture for this interpreter or a relevant extension'),
    }
    write_tsv(target / 'python-builtins.tsv', ('exception', 'direct_parents', 'catalog_ids', 'unsupported_reason'),
              ((name, ','.join(parents), ','.join(covered.get(name, [])),
                '' if name in covered else reasons.get(name, 'Reviewed; no separately verified repair fixture'))
               for name, parents in hierarchy.items()))

    severity = Counter(row[0] for row in diagnostics)
    matched = Counter(row[0] for row in diagnostics if row[4])
    print('WHATWG', len(whatwg), Counter(row[1] for row in whatwg))
    print('Nu fixtures', len(paths), 'index entries', len(set(paths) & set(expected)), 'with diagnostic', len(by_test))
    print('Nu distinct', severity, 'mapped', matched, 'emissions', sum(row[2] for row in diagnostics))
    print('Nu site candidates', len(sites), 'schema files', len(schemas))
    print('Native site candidates', Counter(row[0] for row in clang_rows))
    print('Python classes', len(hierarchy), 'with examples', len(covered))


if __name__ == '__main__':
    main()
