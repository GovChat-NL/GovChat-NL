#!/usr/bin/env python3
"""Rebuild reviewed Dutch product content; error articles come from the coverage inventory.

No runtime defaults overwrite an imported or published manual. This is a repository build tool.
"""
import json
import argparse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DEST = ROOT / 'services/admin-overlay/admin/defaults'


def build(check=False):
    sections = json.loads((ROOT / 'docs/manual-content.json').read_text(encoding='utf-8'))
    inventory = json.loads((ROOT / 'docs/manual-error-inventory.json').read_text(encoding='utf-8'))
    categories = inventory['catalog']
    for category in categories:
        category['parentId'] = 'problemen'
    model = dict(schemaVersion=1, enabled=False, agentEnabled=True, autoOpen='never', profile='generic',
                 organization=dict(appName='GovChat-NL', name='', helpdeskEmail='', aiEmail='', trainingEmail='', privacyEmail='', courseUrl='', policyUrl='', incidentUrl=''),
                   title='Handleiding {{APP_NAME}}', subtitle='', reviewedAt='',
                 visibility=dict(chapters={}, topics={}, errors=True, categories={'appendix-errors': False}, articles={}), sections=sections, errorCategories=categories)
    profile = dict(organization=dict(appName='LAICA', name='Provincie Limburg', helpdeskEmail='', aiEmail='', trainingEmail='', courseUrl=''),
                   reviewRequired=['DPIA', 'juridische compliance', 'datalocatie', 'leveranciers', 'logging', 'beheerdersinzage', 'bewaartermijnen', 'modeltraining', 'kosten', 'beschikbaarheid'],
                   note='Profielgegevens controleren vóór publicatie; geen geverifieerde beleidsgaranties.')
    # Compose replaces /app/defaults with this tracked directory. Keep both build contexts equal.
    # Compatibility tombstone; the actual content must not be served as a public asset.
    tombstone = dict(title='Handleiding', subtitle='', sections=[])
    payloads = {'manual.json': model, 'manual-limburg.json': profile, 'help-content.json': tombstone}
    for folder in [DEST, ROOT / 'overlay/defaults']:
        for name, value in payloads.items():
            text = json.dumps(value, ensure_ascii=False, indent=2) + '\n'
            path = folder / name
            if check:
                if not path.exists() or path.read_text(encoding='utf-8') != text: raise SystemExit(f'Defaultinhoud niet actueel: {path.relative_to(ROOT)}')
            else:
                folder.mkdir(parents=True, exist_ok=True)
                path.write_text(text, encoding='utf-8', newline='\n')
    print(f'Content {"check OK" if check else "gebouwd"}: {len(sections)} hoofdstukken, {sum(len(s["items"]) for s in sections)} topics, {sum(len(c["articles"]) for c in categories)} catalogusartikelen')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Controleer beide defaultmappen zonder te schrijven')
    build(check=parser.parse_args().check)
