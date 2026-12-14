import http.server
import json
import socket
import threading
import time
import uuid
from dataclasses import replace

from helpers import LibraryCase, LibraryError
from document_library.extraction import Extraction
from document_library.index import Index
from document_library.transport import Transport


class MockTransport:
    def __init__(self, responses):
        self.responses, self.calls = list(responses), []

    def json(self, *args, **kwargs):
        self.calls.append((args, kwargs))
        result = self.responses.pop(0)
        if isinstance(result, Exception):
            raise result
        return result


class AdapterTests(LibraryCase):
    def embeddings(self, vectors):
        return {'data': [{'index': i, 'embedding': v} for i, v in enumerate(vectors)]}

    def test_embedding_validation_dimensions_indexes_nonfinite_zero(self):
        bad = ({}, {'data': []}, self.embeddings([[1, 2]]), self.embeddings([[0, 0, 0]]),
               self.embeddings([[True, 1, 2]]), self.embeddings([[float('nan'), 1, 2]]),
               {'data': [{'index': 2, 'embedding': [1, 2, 3]}]})
        for result in bad:
            self.assertCode('invalid_embedding_response', Index(self.config, MockTransport([result])).embed, ['text'])
        transport = MockTransport([{'data': [{'index': 1, 'embedding': [3, 2, 1]},
                                             {'index': 0, 'embedding': [1, 2, 3]}]}])
        self.assertEqual(Index(self.config, transport).embed(['one', 'two']), [[1, 2, 3], [3, 2, 1]])
        self.assertEqual(transport.calls[0][0][3]['Authorization'], 'Bearer embedding-secret')

    def test_upsert_identity_and_no_document_text_in_payload(self):
        transport = MockTransport([self.embeddings([[1, 2, 3], [3, 2, 1]]), {'result': {'status': 'completed'}}])
        index = Index(self.config, transport)
        task = {'id': str(uuid.uuid4()), 'document_id': str(uuid.uuid4()), 'lease': str(uuid.uuid4())}
        checks = []
        index.upsert(task, ['SECRET ONE', 'SECRET TWO'], lambda: checks.append(True))
        points = transport.calls[1][0][2]['points']
        self.assertEqual(len(checks), 3)
        self.assertNotIn('SECRET', json.dumps(points))
        self.assertEqual(points[0]['payload']['ordinal'], 0)
        self.assertEqual(points[0]['payload']['publication'], task['lease'])
        self.assertIn(self.config.collection, transport.calls[1][0][0])

    def test_index_operation_requires_completed_ack(self):
        self.assertCode('index_operation_not_completed', Index(self.config, MockTransport([
            {'result': {'status': 'acknowledged'}}])).delete, str(uuid.uuid4()))

    def test_collection_creation_validates_existing_schema(self):
        schema = {'result': {'config': {'params': {'vectors': {'size': 3, 'distance': 'Cosine'}}}}}
        Index(self.config, MockTransport([LibraryError('already_exists'), schema])).ensure()
        schema['result']['config']['params']['vectors']['size'] = 99
        self.assertCode('incompatible_collection', Index(self.config, MockTransport([{}, schema])).ensure)

    def test_attempt_specific_delete_filter(self):
        transport = MockTransport([{'result': {'status': 'completed'}}])
        Index(self.config, transport).delete('version', 'attempt')
        conditions = transport.calls[0][0][2]['filter']['must']
        self.assertEqual(conditions[0]['match']['value'], 'version')
        self.assertEqual(conditions[1]['match']['value'], 'attempt')

    def test_search_is_bounded_and_no_vectors_returned(self):
        transport = MockTransport([self.embeddings([[1, 2, 3]]), {'result': []}])
        self.assertEqual(Index(self.config, transport).search('housing', 20), [])
        request = transport.calls[1][0][2]
        self.assertEqual(request['limit'], 200)
        self.assertFalse(request['with_vector'])
        self.assertTrue(request['with_payload'])

    def test_invalid_search_response_is_error_not_empty(self):
        transport = MockTransport([self.embeddings([[1, 2, 3]]), {'result': {}}])
        self.assertCode('invalid_search_response', Index(self.config, transport).search, 'query', 5)

    def test_tika_uses_existing_endpoint_and_raw_bytes(self):
        class RawTransport:
            def request(inner, *args, **kwargs):
                inner.args, inner.kwargs = args, kwargs
                return b'Extracted\r\npolicy'
        transport = RawTransport()
        result = Extraction(self.config, transport).extract(b'%PDF-original', 'application/pdf')
        self.assertEqual(result, 'Extracted\npolicy')
        self.assertEqual(transport.args[:3], ('http://tika:9998/tika', 'PUT', b'%PDF-original'))
        self.assertEqual(transport.args[3]['Accept'], 'text/plain')
        self.assertEqual(transport.kwargs['limit'], self.config.max_text_bytes)


class Upstream(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        try:
            if self.path == '/slowheaders':
                for char in b'HTTP/1.1 200 OK\r\nContent-Length: 1\r\n\r\nx':
                    self.connection.sendall(bytes([char]))
                    time.sleep(0.02)
                return
            if self.path == '/redirect':
                self.send_response(302)
                self.send_header('Location', '/ok')
                self.end_headers()
                return
            if self.path == '/error':
                self.send_response(500)
                self.end_headers()
                self.wfile.write(b'SECRET ERROR BODY')
                return
            self.send_response(200)
            if self.path == '/oversize':
                self.send_header('Content-Length', '99999')
                self.end_headers()
                return
            if self.path == '/compressed':
                self.send_header('Content-Encoding', 'gzip')
            if self.path == '/truncated':
                self.send_header('Content-Length', '20')
            self.end_headers()
            if self.path == '/slowbody':
                for _ in range(100):
                    self.wfile.write(b'x')
                    self.wfile.flush()
                    time.sleep(0.02)
            elif self.path == '/unannounced':
                self.wfile.write(b'x' * 100)
            elif self.path == '/badjson':
                self.wfile.write(b'not json')
            else:
                self.wfile.write(b'{"ok":true}')
        except (OSError, BrokenPipeError):
            pass


class QuietServer(http.server.ThreadingHTTPServer):
    daemon_threads = True
    block_on_close = False

    def handle_error(self, *args):
        pass


class TransportTests(LibraryCase):
    def setUp(self):
        super().setUp()
        self.server = QuietServer(('127.0.0.1', 0), Upstream)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.shutdown)
        self.url = 'http://127.0.0.1:' + str(self.server.server_address[1])

    def shutdown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def test_normal_and_bad_json(self):
        self.assertEqual(Transport(1).json(self.url + '/ok'), {'ok': True})
        self.assertCode('invalid_upstream_response', Transport(1).json, self.url + '/badjson')

    def test_redirect_and_error_body_are_not_returned(self):
        for path in ('/redirect', '/error'):
            self.assertCode('upstream_http_error', Transport(1).request, self.url + path)

    def test_announced_unannounced_and_compressed_output_limits(self):
        self.assertCode('upstream_output_too_large', Transport(1).request, self.url + '/oversize', limit=20)
        self.assertCode('upstream_output_too_large', Transport(1).request, self.url + '/unannounced', limit=20)
        self.assertCode('upstream_encoding_not_allowed', Transport(1).request, self.url + '/compressed')
        self.assertCode('upstream_truncated_response', Transport(1).request, self.url + '/truncated')

    def test_wall_timeout_on_trickled_headers_and_body(self):
        for path in ('/slowheaders', '/slowbody'):
            started = time.monotonic()
            self.assertCode('upstream_timeout', Transport(0.15).request, self.url + path)
            self.assertLess(time.monotonic() - started, 1)

    def test_endpoint_no_file_url_or_userinfo(self):
        for url in ('file:///private', 'http://user:secret@localhost'):
            self.assertCode('invalid_internal_endpoint', Transport(1).request, url)
