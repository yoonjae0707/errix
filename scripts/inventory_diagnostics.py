#!/usr/bin/env python3
"""Compare official identifier inventories with the published catalog.

Inventory entries are identifiers only; they are not counted as supported errors.
  python3 scripts/inventory_diagnostics.py <dir with diagnosticMessages.json (TypeScript 5.9.3),
      compiler.properties (JDK 21 GA), errors.md (Node 22.24.0), exceptions.rst (CPython 3.13.5)>
"""
import json, pathlib, re, sys

root = pathlib.Path(__file__).resolve().parents[1]
refs = pathlib.Path(sys.argv[1])
entries = [e for p in (root / 'src/data').glob('*.json') if p.name not in ('nu-types.json', 'python-hierarchy.json')
           for e in json.loads(p.read_text())]
of = lambda language: [e for e in entries if e['language'] == language]
ids = lambda language: {i for e in of(language) for i in [e['name'], *e.get('spec_ids', [])]}

typescript = json.loads((refs / 'diagnosticMessages.json').read_text())
ts = {f"TS{v['code']}": v['category'] for v in typescript.values()}
javac = {k.replace('compiler.', 'compiler.') for k in re.findall(
    r'^(compiler\.(?:err|warn)\.[\w.-]+?)\s*=', (refs / 'compiler.properties').read_text(), re.M)}
node_section = (refs / 'errors.md').read_text()
node = set(re.findall(r'^### `(ERR_[A-Z0-9_]+)`', node_section, re.M))
python = set(re.findall(r'^\.\. exception:: (\w+)', (refs / 'exceptions.rst').read_text(), re.M))
text = {l: ' '.join(ids(l)) + ' ' + ' '.join(m for e in of(l) for m in e['messages']) for l in ('javascript', 'python')}

rows = [
    ('TypeScript 5.9.3 diagnostics (Error)', {c for c, k in ts.items() if k == 'Error'}, ids('typescript')),
    ('TypeScript 5.9.3 diagnostics (all categories)', set(ts), ids('typescript')),
    ('javac 21 err/warn resource keys', javac, ids('java')),
    ('Node.js 22.24.0 ERR_* headings', node, {c for c in node if re.search(rf'\b{c}\b', text['javascript'])}),
    ('CPython 3.13.5 declared exceptions', python, {c for c in python if re.search(rf'\b{c}\b', text['python'])}),
]
failures = 0
for label, official, covered in rows:
    print(f'{label}\t{len(official)}\t{len(official & covered)}')
for code in sorted(ids('typescript')):
    if re.fullmatch(r'TS\d+', code) and code not in ts:
        print('UNKNOWN typescript', code); failures += 1
for key in sorted(ids('java')):
    if key.startswith('compiler.') and key not in javac:
        print('UNKNOWN javac', key); failures += 1
for code in sorted(set(re.findall(r'\bERR_[A-Z0-9_]+\b', text['javascript']))):
    if code not in node_section:
        print('UNKNOWN node', code); failures += 1
out = root / 'docs/inventory'
out.mkdir(exist_ok=True)
for name, official, covered in (('typescript', set(ts), ids('typescript')), ('javac', javac, ids('java')),
                                ('node', node, rows[3][2])):
    (out / f'{name}.tsv').write_text('identifier\tstatus\n' + ''.join(
        f"{c}\t{'CATALOG' if c in covered else 'INVENTORY'}\n" for c in sorted(official)))
sys.exit(1 if failures else 0)
