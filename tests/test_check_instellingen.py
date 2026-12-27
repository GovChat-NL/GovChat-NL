"""scripts/check-instellingen.py: elke instelling staat in .env.example en in het overzicht van het beheerpaneel."""

import importlib.util
import json
import pathlib
import tempfile
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]


def load():
    spec = importlib.util.spec_from_file_location("check_instellingen", ROOT / "scripts" / "check-instellingen.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


check = load()


class ComposeVariablesTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = pathlib.Path(self.tmp.name)
        (self.root / "docs").mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def write(self, name, text):
        (self.root / name).write_text(text, encoding="utf-8")

    def test_undocumented_variable_is_reported(self):
        self.write("docker-compose.yml", "services:\n  a:\n    environment:\n      - X=${VERZONNEN_NIEUW:-}\n      - Y=${VERZONNEN_BEKEND}\n")
        self.write(".env.example", "VERZONNEN_BEKEND=''\n")
        self.assertEqual(check.undocumented_compose_variables(self.root), [("VERZONNEN_NIEUW", "docker-compose.yml")])

    def test_commented_example_and_other_example_files_count(self):
        self.write("docker-compose.extra.yml", "x: ${VERZONNEN_A:?nodig}\ny: ${VERZONNEN_B:-1}\n")
        self.write(".env.example", "# VERZONNEN_A=''\n")
        self.write(".env.extra.example", "VERZONNEN_B=1\n")
        self.assertEqual(check.undocumented_compose_variables(self.root), [])

    def test_shell_variables_in_commands_are_ignored(self):
        self.write("docker-compose.yml", 'command: echo "$${STATUS}"\n')
        self.write(".env.example", "")
        self.assertEqual(check.undocumented_compose_variables(self.root), [])

    def test_generated_visibility_switch_needs_catalog_row(self):
        name = "GOVCHAT_SETTINGS_ITEM_VERZONNEN_VISIBLE"
        self.write("docker-compose.yml", f"x: ${{{name}:-true}}\n")
        self.write(".env.example", "")
        self.assertEqual(check.undocumented_compose_variables(self.root), [(name, "docker-compose.yml")])
        self.write("docs/settings-visibility-catalog-v0.8.9.md", f"| general | verzonnen | {name} | true | Always |\n")
        self.assertEqual(check.undocumented_compose_variables(self.root), [])

    def test_visibility_switch_of_the_release_candidate_counts_too(self):
        name = "GOVCHAT_SETTINGS_TAB_VERZONNEN_VISIBLE"
        self.write("docker-compose.librechat-v0.9.0-rc1.yml", f"x: ${{{name}:-}}\n")
        self.write(".env.example", "")
        self.assertEqual(check.undocumented_compose_variables(self.root), [(name, "docker-compose.librechat-v0.9.0-rc1.yml")])
        self.write("docs/settings-visibility-catalog-v0.9.0-rc1.md", f"| tab | verzonnen | {name} | true |\n")
        self.assertEqual(check.undocumented_compose_variables(self.root), [])


class CatalogTest(unittest.TestCase):
    def screen(self, **extra):
        screen = {"pagina": "vertaler-editor", "naam": "Vertaler", "wat": "Talen.", "documenten": ["docs/vertaler.md"],
                  "bestanden": ["private/vertaler-settings.json"], "omgevingsvariabelen": ["VERTALER_ENABLED"]}
        screen.update(extra)
        return screen

    def problems(self, screens, pages=("vertaler-editor",), exported=("private/vertaler-settings.json",), documented=("VERTALER_ENABLED",)):
        return check.catalog_problems({"schermen": screens}, list(pages), list(exported), set(documented))

    def test_complete_catalog_has_no_problems(self):
        self.assertEqual(self.problems([self.screen()]), [])

    def test_missing_and_unknown_screens(self):
        problems = self.problems([self.screen(pagina="oud-scherm")])
        self.assertTrue(any("'vertaler-editor' staat in de navigatie" in p for p in problems))
        self.assertTrue(any("'oud-scherm' staat in docs/beheerpaneel-instellingen.json" in p for p in problems))

    def test_unknown_variable_and_missing_document(self):
        problems = self.problems([self.screen(omgevingsvariabelen=["VERZONNEN_ONBEKEND"], documenten=["docs/bestaat-niet.md"])])
        self.assertTrue(any("VERZONNEN_ONBEKEND" in p for p in problems))
        self.assertTrue(any("docs/bestaat-niet.md" in p for p in problems))

    def test_screen_without_variable_needs_reason(self):
        problems = self.problems([self.screen(omgevingsvariabelen=[])])
        self.assertTrue(any("alleenPaneel" in p for p in problems))
        self.assertEqual(self.problems([self.screen(omgevingsvariabelen=[], alleenPaneel="Lange teksten.")]), [])

    def test_env_only_group_needs_reason(self):
        problems = self.problems([self.screen(alleenEnv=[{"variabelen": ["VERTALER_ENABLED"]}])])
        self.assertTrue(any("mist de reden" in p for p in problems))

    def test_exported_settings_file_must_belong_to_a_screen(self):
        problems = self.problems([self.screen(bestanden=[])])
        self.assertTrue(any("private/vertaler-settings.json" in p for p in problems))


class RepositoryTest(unittest.TestCase):
    """De echte repository is in orde."""

    def test_repository_passes(self):
        self.assertEqual(check.undocumented_compose_variables(), [])
        catalog = json.loads(check.CATALOG.read_text(encoding="utf-8"))
        self.assertEqual(check.catalog_problems(catalog, check.navigation_pages(), check.exported_settings_files(), check.documented_variables()), [])

    def test_navigation_parser_finds_known_pages(self):
        pages = check.navigation_pages()
        for page in ("dashboard", "orchestrator-editor", "apps-editor", "audit"):
            self.assertIn(page, pages)
        self.assertIn("apps.json", check.exported_settings_files())


if __name__ == "__main__":
    unittest.main()
