"""GOVERNANCE.md, MAINTAINERS.md en CODEOWNERS blijven met elkaar en met de repository kloppen.

- Elk pad in de onderdelentabel van MAINTAINERS.md bestaat.
- Elke relatieve link in GOVERNANCE.md en MAINTAINERS.md wijst naar een bestaand bestand,
  en een anker naar een kop in een Markdown-bestand bestaat ook.
- CODEOWNERS vraagt een review bij een wijziging in de governance-bestanden.
- Het RFC-formulier gebruikt het label dat GOVERNANCE.md noemt.
"""

import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
LINK = re.compile(r"\]\(([^)\s]+)\)")
HEADING = re.compile(r"^#{1,6}\s+(.+?)\s*$", re.M)


def slug(heading):
    """Het anker dat GitHub voor een kop maakt."""
    text = re.sub(r"[`*_]", "", heading.strip().lower())
    text = re.sub(r"[^\w\- ]", "", text)
    return text.replace(" ", "-")


def anchors(path):
    return {slug(h) for h in HEADING.findall(path.read_text(encoding="utf-8"))}


def relative_links(path):
    for target in LINK.findall(path.read_text(encoding="utf-8")):
        if re.match(r"^[a-z]+:", target):
            continue
        yield target


class GovernanceTest(unittest.TestCase):
    def test_links_resolve(self):
        for name in ("GOVERNANCE.md", "MAINTAINERS.md"):
            source = ROOT / name
            for target in relative_links(source):
                with self.subTest(bestand=name, link=target):
                    file_part, _, anchor = target.partition("#")
                    path = (source.parent / file_part).resolve() if file_part else source
                    self.assertTrue(path.exists(), f"{name} linkt naar {target}, maar dat bestand bestaat niet")
                    if anchor and path.suffix == ".md":
                        self.assertIn(anchor, anchors(path), f"{name} linkt naar {target}, maar die kop bestaat niet")

    def test_maintainer_paths_exist(self):
        text = (ROOT / "MAINTAINERS.md").read_text(encoding="utf-8")
        section = text.split("## Onderdelen", 1)[1].split("\n## ", 1)[0]
        rows = [line for line in section.splitlines() if line.startswith("| ") and not line.startswith("| Onderdeel")]
        self.assertTrue(rows, "MAINTAINERS.md heeft geen onderdelentabel")
        for row in rows:
            cells = [cell.strip() for cell in row.strip("|").split("|")]
            self.assertEqual(len(cells), 2, f"rij met een ander aantal kolommen: {row}")
            for pattern in re.findall(r"`([^`]+)`", cells[1]):
                with self.subTest(onderdeel=cells[0], pad=pattern):
                    self.assertTrue(list(ROOT.glob(pattern.rstrip("/"))), f"MAINTAINERS.md noemt {pattern}, maar dat bestaat niet")

    def test_codeowners_default_lists_only_maintainers(self):
        text = (ROOT / "MAINTAINERS.md").read_text(encoding="utf-8")
        section = text.split("## Maintainers", 1)[1].split("\n## ", 1)[0]
        logins = re.findall(r"\[@([A-Za-z0-9-]+)\]", section)
        self.assertTrue(logins, "MAINTAINERS.md noemt geen maintainers")
        for row in [l for l in section.splitlines() if l.startswith("| ") and not l.startswith("| Naam")]:
            cells = [cell.strip() for cell in row.strip("|").split("|")]
            self.assertEqual(len(cells), 4, f"rij met een ander aantal kolommen: {row}")
            self.assertTrue(all(cells), f"maintainer zonder naam, GitHub, organisatie of onderdelen: {row}")
        owners = (ROOT / ".github" / "CODEOWNERS").read_text(encoding="utf-8")
        default = re.search(r"(?m)^\*\s+(.+)$", owners)
        self.assertIsNotNone(default, "CODEOWNERS heeft geen standaardregel")
        listed = {o.lstrip("@").lower() for o in default.group(1).split()}
        # Niet iedere maintainer wil bij elke pull request een reviewverzoek. De standaardregel noemt
        # daarom een deel van de maintainers, maar nooit iemand die geen maintainer is.
        self.assertTrue(listed, "de standaardregel in CODEOWNERS noemt niemand")
        self.assertLessEqual(listed, {l.lower() for l in logins}, "de standaardregel in CODEOWNERS noemt iemand die niet in MAINTAINERS.md staat")

    def test_codeowners_cover_governance(self):
        owners = (ROOT / ".github" / "CODEOWNERS").read_text(encoding="utf-8")
        for name in ("/GOVERNANCE.md", "/MAINTAINERS.md", "/.github/"):
            with self.subTest(pad=name):
                self.assertRegex(owners, rf"(?m)^{re.escape(name)}\s+@\S+")

    def test_rfc_template_label(self):
        template = (ROOT / ".github" / "ISSUE_TEMPLATE" / "4-rfc.yml").read_text(encoding="utf-8")
        self.assertIn('labels: ["rfc"]', template)
        self.assertIn("Een grote wijziging voorstellen (RFC)", (ROOT / "GOVERNANCE.md").read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
