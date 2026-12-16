import http.client
import socket
import threading
import time
from unittest.mock import patch
from dataclasses import replace

from helpers import LibraryCase
import test_api


class SummaryCleanupTests(LibraryCase):
    def test_replacement_clears_obsolete_summary_but_preserves_current_summary(self):
        old = self.publish()
        new = self.publish(text=b'replacement policy', document_id=old['id'])
        self.assertEqual(self.state(old['version_id']), 'cleaned')
        for key in ('summary', 'summary_model', 'summary_truncated'):
            self.assertIsNone(self.version(old['version_id'])[key])
        self.assertEqual(self.version(new['version_id'])['summary'], 'Synthetic model summary.')

    def test_failed_cleanup_retains_summary_until_success_and_keeps_tombstone(self):
        doc = self.publish()
        self.storage.delete(doc['id'])
        task = self.storage.claim_cleanup()
        self.storage.finish_cleanup(task, False)
        self.assertIsNotNone(self.version(doc['version_id'])['summary'])
        with self.storage.transaction() as db:
            db.execute('UPDATE versions SET cleanup_due=0 WHERE id=?', (doc['version_id'],))
        task = self.storage.claim_cleanup()
        self.storage.finish_cleanup(task, True)
        self.assertIsNone(self.version(doc['version_id'])['summary'])
        with self.storage.connect() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM tombstones').fetchone()[0], 1)
            self.assertEqual(db.execute('SELECT count(*) FROM versions').fetchone()[0], 1)

    def test_stale_cleanup_lease_cannot_remove_derived_content(self):
        doc = self.publish()
        self.storage.delete(doc['id'])
        task = self.storage.claim_cleanup()
        with self.storage.transaction() as db:
            db.execute("UPDATE versions SET lease='new-owner' WHERE id=?", (doc['version_id'],))
        self.storage.finish_cleanup(task, True)
        self.assertIsNotNone(self.version(doc['version_id'])['summary'])
        with self.storage.connect() as db:
            self.assertGreater(db.execute('SELECT count(*) FROM passages WHERE version_id=?', (doc['version_id'],)).fetchone()[0], 0)


class AggregateAdmissionTests(LibraryCase):
    def setUp(self):
        super().setUp()
        from document_library.api import Server
        self.server = Server(('127.0.0.1', 0), self.api)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.shutdown)

    shutdown = test_api.HTTPTests.shutdown
    request = test_api.HTTPTests.request
    raw_request = test_api.HTTPTests.raw_request
    def test_admission_held_through_dispatch_and_released_after_processing_error(self):
        self.server.body_limit = 8
        entered, unblock = threading.Event(), threading.Event()
        results = []

        def dispatch(*args):
            entered.set()
            unblock.wait(3)
            raise RuntimeError('synthetic processing failure')

        with patch.object(self.api, 'dispatch', side_effect=dispatch):
            thread = threading.Thread(target=lambda: results.append(self.request(
                'POST', '/v1/documents?filename=a.txt', b'12345678',
                {'Authorization': 'Bearer ' + self.config.admin_token, 'Content-Type': 'application/octet-stream'})))
            thread.start()
            try:
                self.assertTrue(entered.wait(2))
                connection = http.client.HTTPConnection(*self.server.server_address, timeout=1)
                self.addCleanup(connection.close)
                connection.putrequest('POST', '/v1/documents?filename=b.txt')
                connection.putheader('Authorization', 'Bearer ' + self.config.admin_token)
                connection.putheader('Content-Length', '1')
                connection.endheaders()  # no body: admission must reject before reading
                response = connection.getresponse()
                self.assertEqual(response.status, 503)
                self.assertIn(b'body_capacity_exceeded', response.read())
            finally:
                unblock.set()
                thread.join(3)
        self.assertEqual(results[0][0], 500)
        # The handler releases admission after it has sent the response, so the
        # client can see the 500 a moment before the counter drops.
        for _ in range(100):
            if self.server.body_bytes == 0:
                break
            time.sleep(.01)
        self.assertEqual(self.server.body_bytes, 0)
        self.assertEqual(self.request('POST', '/v1/documents?filename=c.txt', b'x',
            {'Authorization': 'Bearer ' + self.config.admin_token, 'Content-Type': 'application/octet-stream'})[0], 202)

    def test_truncated_and_aborted_uploads_release_admission(self):
        self.server.body_limit = 8
        raw = (b'POST /v1/documents?filename=a.txt HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer '
               + self.config.admin_token.encode() + b'\r\nContent-Length: 8\r\n\r\nx')
        self.assertIn(b'400', self.raw_request(raw).split(b'\r\n')[0])
        for _ in range(100):
            if getattr(self.server, 'body_bytes', None) == 0:
                break
            time.sleep(.01)
        self.assertEqual(self.server.body_bytes, 0)

    def test_default_budget_admits_max_file_and_rejects_aggregate_without_buffering(self):
        self.assertEqual(self.server.body_limit, 64 * 1024 * 1024)
        self.api.config = replace(self.config, max_bytes=50 * 1024 * 1024)
        connection = socket.create_connection(self.server.server_address, timeout=2)
        self.addCleanup(connection.close)
        header = (b'POST /v1/documents?filename=a.txt HTTP/1.1\r\nHost: localhost\r\nAuthorization: Bearer '
                  + self.config.admin_token.encode() + b'\r\nContent-Length: 52428800\r\n\r\n')
        connection.sendall(header)
        for _ in range(100):
            if self.server.body_bytes == 50 * 1024 * 1024:
                break
            time.sleep(.01)
        self.assertEqual(self.server.body_bytes, 50 * 1024 * 1024)
        response = self.raw_request(header.replace(b'52428800', b'15728640'))
        self.assertIn(b'503', response.split(b'\r\n')[0])
        self.assertIn(b'body_capacity_exceeded', response)
        connection.close()
        for _ in range(100):
            if self.server.body_bytes == 0:
                break
            time.sleep(.01)
        self.assertEqual(self.server.body_bytes, 0)
