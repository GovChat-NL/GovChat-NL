from pathlib import Path
import unittest

import yaml

ROOT = Path(__file__).resolve().parents[1]


class ProjectsRagContractTests(unittest.TestCase):
    def test_private_services_and_authenticated_native_rag(self):
        config = yaml.safe_load((ROOT / 'docker-compose.projects-rag.yml').read_text())
        for name, service in config['services'].items():
            if name != 'librechat':
                self.assertNotIn('ports', service)
                self.assertIn('mem_limit', service)
                self.assertIn('cpus', service)
        rag = config['services']['projects-rag-api']
        self.assertIn('${JWT_SECRET:?', rag['environment']['JWT_SECRET'])
        self.assertEqual(rag['environment']['PARALLEL_EXECUTION'], '1')
        self.assertIn('RAG_OPENAI_BASEURL', rag['environment'])
        self.assertNotIn('OPENAI_API_BASE', rag['environment'])
        self.assertTrue(config['networks']['projects-rag-data']['internal'])
        self.assertEqual(config['services']['projects-pgvector']['networks'], ['projects-rag-data'])

    def test_extraction_only_route_and_dynamic_dns(self):
        text = (ROOT / 'services/projects-rag-router/nginx.conf').read_text()
        self.assertIn('location = /text', text)
        self.assertIn('http://govchat-upload-extractor:8000', text)
        self.assertIn('http://projects-rag-api:8000', text)
        self.assertIn('resolver 127.0.0.11', text)
        self.assertIn('access_log off', text)
        self.assertNotIn('Authorization "', text)


if __name__ == '__main__':
    unittest.main()
