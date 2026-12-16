"""Testdata bevat geen echte e-mailadressen of mobiele nummers (AGENTS.md)."""
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "tests" / "agents" / "fixtures"
# Voorbeelddomeinen volgens RFC 2606 en de algemene testwaarde uit de suite.
ALLOWED_DOMAINS = {"example", "example.com", "example.org", "example.net", "provincie.example", "test.nl"}
EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})")
MOBILE = re.compile(r"(?:\+31|0031|\b0)[\s-]?6(?:[\s-]?\d){8}\b")


class FixturesWithoutPersonalData(unittest.TestCase):
    def test_fixtures_contain_no_real_email_or_mobile_number(self):
        files = sorted(p for p in FIXTURES.rglob("*") if p.is_file())
        self.assertTrue(files)
        for path in files:
            text = path.read_text(encoding="utf-8", errors="ignore")
            for match in EMAIL.finditer(text):
                domain = match.group(1).lower()
                self.assertTrue(domain in ALLOWED_DOMAINS or domain.endswith(".example"),
                                f"{path.relative_to(ROOT)} bevat een e-mailadres buiten de voorbeelddomeinen")
            numbers = [m.group(0) for m in MOBILE.finditer(text) if set(re.sub(r"\D", "", m.group(0))[-8:]) != {"0"}]
            self.assertEqual(numbers, [], f"{path.relative_to(ROOT)} bevat een mobiel nummer")


if __name__ == "__main__":
    unittest.main()
