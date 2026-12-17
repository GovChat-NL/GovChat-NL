"""Het compliancepakket in docs/compliance/ blijft bij de software.

Komt er een container, bewaartermijn, plek met gebruikersgegevens of app bij,
dan faalt deze test tot de DPIA of het Algoritmeregister is bijgewerkt.
"""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
COMPLIANCE = ROOT / "docs" / "compliance"


def read(path):
    return path.read_text(encoding="utf-8")


def compose_services():
    services, inside = [], False
    for line in read(ROOT / "docker-compose.yml").splitlines():
        if re.match(r"^services:\s*$", line):
            inside = True
            continue
        if inside and re.match(r"^\S", line):
            break
        match = re.match(r"^  ([A-Za-z0-9_.-]+):\s*$", line)
        if inside and match:
            services.append(match.group(1))
    return services


class ComplianceDocsTest(unittest.TestCase):
    def test_pack_is_complete_and_indexed(self):
        for name in ("README.md", "dpia.md", "verwerkingsregister.md", "algoritmeregister.md", "bio.md"):
            self.assertTrue((COMPLIANCE / name).is_file(), name)
        index = read(ROOT / "docs" / "README.md")
        self.assertIn("compliance/README.md", index)

    def test_internal_links_resolve(self):
        for doc in COMPLIANCE.glob("*.md"):
            for target in re.findall(r"\]\(([^)#\s]+)(?:#[^)]*)?\)", read(doc)):
                if re.match(r"[a-z]+:", target):
                    continue
                self.assertTrue((doc.parent / target).exists(), f"{doc.name}: link naar {target} bestaat niet")

    def test_dpia_names_every_container(self):
        services = compose_services()
        self.assertIn("librechat", services)
        dpia = read(COMPLIANCE / "dpia.md")
        missing = [name for name in services if f"`{name}`" not in dpia]
        self.assertEqual(missing, [], "noem deze containers in docs/compliance/dpia.md")

    def test_dpia_names_every_retention_setting(self):
        names = sorted(set(re.findall(r"^#?\s*([A-Z0-9_]*(?:RETENTION|TTL_(?:HOURS|DAYS|MINUTES))[A-Z0-9_]*)=", read(ROOT / ".env.example"), re.M)))
        self.assertTrue(names)
        dpia = read(COMPLIANCE / "dpia.md")
        missing = [name for name in names if name not in dpia]
        self.assertEqual(missing, [], "noem deze bewaartermijnen in docs/compliance/dpia.md")

    def test_dpia_names_every_place_with_user_data(self):
        source = read(ROOT / "services" / "admin-overlay" / "admin" / "lib" / "privacy-sources.js")
        block = source.split("const LOCAL_SOURCES", 1)[1].split("]", 1)[0]
        labels = re.findall(r'label: "([^"]+)"', block)
        self.assertGreaterEqual(len(labels), 5)
        dpia = read(COMPLIANCE / "dpia.md").lower()
        missing = [label for label in labels if label.lower() not in dpia]
        self.assertEqual(missing, [], "noem deze gegevens in docs/compliance/dpia.md")

    def test_algorithm_register_classifies_every_app(self):
        apps = json.loads(read(ROOT / "services" / "admin-overlay" / "apps.json"))["apps"]
        register = read(COMPLIANCE / "algoritmeregister.md")
        titles = [app.get("title") or app.get("label") or app.get("name") for app in apps]
        self.assertNotIn(None, titles)
        missing = [title for title in titles if f"| {title}" not in register]
        self.assertEqual(missing, [], "deel deze apps in bij de AI-verordening in docs/compliance/algoritmeregister.md")

    def test_review_line_matches_version_scheme(self):
        self.assertRegex(read(COMPLIANCE / "README.md"), r"(?m)^Nagelopen voor versie: \d{2}\.\d{2}\.\d+\s*$")


if __name__ == "__main__":
    unittest.main()
