"""Het voorbeeld van een uitrolrepository (docs/voorbeelden/uitrolrepository) blijft bruikbaar."""

import importlib.util
import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
EXAMPLE = ROOT / "docs" / "voorbeelden" / "uitrolrepository"


def load():
    spec = importlib.util.spec_from_file_location("toepassen", EXAMPLE / "toepassen.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


toepassen = load()


def known_variables():
    names = set()
    for example in ROOT.glob(".env*.example"):
        names.update(toepassen.EXAMPLE_VAR.findall(example.read_text(encoding="utf-8")))
    return names


class ExampleTest(unittest.TestCase):
    def test_example_settings_are_known_and_contain_no_secrets(self):
        settings = toepassen.read_settings(EXAMPLE / "instellingen.env")
        self.assertTrue(settings)
        self.assertEqual(toepassen.check_settings(settings, known_variables()), [])

    def test_version_is_a_release_tag(self):
        self.assertRegex((EXAMPLE / "govchat-versie").read_text(encoding="utf-8").strip(), toepassen.VERSION)

    def test_codeowners_require_technical_review_for_system_files(self):
        owners = (EXAMPLE / ".github" / "CODEOWNERS").read_text(encoding="utf-8")
        for path in ("govchat-versie", "docker-compose.local.yml", "toepassen.py"):
            self.assertRegex(owners, rf"(?m)^{re.escape(path)}\s.*technisch-beheer")


class SettingsTest(unittest.TestCase):
    def test_secret_and_unknown_names_are_refused(self):
        problems = toepassen.check_settings({"GOVCHAT_ADMIN_PASSWORD": "x", "LITELLM_API_KEY": "x", "VERZONNEN_ONBEKEND": "1", "APP_TITLE": "x"},
                                            {"GOVCHAT_ADMIN_PASSWORD", "LITELLM_API_KEY", "APP_TITLE"})
        self.assertEqual(len(problems), 3)
        self.assertTrue(any("GOVCHAT_ADMIN_PASSWORD" in p and "geheim" in p for p in problems))
        self.assertTrue(any("VERZONNEN_ONBEKEND" in p for p in problems))

    def test_merge_keeps_secrets_replaces_and_appends(self):
        current = "LITELLM_API_KEY='verzonnen-sleutel'\nAPP_TITLE='Oud'\n# VERTALER_ENABLED=''\n"
        new, changed = toepassen.merge_env(current, {"APP_TITLE": "'Nieuw'", "VERTALER_ENABLED": "'true'"})
        self.assertIn("LITELLM_API_KEY='verzonnen-sleutel'", new)
        self.assertIn("APP_TITLE='Nieuw'", new)
        self.assertNotIn("APP_TITLE='Oud'", new)
        self.assertTrue(new.rstrip().endswith("VERTALER_ENABLED='true'"))
        self.assertEqual(sorted(changed), ["APP_TITLE", "VERTALER_ENABLED"])

    def test_merge_without_changes(self):
        new, changed = toepassen.merge_env("APP_TITLE='Gelijk'\n", {"APP_TITLE": "'Gelijk'"})
        self.assertEqual((new, changed), ("APP_TITLE='Gelijk'\n", []))


if __name__ == "__main__":
    unittest.main()
