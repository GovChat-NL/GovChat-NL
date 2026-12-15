import contextlib
import http.client
import io
import json
import socket
import threading
from dataclasses import replace

from helpers import LibraryCase, LibraryError
from document_library.api import API, Server


class APITests(LibraryCase):
    def call(self, method, path, value=None, admin=False, raw=None):
        headers = {'Authorization': 'Bearer ' + (self.config.admin_token if admin else self.config.tool_token)}
        if raw is not None:
            body = raw
            headers['Content-Type'] = 'application/octet-stream'
        else:
            body = json.dumps(value).encode() if value is not None else b''
            headers['Content-Type'] = 'application/json'
        return self.api.dispatch(method, path, headers, body)

    def test_tools_and_admin_management_boundary(self):
        doc = self.publish()
        for method, path, value in (
            ('POST', '/v1/documents?filename=a.txt', None),
            ('PATCH', '/v1/documents/' + doc['id'], {'title': 'x'}),
            ('DELETE', '/v1/documents/' + doc['id'], None),
            ('POST', '/v1/documents/' + doc['id'] + '/retry', None),
            ('GET', '/v1/documents?admin=true', None),
            ('GET', f"/v1/documents/{doc['id']}/content?version_id={doc['version_id']}&mode=download", None)):
            with self.subTest(method=method, path=path):
                self.assertCode('unauthorized', self.call, method, path, value)
        self.assertEqual(self.call('POST', '/v1/tools', {'action': 'catalog'})[0], 200)
        self.assertEqual(self.call('POST', '/v1/tools', {'action': 'search', 'query': 'housing'})[0], 200)
        self.assertEqual(self.call('POST', '/v1/tools', {'action': 'read', 'document_id': doc['id'],
                                                      'version_id': doc['version_id']})[0], 200)

    def test_auth_missing_wrong_and_fail_closed_startup(self):
        for header in (None, '', 'Bearer wrong', 'Basic ' + self.config.tool_token):
            self.assertCode('unauthorized', self.api.dispatch, 'GET', '/v1/documents', {'Authorization': header}, b'')
        with self.assertRaises(LibraryError):
            API(replace(self.config, admin_token=''), self.storage, self.intake, self.retrieval)

    def test_raw_upload_metadata_retry_delete_preview_download(self):
        status, doc, _ = self.call('POST', '/v1/documents?filename=policy%20framework.txt', admin=True, raw=b'policy')
        self.assertEqual(status, 202)
        self.drain()
        base = '/v1/documents/' + doc['id']
        self.call('PATCH', base, {'title': 'Framework'}, admin=True)
        preview = self.call('GET', base + '/content?version_id=' + doc['version_id'])
        self.assertEqual(preview[1]['passages'][0]['text'], 'policy')
        self.assertEqual((preview[1]['title'], preview[1]['filename'], preview[1]['mime']), ('Framework', 'policy framework.txt', 'text/plain'))
        tool_read = self.call('POST', '/v1/tools', {'action': 'read', 'document_id': doc['id'], 'version_id': doc['version_id']})
        self.assertEqual(sorted(tool_read[1]), ['id', 'next_offset', 'passages', 'version_id'])
        download = self.call('GET', base + '/content?mode=download&version_id=' + doc['version_id'], admin=True)
        self.assertEqual(download[1], b'policy')
        self.assertIn('policy%20framework.txt', download[2]['Content-Disposition'])
        self.call('DELETE', base, admin=True)
        self.assertCode('document_not_published', self.call, 'GET', base + '/content?version_id=' + doc['version_id'])
        self.assertCode('document_not_found', self.call, 'POST', base + '/retry', admin=True)
        self.assertTrue(self.call('GET', '/v1/documents?admin=true', admin=True)[1]['documents'][0]['deleted'])

    def test_invalid_tool_arguments_and_json(self):
        for value in ({'action': []}, {'action': 'unknown'}, {'action': 'catalog', 'admin': True},
                      {'action': 'read'}, {'action': 'search'}, {'action': 'catalog', 'url': 'http://host'}):
            with self.assertRaises(LibraryError):
                self.call('POST', '/v1/tools', value)
        headers = {'Authorization': 'Bearer ' + self.config.tool_token, 'Content-Type': 'application/json'}
        for raw in (b'[]', b'{', b'{"action":"catalog","action":"read"}',
                    b'{"action":"catalog","limit":NaN}', b'x' * 16385):
            self.assertCode('invalid_json_body', self.api.dispatch, 'POST', '/v1/tools', headers, raw)

    def test_invalid_routes_parameters_and_input_urls(self):
        for path in ('/v1/documents?limit=1&limit=2', '/v1/documents?unknown=1',
                     '/v1/documents?admin=TRUE', '/v1/documents?bad', 'http://host/v1/documents',
                     '/v1/documents#fragment'):
            with self.assertRaises(LibraryError):
                self.call('GET', path)
        self.assertCode('route_not_found', self.call, 'GET', '/unknown')
        self.assertCode('invalid_filename', self.call, 'POST',
                        '/v1/documents?filename=https%3A%2F%2Fhost%2Fpolicy.txt', admin=True, raw=b'text')


class HTTPTests(LibraryCase):
    def setUp(self):
        super().setUp()
        self.server = Server(('127.0.0.1', 0), self.api)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.shutdown)

    def shutdown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def request(self, method, path, body=None, headers=None):
        connection = http.client.HTTPConnection(*self.server.server_address, timeout=3)
        try:
            connection.request(method, path, body=body, headers=headers or {})
            response = connection.getresponse()
            return response.status, response.read(), dict(response.getheaders())
        finally:
            connection.close()

    def raw_request(self, raw):
        with socket.create_connection(self.server.server_address, timeout=3) as stream:
            try:
                stream.sendall(raw)
            except OSError:
                return b''
            try:
                stream.shutdown(socket.SHUT_WR)
            except OSError:
                return b''
            chunks = []
            while True:
                try:
                    data = stream.recv(65536)
                except ConnectionResetError:
                    break
                if not data:
                    break
                chunks.append(data)
        return b''.join(chunks)

    def test_real_http_auth_upload_tools_and_security_headers(self):
        status, _, _ = self.request('GET', '/health')
        self.assertEqual(status, 401)
        status, raw, headers = self.request('POST', '/v1/documents?filename=a.txt', b'housing policy',
                                           {'Authorization': 'Bearer ' + self.config.admin_token,
                                            'Content-Type': 'application/octet-stream'})
        self.assertEqual(status, 202)
        doc = json.loads(raw)
        self.drain()
        status, raw, headers = self.request('POST', '/v1/tools', b'{"action":"catalog"}',
                                           {'Authorization': 'Bearer ' + self.config.tool_token,
                                            'Content-Type': 'application/json'})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(raw)['documents'][0]['id'], doc['id'])
        self.assertEqual(headers['Cache-Control'], 'no-store')
        self.assertEqual(headers['X-Content-Type-Options'], 'nosniff')
        self.assertEqual(headers['Connection'], 'close')

    def test_http_limits_duplicate_headers_chunked_and_truncated(self):
        token = self.config.admin_token.encode()
        base = b'POST /v1/documents?filename=a.txt HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer ' + token + b'\r\n'
        for suffix, status in (
            (b'Content-Length: 513\r\n\r\n', b'413'),
            (b'Transfer-Encoding: chunked\r\n\r\n', b'411'),
            (b'Content-Length: 1\r\nContent-Length: 2\r\n\r\nx', b'400'),
            (b'Content-Length: 5\r\n\r\nx', b'400'),
            (b'\r\n', b'411'),
            (b'X-Large: ' + b'x' * 17000 + b'\r\n\r\n', b'431')):
            self.assertIn(status, self.raw_request(base + suffix).split(b'\r\n')[0])

    def test_no_content_or_token_logging(self):
        stderr, stdout = io.StringIO(), io.StringIO()
        with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(stdout):
            self.request('POST', '/v1/documents?filename=SECRET.txt', b'SECRET DOCUMENT CONTENT',
                         {'Authorization': 'Bearer ' + self.config.admin_token, 'Content-Type': 'application/octet-stream'})
            self.request('GET', '/health', headers={'Authorization': 'Bearer WRONG_SECRET_TOKEN'})
        self.assertEqual(stderr.getvalue(), '')
        self.assertEqual(stdout.getvalue(), '')

    def test_excess_concurrency_closes_socket(self):
        for _ in range(16):
            self.server.slots.acquire()
        try:
            response = self.raw_request(b'GET /health HTTP/1.1\r\nHost: localhost\r\n\r\n')
            self.assertEqual(response, b'')
        finally:
            for _ in range(16):
                self.server.slots.release()
