"""Synthetic OBV sequencing/durable-outcome tests. No network or private state."""
import concurrent.futures
import copy
import json
import itertools
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'services/openbesluitvorming-ingest'))
import observation
import test_openbesluitvorming_refresh as refresh_tests
from test_openbesluitvorming_ingest import obv, RECORDS, Encoder


class SequencingTests(unittest.TestCase):
    setUp = refresh_tests.RefreshTests.setUp
    tearDown = refresh_tests.RefreshTests.tearDown
    start = refresh_tests.RefreshTests.start
    inventory = refresh_tests.RefreshTests.inventory

    def test_fresh_inventory_retains_retry_checkpoint_and_discovers_new(self):
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='retry',attempts=2,next_attempt=99999999999,error='fixture' WHERE entity_id=?", (RECORDS[0]['entity_id'],))
            self.w.db.execute("UPDATE runs SET refresh_phase='apply'")
        before = dict(self.w.db.execute('SELECT * FROM documents WHERE entity_id=?', (RECORDS[0]['entity_id'],)).fetchone())
        self.start()
        new = copy.deepcopy(RECORDS[-1])
        new['entity_id'] = 'document:ibabs:provincie:provincie_limburg:ffffffff-ffff-ffff-ffff-ffffffffffff'
        self.inventory(RECORDS + [new, self.parent_record])
        after = dict(self.w.db.execute('SELECT * FROM documents WHERE entity_id=?', (RECORDS[0]['entity_id'],)).fetchone())
        self.assertEqual(after, before)
        self.assertEqual(self.w.db.execute("SELECT status FROM documents WHERE entity_id=?", (new['entity_id'],)).fetchone()[0], 'pending')

    def test_initial_inventory_advances_before_pending_budget_is_consumed(self):
        with self.w.db:
            self.w.db.execute('UPDATE runs SET snapshot_complete=0')
            self.w.db.execute("UPDATE documents SET status='pending',has_vector=0")
        self.http.snapshot = (b'', {'X-Has-More': 'false', 'X-Changes-Cursor': 'next'})
        self.w.process = lambda *args: 'indexed'
        result = self.w.execute('test', 1, 1)
        self.assertEqual((result['session_pages'], result['session_processed']), (1, 1))
        self.assertTrue(result['runs'][0]['snapshot_complete'])
        self.assertEqual(result['session']['attempts'], 1)

    def test_partial_refresh_never_claims_or_infers_deletes(self):
        self.start()
        self.http.snapshot = (json.dumps(RECORDS[0]).encode(), {
            'X-Has-More': 'true', 'X-Next-Cursor': RECORDS[0]['entity_id'], 'X-Changes-Cursor': 'next'})
        result = self.w.execute('test', 1, 1)
        self.assertEqual(result['session']['attempts'], 0)
        self.assertEqual(result['runs'][0]['retained_vectors'], 5)
        self.assertNotIn('missing_retained', result['runs'][0]['audit']['Document'])
        self.assertFalse(result['runs'][0]['snapshot_complete'])

    def test_inventory_failure_is_durable_safe_and_resume_keeps_cursor(self):
        self.start()
        self.http.snapshot = (b'{private malformed}', {'X-Has-More': 'false', 'X-Changes-Cursor': 'next'})
        with self.assertRaises(obv.IngestError):
            self.w.execute('test', 1, 1)
        session_id = self.w.db.execute('SELECT id FROM ingest_sessions').fetchone()[0]
        evidence = observation.read(self.w.db, session_id)
        self.assertEqual((evidence['status'], evidence['stage'], evidence['reason']), ('error', 'pagination', 'invalid_page'))
        self.assertNotIn('private', json.dumps(evidence))
        self.assertIsNone(self.w.run_info('test')['cursor'])
        self.inventory(RECORDS + [self.parent_record])
        self.assertTrue(self.w.run_info('test')['snapshot_complete'])

    def test_inventory_deadline_admits_no_pages_and_resumes(self):
        self.start()
        with patch.object(obv.time, 'monotonic', side_effect=itertools.count()), patch.object(self.w, 'page') as page:
            result = self.w.execute('test', 1, 1, inventory_seconds=1)
        page.assert_not_called()
        self.assertEqual(result['session_pages'], 0)
        self.assertEqual(result['session']['status'], 'incomplete')

    def test_processing_deadline_does_not_claim_jobs(self):
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='pending',has_vector=0")
        with patch.object(obv.time, 'monotonic', side_effect=itertools.count()), patch.object(self.w, 'process') as process:
            result = self.w.execute('test', 1, 1, processing_seconds=1)
        process.assert_not_called()
        self.assertEqual(result['session']['attempts'], 0)

    def test_repeated_crashes_do_not_create_unlimited_attempts(self):
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='processing',attempts=3 WHERE entity_id=?", (RECORDS[0]['entity_id'],))
        self.w.process = lambda *args: self.fail('exhausted crash job must not be sent')
        result = self.w.execute('test', 1, 1)
        self.assertEqual(result['runs'][0]['counts']['dead_letter'], 1)
        self.assertEqual(result['session']['status'], 'completed_with_failures')
        self.assertFalse(result['session']['corpus_complete'])

    def test_deadletter_after_acknowledgement_failure_not_success(self):
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='pending',has_vector=0 WHERE entity_id=?", (RECORDS[0]['entity_id'],))
        self.w.process = lambda *args: (_ for _ in ()).throw(obv.IngestError('qdrant_upsert_not_completed', 'qdrant'))
        with patch.dict(obv.os.environ, {'OBV_JOB_MAX_ATTEMPTS': '1'}):
            result = self.w.execute('test', 1, 1)
        self.assertEqual(result['session']['new'], 0)
        self.assertEqual(result['session']['failures'], 1)
        self.assertEqual(result['session']['dead_letters'], 1)
        self.assertEqual(result['session']['status'], 'completed_with_failures')

    def test_normal_unchanged_has_unknown_corpus_coverage(self):
        self.start()
        self.inventory(RECORDS + [self.parent_record])
        result = self.w.execute('test', 1, 1)
        self.assertEqual(result['session']['status'], 'success')
        self.assertEqual(result['session']['coverage'], 'unknown')
        self.assertIsNone(result['session']['corpus_complete'])
        self.assertEqual(result['session']['new'], 0)

    def test_empty_refresh_retains_vectors_and_reports_missing(self):
        self.start()
        self.inventory([])
        result = self.w.execute('test', 1, 1)
        self.assertEqual(result['runs'][0]['retained_vectors'], 5)
        self.assertEqual(result['session']['deleted'], 0)
        self.assertFalse(result['session']['corpus_complete'])
        self.assertEqual(result['session']['reason'], 'missing_retained')

    def test_missing_parent_does_not_reindex_unchanged_documents_each_night(self):
        for generation in (1, 2):
            self.start()
            self.inventory(RECORDS)
            self.w.process = lambda *args: self.fail('missing parent is not evidence of a metadata change')
            result = self.w.execute('test', 1, 1)
            self.assertEqual(result['session']['attempts'], 0)
            self.assertEqual(result['runs'][0]['generation'], generation)
            self.assertEqual(result['session']['reason'], 'missing_retained')

    def test_changed_record_preserves_old_checkpoint_and_resets_only_changed_job(self):
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='retry',attempts=2,next_attempt=99999999999 WHERE entity_id=?", (RECORDS[0]['entity_id'],))
        self.start()
        records = copy.deepcopy(RECORDS)
        records[0]['payload']['name'] = 'changed metadata'
        self.inventory(records + [self.parent_record])
        job = dict(self.w.db.execute('SELECT * FROM documents WHERE entity_id=?', (RECORDS[0]['entity_id'],)).fetchone())
        old = json.loads(self.w.db.execute('SELECT checkpoint FROM document_history').fetchone()[0])
        self.assertEqual((old['status'], old['attempts']), ('retry', 2))
        self.assertEqual((job['status'], job['attempts'], job['has_vector']), ('pending', 0, 1))

    def test_oldest_due_job_wins_over_lexically_earlier_pending(self):
        with self.w.db:
            self.w.db.execute("UPDATE documents SET status='pending',updated_at='2026-01-01'")
            self.w.db.execute("UPDATE documents SET status='retry',attempts=1,next_attempt=0,updated_at='2000-01-01' WHERE entity_id=?", (RECORDS[-1]['entity_id'],))
        seen = []
        self.w.process = lambda run, job: seen.append(job['entity_id']) or 'indexed'
        result = self.w.execute('test', 1, 1)
        self.assertEqual(seen, [RECORDS[-1]['entity_id']])
        self.assertEqual(result['session']['retries'], 1)

    def test_all_execution_and_http_budgets_are_finite(self):
        for kwargs in ({'max_documents': 10001}, {'max_pages': 2001}, {'inventory_seconds': 0},
                       {'processing_seconds': 21601}):
            with self.subTest(kwargs=kwargs), self.assertRaises(obv.IngestError):
                self.w.execute('test', approve=True, **kwargs)
        for key, value in (('OBV_HTTP_ATTEMPTS', '1000000'), ('OBV_HTTP_TIMEOUT_SECONDS', '0'), ('OBV_JOB_MAX_ATTEMPTS', 'bad')):
            with self.subTest(key=key), patch.dict(obv.os.environ, {key: value}), self.assertRaises(obv.IngestError):
                if 'JOB' in key:
                    obv.bounded_setting(key, 3, 1, 10)
                else:
                    obv.Http()

    def test_very_long_retry_after_preserved_but_not_slept(self):
        http = obv.Http()
        self.assertEqual(http.retry_delay('1000000', 1), 1000000)
        with patch.object(obv.time, 'sleep') as sleep, self.assertRaisesRegex(obv.IngestError, 'cooldown_time_budget_exceeded'):
            http.wait(1000000)
        sleep.assert_not_called()

    def test_deadline_blocks_transport_without_discarding_work(self):
        http = obv.Http()
        http.deadline = 1
        with patch.object(obv.time, 'monotonic', return_value=2), self.assertRaisesRegex(obv.IngestError, 'execution_time_budget_exceeded'):
            http.remaining()


class DurableJournalTests(unittest.TestCase):
    setUp = refresh_tests.RefreshTests.setUp
    tearDown = refresh_tests.RefreshTests.tearDown

    def job(self):
        return dict(self.w.db.execute('SELECT * FROM documents ORDER BY entity_id LIMIT 1').fetchone())

    def test_claim_survives_crash_without_invented_success(self):
        observation.begin(self.w, 'crash', 'test', obv.now())
        job = self.job()
        with self.w.db:
            observation.claim_attempt(self.w, job)
            self.w.db.execute("UPDATE documents SET status='processing',attempts=1 WHERE entity_id=?", (job['entity_id'],))
        self.w.db.close()
        self.w = obv.Worker(self.tmp.name, self.http, Encoder())
        evidence = observation.read(self.w.db, 'crash')
        self.assertEqual((evidence['attempts'], evidence['processed'], evidence['new']), (1, 0, 0))
        self.assertEqual((evidence['schema_version'], evidence['status'], evidence['claim_evidence']),
                         (2, 'running', 'persisted_session_claims'))
        self.assertIsNone(evidence['corpus_complete'])
        self.assertNotIn('ended_at', evidence)

    def test_legacy_observation_migration_is_additive_and_readonly_read_works(self):
        self.w.db.executescript('''CREATE TABLE ingest_sessions (
            id TEXT PRIMARY KEY,run_id TEXT NOT NULL,started_at TEXT NOT NULL,baseline TEXT NOT NULL,details TEXT);
            CREATE TABLE ingest_outcomes (id INTEGER PRIMARY KEY,session_id TEXT NOT NULL,
            entity_id TEXT NOT NULL,outcome TEXT NOT NULL,retried INTEGER NOT NULL,elapsed REAL NOT NULL);
            INSERT INTO ingest_sessions VALUES('legacy','test','2026-01-01','{}',NULL);
            INSERT INTO ingest_outcomes VALUES(1,'legacy','fixture','new',0,1.5);''')
        before = observation.read(self.w.db, 'legacy')
        self.assertEqual(before['new'], 1)
        self.assertIsNone(before['attempts'])
        self.assertIsNone(before['retries'])
        self.assertIsNone(before['status'])
        observation.initialize(self.w.db)
        observation.initialize(self.w.db)
        self.assertEqual(observation.read(self.w.db, 'legacy'), before)
        self.assertEqual(self.w.db.execute('SELECT count(*) FROM ingest_outcomes').fetchone()[0], 1)
        with sqlite3.connect('file:' + str(self.w.state / 'ingest.sqlite') + '?mode=ro', uri=True) as reader:
            reader.row_factory = sqlite3.Row
            self.assertEqual(observation.read(reader, 'legacy'), before)

    def test_started_zero_claims_do_not_fall_back_to_outcomes(self):
        observation.begin(self.w, 'zero', 'test', obv.now())
        before = observation.read(self.w.db, 'zero')
        self.assertEqual((before['schema_version'], before['status'], before['attempts'], before['retries']),
                         (2, 'running', 0, 0))
        with self.w.db:
            observation.persist(self.w, dict(self.job(), attempts=2), 'indexed', None, 0.5)
        after = observation.finish(self.w)
        self.assertEqual((after['attempts'], after['retries'], after['processed']), (0, 0, 1))
        self.assertEqual(after['claim_evidence'], 'persisted_session_claims')

    def test_legacy_finalized_v2_without_claim_marker_keeps_unknown_counts(self):
        observation.initialize(self.w.db)
        with self.w.db:
            self.w.db.execute('INSERT INTO ingest_sessions VALUES(?,?,?,?,?)',
                              ('legacy-final', 'test', obv.now(), '{}',
                               json.dumps({'schema_version': 2, 'status': 'incomplete'})))
            self.w.db.execute('INSERT INTO ingest_outcomes(session_id,entity_id,outcome,retried,elapsed) VALUES(?,?,?,?,?)',
                              ('legacy-final', 'fixture', 'failure', 1, 0.5))
        observed = observation.read(self.w.db, 'legacy-final')
        self.assertEqual((observed['status'], observed['processed'], observed['failures']), ('incomplete', 1, 1))
        self.assertIsNone(observed['attempts'])
        self.assertIsNone(observed['retries'])
        self.assertEqual(observed['claim_evidence'], 'unknown')

    def test_duplicate_acknowledgements_unique_and_failure_survives_later_success(self):
        observation.begin(self.w, 'duplicates', 'test', obv.now())
        job = dict(self.job(), has_vector=0)
        for outcome, error in [('indexed', None), ('indexed', None), (None, obv.IngestError('PRIVATE_URL', 'PRIVATE_STAGE')), ('indexed', None)]:
            future = concurrent.futures.Future()
            future.set_result((outcome, error, {}, 0.5, {}))
            self.w.persist_task('test', job, future)
        result = observation.finish(self.w)
        self.assertEqual((result['new'], result['updated'], result['failures'], result['processed']), (1, 0, 1, 4))
        self.assertEqual(result['status'], 'completed_with_failures')
        self.assertNotIn('PRIVATE', json.dumps(result))
        self.assertGreaterEqual(result['elapsed_seconds'], 0)

    def test_duplicate_persistence_does_not_inflate_claim_attempts(self):
        observation.begin(self.w, 'claimed', 'test', obv.now())
        job = self.job()
        with self.w.db:
            observation.claim_attempt(self.w, job)
        for _ in range(2):
            future = concurrent.futures.Future()
            future.set_result(('indexed', None, {}, 0.5, {}))
            self.w.persist_task('test', job, future)
        result = observation.finish(self.w)
        self.assertEqual((result['attempts'], result['processed'], result['updated']), (1, 2, 1))

    def test_unknown_source_types_are_not_exposed_in_session_audit(self):
        with self.w.db:
            self.w.db.execute('INSERT INTO refresh_seen VALUES(?,?,?,?,?)', ('test', 0, 'fixture', 'PRIVATE', 'PRIVATE'))
        self.assertEqual(observation.audit(self.w.db, 'test')['counts'], {'Other:other': 1})

    def test_legacy_worker_migration_retains_indexed_vector_and_attempts(self):
        with tempfile.TemporaryDirectory() as state:
            with sqlite3.connect(Path(state) / 'ingest.sqlite') as db:
                db.executescript('''CREATE TABLE runs (
                    id TEXT PRIMARY KEY,collection TEXT UNIQUE NOT NULL,source TEXT NOT NULL,
                    cursor TEXT,changes_cursor TEXT,pages INTEGER NOT NULL DEFAULT 0,
                    snapshot_complete INTEGER NOT NULL DEFAULT 0,created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL,last_error TEXT,model TEXT NOT NULL);
                    CREATE TABLE documents (
                    run_id TEXT NOT NULL,entity_id TEXT NOT NULL,record TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,
                    next_attempt REAL NOT NULL DEFAULT 0,error TEXT,evidence TEXT,
                    updated_at TEXT NOT NULL,PRIMARY KEY(run_id,entity_id));''')
                db.execute('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?,?,?,?)', ('legacy', 'limburg_legacy', obv.SOURCE, None, 'cursor', 1, 1, 'time', 'time', None, 'govchat-embedding'))
                db.execute('INSERT INTO documents VALUES(?,?,?,?,?,?,?,?,?)', ('legacy', RECORDS[0]['entity_id'], json.dumps(RECORDS[0]), 'indexed', 2, 0, None, None, 'time'))
            worker = obv.Worker(state, self.http, Encoder())
            try:
                job = dict(worker.db.execute('SELECT * FROM documents').fetchone())
                self.assertEqual((job['has_vector'], job['attempts'], job['status']), (1, 2, 'indexed'))
                self.assertEqual(json.loads(job['record']), RECORDS[0])
                self.assertEqual((worker.run_info('legacy')['generation'], worker.run_info('legacy')['refresh_phase']), (0, 'none'))
            finally:
                worker.db.close()


if __name__ == '__main__':
    unittest.main()
