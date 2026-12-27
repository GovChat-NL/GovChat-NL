#!/usr/bin/env python3
"""Controleer dat elke instelling gedocumenteerd is.

1. Elke variabele die een Compose-bestand uit de omgeving leest (``${NAAM}``),
   staat in een ``.env*.example``. Uitzondering: de gegenereerde schakelaars
   voor de zichtbaarheid van instellingen in LibreChat v0.8.9 en v0.9.0-rc1;
   die staan in ``docs/settings-visibility-catalog-v0.8.9.md`` en
   ``docs/settings-visibility-catalog-v0.9.0-rc1.md``.
2. ``docs/beheerpaneel-instellingen.json`` beschrijft elk scherm uit de
   navigatie van GovChat Admin. Elke genoemde variabele staat in een
   ``.env*.example``, elk genoemd document bestaat, en elk instellingenbestand
   uit ``settings-export.js`` hoort bij een scherm. Een scherm zonder
   omgevingsvariabele zegt waarom (``alleenPaneel`` of ``alleenLezen``).

De controle wijzigt niets en heeft geen draaiende stack nodig.
"""
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / "docs" / "beheerpaneel-instellingen.json"
ADMIN = ROOT / "services" / "admin-overlay" / "admin"
VISIBILITY_V089 = ROOT / "docs" / "settings-visibility-catalog-v0.8.9.md"
VISIBILITY_V090RC1 = ROOT / "docs" / "settings-visibility-catalog-v0.9.0-rc1.md"

# ${NAAM}, ${NAAM:-…} of ${NAAM:?…}, maar niet $${NAAM}: dat is een shellvariabele in een command.
COMPOSE_VAR = re.compile(r"(?<!\$)\$\{([A-Z_][A-Z0-9_]*)")
EXAMPLE_VAR = re.compile(r"^#?\s?([A-Z_][A-Z0-9_]*)=", re.MULTILINE)
VISIBILITY_VAR = re.compile(r"^GOVCHAT_SETTINGS_(TAB|SECTION|ITEM)_[A-Z0-9_]+_VISIBLE$")


def documented_variables(root=ROOT):
    names = set()
    for example in sorted(root.glob(".env*.example")):
        names.update(EXAMPLE_VAR.findall(example.read_text(encoding="utf-8")))
    return names


def compose_variables(root=ROOT):
    found = {}
    for compose in sorted(root.glob("docker-compose*.yml")):
        for name in COMPOSE_VAR.findall(compose.read_text(encoding="utf-8")):
            found.setdefault(name, compose.name)
    return found


def undocumented_compose_variables(root=ROOT):
    documented = documented_variables(root)
    catalogs = [root / path.relative_to(ROOT) for path in (VISIBILITY_V089, VISIBILITY_V090RC1)]
    visibility = "\n".join(catalog.read_text(encoding="utf-8") for catalog in catalogs if catalog.exists())
    missing = []
    for name, compose in sorted(compose_variables(root).items()):
        if name in documented:
            continue
        if VISIBILITY_VAR.match(name) and f"| {name} |" in visibility:
            continue
        missing.append((name, compose))
    return missing


def navigation_pages(admin=ADMIN):
    source = (admin / "lib" / "admin-shell.js").read_text(encoding="utf-8")
    block = source.split("const NAV_GROUPS", 1)[1].split("];", 1)[0]
    return re.findall(r'page:\s*"([^"]+)"', block)


def exported_settings_files(admin=ADMIN):
    source = (admin / "lib" / "settings-export.js").read_text(encoding="utf-8")
    block = source.split("const SECTIONS", 1)[1].split("];", 1)[0]
    return [name for files in re.findall(r"files:\s*\[([^\]]*)\]", block) for name in re.findall(r'"([^"]+)"', files)]


def catalog_problems(catalog, pages, exported, documented, root=ROOT):
    problems = []
    screens = catalog.get("schermen", [])
    seen = [screen.get("pagina") for screen in screens]
    for page in pages:
        if page not in seen:
            problems.append(f"scherm '{page}' staat in de navigatie maar niet in docs/beheerpaneel-instellingen.json")
    for page in seen:
        if page not in pages:
            problems.append(f"scherm '{page}' staat in docs/beheerpaneel-instellingen.json maar niet in de navigatie")
    files = set()
    for screen in screens:
        page = screen.get("pagina")
        for key in ("naam", "wat", "documenten"):
            if not screen.get(key):
                problems.append(f"scherm '{page}' mist '{key}'")
        for document in screen.get("documenten", []):
            if not (root / document).exists():
                problems.append(f"scherm '{page}' verwijst naar {document}, maar dat bestand bestaat niet")
        names = list(screen.get("omgevingsvariabelen", []))
        for group in screen.get("alleenEnv", []):
            if not group.get("reden"):
                problems.append(f"scherm '{page}': een groep in 'alleenEnv' mist de reden")
            names.extend(group.get("variabelen", []))
        for name in names:
            if name not in documented:
                problems.append(f"scherm '{page}' noemt {name}, maar die staat in geen .env*.example")
        if not screen.get("omgevingsvariabelen") and not (screen.get("alleenPaneel") or screen.get("alleenLezen")):
            problems.append(f"scherm '{page}' heeft geen omgevingsvariabele; zet de reden in 'alleenPaneel' of 'alleenLezen'")
        files.update(screen.get("bestanden", []))
    for name in exported:
        if name not in files:
            problems.append(f"instellingenbestand {name} (settings-export.js) hoort bij geen scherm in docs/beheerpaneel-instellingen.json")
    return problems


def main(argv):
    annotate = "--github" in argv
    errors = []
    for name, compose in undocumented_compose_variables():
        errors.append((compose, f"{compose} leest {name}, maar die staat in geen .env*.example. Voeg hem toe met een korte uitleg en een veilige of lege standaard."))
    catalog = json.loads(CATALOG.read_text(encoding="utf-8"))
    for problem in catalog_problems(catalog, navigation_pages(), exported_settings_files(), documented_variables()):
        errors.append(("docs/beheerpaneel-instellingen.json", problem))
    for path, message in errors:
        print(f"::error file={path}::{message}" if annotate else f"FOUT: {message}")
    if errors:
        return 1
    print(f"Instellingen in orde: {len(compose_variables())} variabelen uit Compose en {len(catalog['schermen'])} schermen gedocumenteerd.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
