"""Regression: a multi-night refresh inventory must not starve document work.

Before the fix, Worker._execute returned immediately while refresh_phase was
'inventory'. A Limburg inventory spans more pages than one nightly inventory
budget, so new or changed documents admitted on early pages (and any retry
work) waited days until the terminal parent page. Offline; no network.
"""
import copy
import json
import os
import tempfile
import unittest
from unittest.mock import patch
from test_openbesluitvorming_ingest import obv, FakeHttp, Encoder, RECORDS


def new_document(suffix='ffff0000-0000-4000-8000-000000000001'):
    record = copy.deepcopy(RECORDS[0])
    record['entity_id'] = 'document:ibabs:provincie:provincie_limburg:' + suffix
    record['payload']['name'] = 'Statenvergadering agenda'
    return record


class InventoryProgressTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.http = FakeHttp()
        self.w = obv.Worker(self.tmp.name, self.http, Encoder())
        self.w.fresh('test', 'limburg_test')
        self.w.page(self.w.run_info('test'), 5)
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='indexed',has_vector=1")
            self.w.db.execute('UPDATE runs SET snapshot_complete=1')
        self.w.refresh('test', approve=True)

    def tearDown(self):
        if self.w.catalog is not None:
            self.w.catalog.close()
        self.w.db.close()
        self.tmp.cleanup()

    def serve_nonterminal(self, records):
        records = sorted(records, key=lambda r: r['entity_id'])
        self.http.snapshot = ('\n'.join(json.dumps(r) for r in records).encode(),
            {'X-Has-More': 'true', 'X-Next-Cursor': records[-1]['entity_id'], 'X-Changes-Cursor': '111358'})

    def job(self, entity_id):
        return dict(self.w.db.execute('SELECT * FROM documents WHERE entity_id=?', (entity_id,)).fetchone())

    def test_document_admitted_on_unfinished_inventory_is_processed_same_night(self):
        fresh = new_document()
        self.serve_nonterminal(RECORDS + [fresh])
        result = self.w.execute('test', 5, 1, page_size=100)
        run = result['runs'][0]
        self.assertEqual(result['session_pages'], 1)
        self.assertEqual(run['refresh_phase'], 'inventory')  # inventory still unfinished
        self.assertEqual(result['session_processed'], 1)
        self.assertEqual(self.job(fresh['entity_id'])['status'], 'indexed')
        self.assertEqual(self.http.payload['payload']['source_id'], fresh['entity_id'])
        # Unchanged records are still not reprocessed.
        self.assertEqual(run['audit']['Document'], {'unchanged': 5, 'new': 1})

    def test_retry_work_from_previous_generation_is_not_starved_by_inventory(self):
        entity = RECORDS[1]['entity_id']
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='retry',next_attempt=0 WHERE entity_id=?", (entity,))
        self.serve_nonterminal(RECORDS)
        result = self.w.execute('test', 5, 1, page_size=100)
        self.assertEqual(result['session_processed'], 1)
        self.assertEqual(self.job(entity)['status'], 'indexed')

    def test_drained_queue_during_inventory_never_marks_generation_complete(self):
        self.serve_nonterminal(RECORDS + [new_document()])
        result = self.w.execute('test', 5, 1, page_size=100)
        run = result['runs'][0]
        self.assertEqual(run['refresh_phase'], 'inventory')
        self.assertFalse(run['snapshot_complete'])
        self.assertFalse(run['complete'])

    def test_parent_page_later_still_requeues_unchanged_documents(self):
        parent = RECORDS[0]['payload']['is_referenced_by']
        self.serve_nonterminal(RECORDS)
        self.w.execute('test', 5, 1, page_size=100)
        record = {'entity_id': parent, 'entity_type': 'Meeting', 'source_key': obv.SOURCE,
                  'op': 'upsert', 'payload': {'name': 'Changed'}}
        self.http.snapshot = (json.dumps(record).encode(), {'X-Has-More': 'false', 'X-Changes-Cursor': '111358'})
        self.w.page(self.w.run_info('test'), 100)
        audit = self.w.status('test')['runs'][0]['audit']['Document']
        self.assertGreaterEqual(audit.get('parent_changed', 0), 1)
        self.assertEqual(self.w.run_info('test')['refresh_phase'], 'apply')

    def test_kill_switch_restores_inventory_only_behaviour(self):
        fresh = new_document()
        self.serve_nonterminal(RECORDS + [fresh])
        with patch.dict(os.environ, {'OBV_PROCESS_DURING_INVENTORY': '0'}):
            result = self.w.execute('test', 5, 1, page_size=100)
        self.assertEqual(result['session_processed'], 0)
        self.assertEqual(self.job(fresh['entity_id'])['status'], 'pending')
        self.assertFalse(any('/embeddings' in u for u, _, _ in self.http.calls))

    def test_invalid_kill_switch_value_fails_closed(self):
        with patch.dict(os.environ, {'OBV_PROCESS_DURING_INVENTORY': 'yes'}):
            with self.assertRaisesRegex(obv.IngestError, 'invalid_execution_bounds'):
                self.w.execute('test', 5, 1, page_size=100)

    def test_rejected_source_page_does_not_block_admitted_queue(self):
        entity = RECORDS[1]['entity_id']
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='retry',next_attempt=0 WHERE entity_id=?", (entity,))
        self.http.snapshot = (b'{"entity_id": 1}', {'X-Has-More': 'false', 'X-Changes-Cursor': '1'})
        with self.assertRaisesRegex(obv.IngestError, 'malformed_snapshot_line_1'):
            self.w.execute('test', 5, 1, page_size=100)
        self.assertEqual(self.job(entity)['status'], 'indexed')
        run = self.w.run_info('test')
        self.assertIsNone(run['cursor'])  # rejected page never advances the cursor
        self.assertEqual(run['last_error'], 'malformed_snapshot_line_1')
        self.assertEqual(run['refresh_phase'], 'inventory')
        self.assertEqual(self.w.db.execute('SELECT count(*) FROM rejected_pages').fetchone()[0], 1)

    def test_rejected_source_page_with_kill_switch_raises_before_processing(self):
        entity = RECORDS[1]['entity_id']
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='retry',next_attempt=0 WHERE entity_id=?", (entity,))
        self.http.snapshot = (b'{"entity_id": 1}', {'X-Has-More': 'false', 'X-Changes-Cursor': '1'})
        with patch.dict(os.environ, {'OBV_PROCESS_DURING_INVENTORY': '0'}):
            with self.assertRaisesRegex(obv.IngestError, 'malformed_snapshot_line_1'):
                self.w.execute('test', 5, 1, page_size=100)
        self.assertEqual(self.job(entity)['status'], 'retry')


if __name__ == '__main__':
    unittest.main()
