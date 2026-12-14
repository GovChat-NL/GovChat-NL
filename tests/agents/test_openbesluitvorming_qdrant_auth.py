"""Optional Qdrant API key: sent only to OBV_QDRANT_URL, never elsewhere or on redirect."""
import http.server
import json
import os
import threading
import unittest
from unittest.mock import patch
from test_openbesluitvorming_ingest import obv


class Recorder(http.server.BaseHTTPRequestHandler):
    seen = []

    def log_message(self, *_):
        pass

    def do_GET(self):
        Recorder.seen.append((self.server.server_port, self.path, self.headers.get('api-key')))
        if self.path == '/collections/redirect':
            self.send_response(302)
            self.send_header('Location', f'http://127.0.0.1:{self.server.other}/leak')
            self.end_headers()
            return
        body = json.dumps({'result': {}}).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class QdrantAuthTests(unittest.TestCase):
    def setUp(self):
        Recorder.seen = []
        self.servers = [http.server.ThreadingHTTPServer(('127.0.0.1', 0), Recorder) for _ in range(2)]
        self.servers[0].other = self.servers[1].server_port
        self.servers[1].other = self.servers[0].server_port
        for server in self.servers:
            threading.Thread(target=server.serve_forever, daemon=True).start()
        self.qdrant = f'http://127.0.0.1:{self.servers[0].server_port}'
        self.other = f'http://127.0.0.1:{self.servers[1].server_port}'

    def tearDown(self):
        for server in self.servers:
            server.shutdown()
            server.server_close()

    def client(self, key):
        env = {'OBV_QDRANT_URL': self.qdrant + '/', 'OBV_QDRANT_API_KEY': key, 'OBV_HTTP_ATTEMPTS': '1'}
        with patch.dict(os.environ, env):
            return obv.Http()

    def test_key_sent_to_qdrant_only(self):
        http = self.client('secret-key')
        http.json(self.qdrant + '/collections/x')
        http.json(self.other + '/embeddings')
        self.assertEqual(Recorder.seen[0][2], 'secret-key')
        self.assertIsNone(Recorder.seen[1][2])

    def test_no_key_configured_sends_no_header(self):
        self.client('').json(self.qdrant + '/collections/x')
        self.assertIsNone(Recorder.seen[0][2])

    def test_prefix_lookalike_host_does_not_receive_key(self):
        http = self.client('secret-key')
        http.qdrant_base = self.qdrant[:-1] + '/'  # port prefix of another URL
        http.json(self.qdrant + '/collections/x')
        self.assertIsNone(Recorder.seen[0][2])

    def test_qdrant_redirect_not_followed(self):
        http = self.client('secret-key')
        with self.assertRaisesRegex(obv.IngestError, 'http_302'):
            http.json(self.qdrant + '/collections/redirect')
        self.assertEqual([s[1] for s in Recorder.seen], ['/collections/redirect'])


if __name__ == '__main__':
    unittest.main()
