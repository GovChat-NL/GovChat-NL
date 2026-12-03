import importlib.util
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('nightly_catalog_content', ROOT / 'scripts/manual_catalog_content.py')
content = importlib.util.module_from_spec(spec)
spec.loader.exec_module(content)


class NightlyCatalogReviewTests(unittest.TestCase):
    def test_history_diagnostic_is_bounded_operator_guidance(self):
        result = content.explain('invalid_response', '',
            'services/admin-overlay/admin/lib/ingest-history.js', [])
        self.assertEqual(result[4], 'appendix')
        self.assertIn('geen nul', result[1])
        self.assertIn('niet opnieuw', result[2])
        for phrase in ('write_unconfirmed', 'missing_retained', 'dead-letter',
                       'alleen-lezen credential', 'verlaag geen'):
            self.assertIn(phrase, result[3])

    def test_same_diagnostic_elsewhere_does_not_inherit_ingest_meaning(self):
        result = content.explain('invalid_response', '', 'unrelated-source', [])
        self.assertNotIn('Ingesthistorie', result[0])


if __name__ == '__main__':
    unittest.main()
