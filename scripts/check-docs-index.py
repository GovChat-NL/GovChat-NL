#!/usr/bin/env python3
"""Controleer het documentatie-overzicht.

- Elke relatieve link in README.md en docs/README.md moet naar een bestaand bestand wijzen (fout).
- Elk document in docs/ hoort in docs/README.md te staan (waarschuwing; fout met --strict).
"""

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
INDEX = ROOT / "docs" / "README.md"
CHECKED = (ROOT / "README.md", INDEX)
LINK = re.compile(r"\]\(([^)\s]+)\)")


def relative_links(text):
    for link in LINK.findall(text):
        if "://" in link or link.startswith(("#", "mailto:")):
            continue
        yield link


def broken_links(document):
    text = document.read_text(encoding="utf-8")
    for link in relative_links(text):
        target = re.sub(r":\d+$", "", link.split("#", 1)[0])
        if target and not (document.parent / target).exists():
            yield link


def unindexed_documents():
    indexed = {link.split("#", 1)[0] for link in relative_links(INDEX.read_text(encoding="utf-8"))}
    for document in sorted((ROOT / "docs").glob("*.md")):
        if document.name != "README.md" and document.name not in indexed:
            yield document.name


def main(argv):
    strict = "--strict" in argv
    annotate = "--github" in argv
    errors = 0
    for document in CHECKED:
        name = document.relative_to(ROOT).as_posix()
        for link in broken_links(document):
            errors += 1
            print(f"FOUT: {name} verwijst naar {link}, maar dat bestand bestaat niet.")
    missing = list(unindexed_documents())
    for name in missing:
        message = f"docs/{name} staat niet in docs/README.md. Voeg het toe aan het overzicht."
        if strict:
            errors += 1
            print(f"FOUT: {message}")
        elif annotate:
            print(f"::warning file=docs/{name}::{message}")
        else:
            print(f"WAARSCHUWING: {message}")
    if not errors:
        print(f"Documentatie-overzicht in orde ({len(missing)} waarschuwing(en)).")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
