import copy
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('projects', ROOT / 'scripts/render-projects-config.py')
projects = importlib.util.module_from_spec(spec)
spec.loader.exec_module(projects)


class ProjectsConfigTests(unittest.TestCase):
    def test_preserves_custom_endpoints_mime_and_limits(self):
        source = {'version': '1.2.8', 'endpoints': {'custom': [{'name': 'example'}]},
                  'fileConfig': {'text': {'supportedMimeTypes': ['^application/pdf$']}},
                  'projects': {'maxFiles': 7}, 'interface': {'agents': False}}
        original = copy.deepcopy(source)
        result = projects.projects_config(source)
        self.assertEqual(source, original)
        self.assertEqual(result['endpoints'], source['endpoints'])
        self.assertEqual(result['fileConfig'], source['fileConfig'])
        self.assertEqual(result['projects']['maxFiles'], 7)
        self.assertEqual(result['projects']['maxInstructionsLength'], 16000)
        self.assertTrue(result['interface']['fileSearch'])
        self.assertTrue(result['interface']['fileCitations'])
        self.assertFalse(result['interface']['agents'])
        self.assertNotIn('files', result['projects'])
        self.assertNotIn('projects', result['interface'])

    def test_idempotent(self):
        first = projects.projects_config({})
        self.assertEqual(projects.projects_config(first), first)


if __name__ == '__main__':
    unittest.main()
