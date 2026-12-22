"""Reclassify the complete DEV-002 Nu fixture output against DEV-003 rules."""
import argparse
from collections import Counter
import csv
from hashlib import sha256
import json
from pathlib import Path
import re
from survey_diagnostics import ROOT, normalized, write_tsv

SLOTS = {'{quoted}': r'"[^"\r\n]{0,256}"', '{number}': r'[0-9]{1,9}', '{tail}': r'.{0,1500}'}
REVIEW_NAMES = [
    ('aria', r'\b(?:aria-[\w-]+|role|accessibility)\b', 'Match ARIA role/property and host element before authoring repair fixtures.'),
    ('embedded-format', r'\b(?:svg|mathml|rdfa|itemscope|itemprop|its-)\b', 'Review the respective embedded format and add a fixture before enabling search.'),
    ('attribute', r'\b(?:attribute|value|datatype)\b', 'Identify the constrained attribute and datatype, then validate the repair in Nu.'),
    ('document-structure', r'\b(?:element|doctype|tag|heading|document|table)\b', 'Inspect the affected content-model or parser rule and validate distinct before/after markup.'),
    ('syntax-encoding', r'\b(?:character|encoding|charset|comment|unicode|code point|eof)\b', 'Trace the tokenizer or encoding path and build a byte or character-level fixture.'),
]
NON_TARGET = re.compile(r'^(?:css:|cannot recover after last error|io error|internal error|checking completed|document checking completed)', re.I)


def diagnostic_catalog():
    path = ROOT / 'src/data'
    catalog = json.loads((path / 'html.json').read_text())
    types = json.loads((path / 'nu-types.json').read_text())
    rules = []
    for rule in types:
        parts = re.split(r'(\{quoted\}|\{number\}|\{tail\})', rule['template'])
        rules.append((rule, re.compile(''.join(SLOTS.get(token, re.escape(token)) for token in parts))))
    literals = [(entry['severity'], normalized(message), entry['id']) for entry in catalog
                if entry['verification']['status'] == 'example-verified' for message in entry['messages']]
    fragments = [(entry['severity'], re.compile(r'(?<![\w-])'+re.escape(normalized(pattern['text']))+r'(?![\w-])'), entry['id'])
                 for entry in catalog for pattern in entry.get('patterns', []) if pattern['status'] == 'observed']
    return catalog, rules, literals, fragments


def classify(severity, message, rules, literals, fragments, fingerprint):
    value = normalized(message)
    exact = sorted({entry for level, literal, entry in literals if severity == level and value == literal})
    template = next((rule for rule, pattern in rules if severity == rule['level'] and pattern.fullmatch(value)), None)
    fragment = sorted({entry for level, pattern, entry in fragments if severity == level and pattern.search(value)})
    group = f'raw:{fingerprint}'
    if template:
        return template['type'], 'supported', exact, exact or [template['entry']], ''
    if exact or fragment:
        entries = exact or fragment
        return 'catalog:' + entries[0], 'supported', exact, entries, ''
    if severity == 'fatal' or NON_TARGET.search(value):
        return group, 'out-of-scope', [], [], 'CSS diagnostics, infrastructure and follow-on recovery direct users to the primary checker or error.'
    for category, pattern, action in REVIEW_NAMES:
        if re.search(pattern, value):
            return group, category, [], [], action
    return group, 'manual-review', [], [], 'Identify and reproduce the diagnostic at its Nu source before adding a repair entry.'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--nu-batches', required=True, type=Path)
    args = parser.parse_args()
    docs = ROOT / 'docs/coverage'
    previous = {}
    csv.field_size_limit(2_000_000)
    with (docs / 'nu-observed.tsv').open() as original:
        for row in csv.DictReader(original, delimiter='\t'):
            previous[(row['severity'], row['message_fingerprint'])] = row
    messages = {}
    for batch in args.nu_batches.glob('nu-suite-*.json'):
        for item in json.loads(batch.read_text())['messages']:
            message = item['message']
            key = (item.get('subType', item['type']), sha256(message.encode()).hexdigest()[:16])
            messages[key] = message
    if set(previous) != set(messages):
        raise SystemExit('Nu batches must match the complete DEV-002 inventory.')

    catalog, rules, literals, fragments = diagnostic_catalog()
    by_code = {code: entry for entry in catalog for code in entry.get('spec_ids', [])}
    with (docs / 'whatwg-parse-errors.tsv').open() as original:
        spec = list(csv.DictReader(original, delimiter='\t'))
    write_tsv(docs / 'whatwg-dev003.tsv', ('code', 'search', 'catalog_id', 'verification', 'reason', 'standard'),
              ((row['code'], 'supported', by_code['parse-error-'+row['code']]['id'],
                by_code['parse-error-'+row['code']]['verification']['status'],
                by_code['parse-error-'+row['code']]['verification'].get('note', row['reason']), row['standard'])
               for row in spec))

    rows = []
    for (severity, fingerprint), original in sorted(previous.items()):
        group, status, exact, mapped, plan = classify(severity, messages[severity, fingerprint], rules, literals, fragments, fingerprint)
        rows.append((severity, fingerprint, original['occurrences'], 'mapped' if original['catalog_ids'] else 'unmatched',
                     group, status, ','.join(exact), ','.join(mapped), plan))
    write_tsv(docs / 'nu-dev003.tsv', ('severity', 'message_fingerprint', 'occurrences', 'dev002_status',
                                     'normalized_group', 'classification', 'literal_catalog_ids', 'semantic_catalog_ids',
                                     'next_action'), rows)
    print('Rows', len(rows), 'strict literal', sum(bool(row[6]) for row in rows),
          'semantic outputs', sum(bool(row[7]) for row in rows))
    print('Prior unmatched', Counter(row[5] for row in rows if row[3] == 'unmatched'))
    groups = {(row[0], row[4]): row[5] for row in rows}
    print('Groups', Counter(groups.values()))
    print('Severity by status', Counter((row[0], row[5] == 'supported') for row in rows))


if __name__ == '__main__':
    main()
