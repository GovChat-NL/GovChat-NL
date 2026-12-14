"""verify compares Qdrant with every checkpoint that owns a point (has_vector)."""
import tempfile
import unittest
from test_openbesluitvorming_ingest import obv, FakeHttp, Encoder


class VerifyCountTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.http = FakeHttp()
        self.w = obv.Worker(self.tmp.name, self.http, Encoder())
        self.w.fresh('test', 'limburg_test')
        self.w.page(self.w.run_info('test'), 5)
        # Refresh in progress: all five queued again, previous vectors retained.
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='pending',has_vector=1,refresh_generation=1")
        self.count = None
        original = self.http.json
        def http(url, method='GET', data=None, headers=None):
            if url.endswith('/points/count'):
                return {'result': {'count': self.count}}
            return original(url, method, data, headers)
        self.http.json = http

    def tearDown(self):
        if self.w.catalog is not None:
            self.w.catalog.close()
        self.w.db.close()
        self.tmp.cleanup()

    def test_retained_vectors_of_queued_documents_are_expected_points(self):
        self.count = 5
        result = self.w.verify('test', 1)
        self.assertEqual((result['qdrant_count'], result['checkpoint_vectors'], result['checkpoint_indexed']), (5, 5, 0))

    def test_missing_point_still_fails(self):
        self.count = 4
        with self.assertRaisesRegex(obv.IngestError, 'qdrant_and_checkpoint_count_mismatch'):
            self.w.verify('test', 1)

    def test_acknowledged_delete_is_not_expected(self):
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='deleted',has_vector=0 WHERE rowid=(SELECT min(rowid) FROM documents)")
        self.count = 5
        with self.assertRaisesRegex(obv.IngestError, 'qdrant_and_checkpoint_count_mismatch'):
            self.w.verify('test', 1)
        self.count = 4
        self.assertEqual(self.w.verify('test', 1)['checkpoint_vectors'], 4)


if __name__ == '__main__':
    unittest.main()
