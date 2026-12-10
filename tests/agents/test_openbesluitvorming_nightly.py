import concurrent.futures
import contextlib
import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import threading
import types
import unittest
from unittest.mock import MagicMock, patch
import urllib.error
import urllib.request

import sys
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services/openbesluitvorming-ingest'))
sys.path.insert(0, str(ROOT / 'services/openbesluitvorming-nightly'))
import controller as c
from worker import bounded_setting


def instant(text):
    return dt.datetime.fromisoformat(text)


class Tests(unittest.TestCase):
    def test_image_packages_controller_local_imports(self):
        import ast
        import shutil
        import subprocess

        source = ROOT / 'services/openbesluitvorming-nightly'
        dockerfile = (source / 'Dockerfile').read_text()
        copies = {}
        for line in dockerfile.splitlines():
            parts = line.split()
            if parts and parts[0] == 'COPY':
                self.assertEqual(parts[1], '--chown=10001:10001')
                copies[Path(parts[2]).name] = Path(parts[3]).name
        self.assertEqual(copies['controller.py'], 'nightly_controller.py')
        self.assertEqual(copies['history.py'], 'history.py')
        self.assertEqual(copies['topdesk_journal.py'], 'topdesk_journal.py')
        # Derive the local module closure, so the next controller dependency
        # cannot silently be omitted from the image either.
        pending, visited = ['controller.py'], set()
        with tempfile.TemporaryDirectory() as directory:
            destination = Path(directory)
            while pending:
                name = pending.pop()
                if name in visited:
                    continue
                visited.add(name)
                self.assertIn(name, copies, name)
                shutil.copyfile(source / name, destination / copies[name])
                for node in ast.walk(ast.parse((source / name).read_text())):
                    modules = [alias.name for alias in node.names] if isinstance(node, ast.Import) else [node.module] if isinstance(node, ast.ImportFrom) and node.module else []
                    for module in modules:
                        dependency = module.split('.')[0] + '.py'
                        if (source / dependency).is_file():
                            pending.append(dependency)
            result = subprocess.run([sys.executable, '-I', '-c',
                'import sys; sys.path.insert(0, sys.argv[1]); import nightly_controller',
                str(destination)], capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.ledger = c.Ledger(Path(self.temp.name) / 'jobs.sqlite')
        self.normal = instant('2026-12-02T01:00:00+00:00')

    def test_normal_schedule(self):
        self.assertTrue(c.due(self.normal))
        self.assertFalse(c.due(instant('2026-12-02T00:00:00+00:00')))
        self.assertFalse(c.due(instant('2026-12-02T02:00:00+00:00')))

    def test_spring_fallback(self):
        self.assertTrue(c.due(instant('2027-03-28T01:00:00+00:00')))
        self.assertEqual(instant('2027-03-28T01:00:00+00:00').astimezone(c.ZONE).hour, 3)
        self.assertFalse(c.due(instant('2027-03-27T02:00:00+00:00')))

    def test_summer_two(self):
        self.assertTrue(c.due(instant('2027-06-02T00:00:00+00:00')))

    def test_autumn_once(self):
        first = instant('2027-10-31T00:00:00+00:00')
        second = instant('2027-10-31T01:00:00+00:00')
        self.assertTrue(c.due(first))
        self.assertTrue(c.due(second))
        a = self.ledger.claim('topdesk', '1', first)
        self.ledger.finish('topdesk', a['day'], '1', 'success')
        self.assertFalse(self.ledger.claim('topdesk', '2', second)['claimed'])

    def test_concurrent_claims(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda i: self.ledger.claim('topdesk', str(i), self.normal), range(16)))
        self.assertEqual(sum(r['claimed'] for r in results), 1)

    def test_overlap_next_day(self):
        self.ledger.claim('topdesk', 'a', self.normal)
        self.assertEqual(self.ledger.claim('topdesk', 'b', self.normal + dt.timedelta(days=1))['reason'], 'previous_run_active')

    def test_owner_and_errors(self):
        a = self.ledger.claim('topdesk', 'a', self.normal)
        with self.assertRaises(ValueError):
            self.ledger.finish('topdesk', a['day'], 'b', 'success')
        self.ledger.finish('topdesk', a['day'], 'a', 'error')
        self.assertFalse(self.ledger.claim('topdesk', 'b', self.normal)['claimed'])
        self.assertTrue(self.ledger.claim('topdesk', 'b', self.normal + dt.timedelta(days=1))['claimed'])

    def test_outside_schedule_does_not_write(self):
        self.assertFalse(self.ledger.claim('openbesluitvorming', 'a', self.normal + dt.timedelta(hours=8))['claimed'])
        self.assertEqual(self.ledger.snapshot(), [])

    def test_recovery_is_source_specific(self):
        self.ledger.claim('topdesk', 'a', self.normal)
        self.ledger.claim('openbesluitvorming', 'b', self.normal)
        self.ledger.recover_worker()
        states = {r['source']: r['status'] for r in self.ledger.snapshot()}
        self.assertEqual(states, {'topdesk': 'running', 'openbesluitvorming': 'interrupted'})

    def test_durable_restart(self):
        self.ledger.claim('topdesk', 'a', self.normal)
        again = c.Ledger(Path(self.temp.name) / 'jobs.sqlite')
        self.assertFalse(again.claim('topdesk', 'b', self.normal)['claimed'])

    def test_http_auth_and_parameter_rejection(self):
        server = c.ThreadingHTTPServer(('127.0.0.1', 0), c.Handler)
        server.token, server.ledger, server.state = 'x' * 48, self.ledger, self.temp.name
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}'
        for path in ('/status', '/preview', '/claim/topdesk'):
            request = urllib.request.Request(base + path, data=b'{}' if 'claim' in path else None)
            with self.assertRaises(urllib.error.HTTPError) as caught:
                urllib.request.urlopen(request)
            self.assertEqual(caught.exception.code, 401)
            caught.exception.close()
        request = urllib.request.Request(base + '/claim/topdesk', data=b'{"owner":"1","timestamp":"2026-12-02"}',
                                         headers={'Authorization': 'Bearer ' + server.token})
        with self.assertRaises(urllib.error.HTTPError) as caught:
            urllib.request.urlopen(request)
        self.assertEqual(caught.exception.code, 400)
        caught.exception.close()
        self.assertEqual(self.ledger.snapshot(), [])

    def test_workflow_schedule_and_error_branch(self):
        import build_workflows as b
        for source in ('topdesk', 'openbesluitvorming'):
            w = b.workflow(source)
            self.assertEqual(w['settings']['timezone'], 'Europe/Amsterdam')
            self.assertFalse(w['active'])
            schedule = next(n for n in w['nodes'] if 'scheduleTrigger' in n['type'])
            self.assertEqual(schedule['parameters']['rule']['interval'][0]['expression'], '0 0 2,3 * * *')
            self.assertFalse(any('webhook' in n['type'].lower() for n in w['nodes']))
        w = b.workflow('topdesk')
        self.assertEqual(w['connections']['Run existing TOPdesk ingest']['main'][1][0]['node'], 'Compact TOPdesk error')
        self.assertEqual(w['connections']['Compact TOPdesk error']['main'][0][0]['node'], 'Record error')
        for status in ('success', 'error'):
            compact = next(n for n in w['nodes'] if n['name'] == 'Compact TOPdesk ' + status)
            self.assertEqual(compact['parameters']['jsCode'], 'return [{json:{status:"' + status + '"}}];')

    def worker_probe(self, before, failure=False):
        claim = self.ledger.claim('openbesluitvorming', 'worker-test', self.normal)
        worker = MagicMock()
        worker.catalog = None
        run = dict(before, id=c.RUN_ID, collection=c.COLLECTION, generation=2, complete=False)
        worker.execute.return_value = {'runs': [run]}
        if failure:
            worker.execute.side_effect = RuntimeError('test_failure')
        module = types.SimpleNamespace(Worker=MagicMock(return_value=worker), lock=MagicMock(return_value=contextlib.nullcontext()), bounded_setting=bounded_setting)
        with patch.dict('sys.modules', {'worker': module}), patch.object(c, 'checkpoint', return_value=before), patch('observation.begin'), patch('observation.finish', return_value=None):
            c.run_worker(self.ledger, claim, self.temp.name)
        module.lock.assert_called_once()
        worker.db.close.assert_called_once()
        return worker, self.ledger.snapshot()[0]

    def test_worker_refresh_settled_with_retained_dead_letters(self):
        worker, job = self.worker_probe({'snapshot_complete': True, 'refresh_phase': 'complete',
                                         'counts': {'indexed': 56475, 'dead_letter': 203}})
        worker.refresh.assert_called_once_with(c.RUN_ID, approve=True)
        worker.execute.assert_called_once_with(c.RUN_ID, 500, 500, 100, True, 2, inventory_seconds=300, processing_seconds=1800)
        self.assertEqual(job['status'], 'incomplete')
        self.assertFalse(json.loads(job['summary'])['complete'])

    def test_worker_resumes_unsettled_generation(self):
        worker, job = self.worker_probe({'snapshot_complete': False, 'refresh_phase': 'inventory', 'counts': {'pending': 2}})
        worker.refresh.assert_not_called()
        self.assertEqual(job['status'], 'incomplete')

    def test_worker_retry_queue_does_not_starve_new_refresh(self):
        worker, job = self.worker_probe({'snapshot_complete': True, 'refresh_phase': 'complete', 'counts': {'retry': 1}})
        worker.refresh.assert_called_once_with(c.RUN_ID, approve=True)
        self.assertEqual(job['status'], 'incomplete')

    def test_worker_exception_recorded(self):
        worker, job = self.worker_probe({'snapshot_complete': True, 'refresh_phase': 'complete', 'counts': {}}, failure=True)
        self.assertEqual(job['status'], 'error')
        self.assertEqual(json.loads(job['summary'])['error_type'], 'RuntimeError')

    def test_failed_attempt_then_settled_queue_cannot_leave_ledger_success(self):
        claim = self.ledger.claim('openbesluitvorming', 'worker-test', self.normal)
        worker = MagicMock()
        worker.catalog = None
        run = {'snapshot_complete': True, 'refresh_phase': 'complete', 'counts': {}, 'complete': True}
        worker.execute.return_value = {'runs': [run]}
        module = types.SimpleNamespace(Worker=lambda state: worker, lock=lambda state: contextlib.nullcontext(), bounded_setting=bounded_setting)
        session = {'status': 'completed_with_failures', 'corpus_complete': False}
        with patch.dict('sys.modules', {'worker': module}), patch.object(c, 'checkpoint', return_value=run), patch('observation.begin'), patch('observation.finish', return_value=session):
            c.run_worker(self.ledger, claim, self.temp.name)
        job = self.ledger.snapshot()[0]
        self.assertEqual(job['status'], 'incomplete')
        self.assertEqual(json.loads(job['summary'])['outcome'], 'completed_with_failures')
        self.assertFalse(json.loads(job['summary'])['complete'])

    def test_checkpoint_reads_pre_refresh_schema_before_worker_migration(self):
        with sqlite3.connect(Path(self.temp.name) / 'ingest.sqlite') as db:
            db.execute('CREATE TABLE runs(id TEXT,collection TEXT,source TEXT,model TEXT,snapshot_complete INTEGER)')
            db.execute('INSERT INTO runs VALUES(?,?,?,?,?)', (c.RUN_ID, c.COLLECTION, c.SOURCE, 'govchat-embedding', 1))
            db.execute('CREATE TABLE documents(run_id TEXT,status TEXT)')
            db.execute('INSERT INTO documents VALUES(?,?)', (c.RUN_ID, 'retry'))
        checkpoint = c.checkpoint(self.temp.name)
        self.assertEqual((checkpoint['generation'], checkpoint['refresh_phase'], checkpoint['counts']), (0, 'none', {'retry': 1}))


class HistoryTests(unittest.TestCase):
    setUp = Tests.setUp

    def test_observation_finalization_failure_closes_worker_and_marks_error(self):
        claim = self.ledger.claim('openbesluitvorming', 'worker-test', self.normal)
        worker = MagicMock()
        worker.catalog = None
        run = {'snapshot_complete': True, 'refresh_phase': 'apply', 'counts': {}, 'complete': True}
        worker.execute.return_value = {'runs': [run]}
        module = types.SimpleNamespace(Worker=MagicMock(return_value=worker), lock=MagicMock(return_value=contextlib.nullcontext()), bounded_setting=bounded_setting)
        with patch.dict('sys.modules', {'worker': module}), patch.object(c, 'checkpoint', return_value=run), patch('observation.begin'), patch('observation.finish', side_effect=RuntimeError('SECRET_RAW')):
            c.run_worker(self.ledger, claim, self.temp.name)
        worker.db.close.assert_called_once()
        job = self.ledger.snapshot()[0]
        self.assertEqual(job['status'], 'error')
        self.assertNotIn('SECRET_RAW', job['summary'])

    def test_legacy_rows_unknown_redacted_and_migration(self):
        # The base controller's old schema must migrate in place, not replace jobs.
        path = Path(self.temp.name) / 'old.sqlite'
        with sqlite3.connect(path) as db:
            db.execute('CREATE TABLE jobs(source TEXT,day TEXT,owner TEXT,status TEXT,started_at TEXT,ended_at TEXT,summary TEXT,PRIMARY KEY(source,day))')
            db.execute('INSERT INTO jobs VALUES(?,?,?,?,?,?,?)', ('openbesluitvorming', '2026-12-01', 'SECRET_OWNER', 'success',
                '2026-12-01T01:00:00+00:00', '2026-12-01T02:00:00+00:00', json.dumps({
                    'counts': {'indexed': 56649, 'dead_letter': 203, 'retry': 2}, 'complete': True,
                    'snapshot_complete': 1, 'error': 'SECRET_TOKEN raw text', 'source_record': {'text': 'PRIVATE_TEXT'}})))
        ledger = c.Ledger(path)
        job = ledger.history(self.temp.name)['jobs'][0]
        self.assertIsNone(job['session'])
        self.assertIsNone(job['started_at'])
        self.assertIsNone(job['duration_seconds'])
        self.assertFalse(job['corpus']['complete'])
        self.assertEqual(job['corpus']['checkpoint_counts']['indexed'], 56649)
        self.assertNotIn('SECRET', json.dumps(job))
        self.assertNotIn('PRIVATE_TEXT', json.dumps(job))
        self.assertEqual(len(ledger.snapshot()), 1)

    def test_history_read_token_cannot_start_or_read_raw_status(self):
        import time
        server = c.ThreadingHTTPServer(('127.0.0.1', 0), c.Handler)
        server.token, server.history_token = 's' * 48, 'r' * 48
        server.ledger, server.state = self.ledger, self.temp.name
        server.history_lock, server.history_window, server.history_requests = threading.Lock(), time.monotonic(), 0
        threading.Thread(target=server.serve_forever, daemon=True).start()
        self.addCleanup(server.server_close)
        self.addCleanup(server.shutdown)
        base = f'http://127.0.0.1:{server.server_port}'
        def request(path, token=None, post=False):
            req = urllib.request.Request(base + path, data=b'{"owner":"evil"}' if post else None,
                headers={'Authorization': 'Bearer ' + token} if token else {})
            try:
                with urllib.request.urlopen(req) as response:
                    return response.status, json.load(response), response.headers
            except urllib.error.HTTPError as error:
                with error:
                    return error.code, json.load(error), error.headers
        self.assertEqual(request('/history')[0], 401)
        self.assertEqual(request('/history', server.token)[0], 401)
        self.assertEqual(request('/status', server.history_token)[0], 401)
        self.assertEqual(request('/start/openbesluitvorming', server.history_token, True)[0], 401)
        for query in ('limit=31', 'offset=10001', 'limit=1&limit=2', 'url=http://evil', 'limit=x'):
            self.assertEqual(request('/history?' + query, server.history_token)[0], 400)
        code, data, headers = request('/history?limit=1', server.history_token)
        self.assertEqual(code, 200)
        self.assertEqual(data['jobs'], [])
        self.assertEqual(headers['Cache-Control'], 'no-store')
        server.history_requests = 60
        self.assertEqual(request('/history', server.history_token)[0], 429)
        self.assertEqual(self.ledger.snapshot(), [])

    def test_recovery_time_is_not_actual_end_or_duration(self):
        from history import sanitize
        row = {'source': 'openbesluitvorming', 'day': '2026-12-02', 'status': 'interrupted',
               'started_at': '2026-12-02T01:00:00Z', 'ended_at': '2026-12-02T03:00:00Z'}
        job = sanitize(row, {'started_at': '2026-12-02T01:01:00Z', 'evidence': 'persisted_session_outcomes'})
        self.assertIsNone(job['ended_at'])
        self.assertIsNone(job['duration_seconds'])
        self.assertIsNotNone(job['recovered_at'])

    def test_actual_duration_and_missing_coverage(self):
        from history import sanitize
        job = sanitize({'source': 'openbesluitvorming', 'day': '2026-12-02', 'status': 'success',
                        'started_at': '2026-12-02T01:00:00Z', 'ended_at': '2026-12-02T02:00:00Z',
                        'summary': json.dumps({'complete': True, 'audit': {'Document': {'missing_retained': 1}}})},
                       {'started_at': '2026-12-02T01:01:00Z', 'evidence': 'persisted_session_outcomes',
                        'new': 3, 'processed': 4, 'performance': {'stages': ['SECRET']}})
        self.assertEqual(job['duration_seconds'], 3540)
        self.assertFalse(job['corpus']['complete'])
        self.assertEqual(job['session']['new'], 3)
        self.assertNotIn('SECRET', json.dumps(job))

    def test_pagination_is_bounded_and_no_overlap(self):
        for i in range(35):
            with self.ledger.connect() as db:
                db.execute('INSERT INTO jobs(source,day,owner,status,started_at) VALUES(?,?,?,?,?)',
                           ('topdesk', f'2026-11-{i+1:02}', 'owner', 'success', f'2026-11-{i+1:02}T01:00:00Z'))
        page = self.ledger.history(self.temp.name, 30, 0)
        rest = self.ledger.history(self.temp.name, 30, 30)
        self.assertEqual(len(page['jobs']), 30)
        self.assertTrue(page['has_more'])
        self.assertEqual(len(rest['jobs']), 5)
        self.assertFalse(rest['has_more'])
        for bounds in ((0, 0), (31, 0), (1, -1), (1, 10001)):
            with self.assertRaises(ValueError):
                self.ledger.history(self.temp.name, *bounds)


class ObservationTests(unittest.TestCase):
    def setUp(self):
        import observation
        self.o = observation
        spec = importlib.util.spec_from_file_location('ingest_fixture_helpers', ROOT / 'tests/agents/test_openbesluitvorming_ingest.py')
        helpers = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(helpers)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.worker = helpers.obv.Worker(self.temp.name, helpers.FakeHttp(), helpers.Encoder())
        self.addCleanup(self.worker.db.close)
        self.worker.fresh('test', 'limburg_test')
        self.worker.page(self.worker.run_info('test'), 5)
        self.o.begin(self.worker, 'session-1', 'test', '2026-12-02T01:00:01Z')
        self.jobs = [dict(row) for row in self.worker.db.execute('SELECT * FROM documents ORDER BY entity_id')]
        def close_catalog():
            if self.worker.catalog:
                self.worker.catalog.close()
        self.addCleanup(close_catalog)

    def outcome(self, job, outcome='indexed', error=None, claim=True):
        if claim:
            with self.worker.db:
                self.o.claim_attempt(self.worker, job)
        future = concurrent.futures.Future()
        future.set_result((outcome, error, {}, 1.25, {}))
        self.worker.persist_task('test', job, future)

    def test_unique_successes_failures_retries_and_durable_restart(self):
        self.outcome(self.jobs[0])
        self.outcome(dict(self.jobs[0], has_vector=1), claim=False)  # replay, not a new claim/update
        self.outcome(dict(self.jobs[1], has_vector=1))
        self.outcome(self.jobs[2], None, type('Error', (), {'code': 'safe', 'stage': 'test', 'evidence': ['PRIVATE']})())
        self.outcome(dict(self.jobs[2], status='retry', attempts=1))
        self.outcome(dict(self.jobs[3], has_vector=1), 'deleted')
        self.outcome(dict(self.jobs[3], has_vector=1), 'deleted', claim=False)
        stats = self.o.finish(self.worker, {'performance': {'workers': 2, 'elapsed_seconds': 10}})
        self.assertEqual(stats['attempts'], 5)
        self.assertEqual({key: stats[key] for key in ('new','updated','deleted','processed','failures','retries')},
                         {'new': 2, 'updated': 1, 'deleted': 1, 'processed': 7, 'failures': 1, 'retries': 1})
        with sqlite3.connect(Path(self.temp.name) / 'ingest.sqlite') as db:
            db.row_factory = sqlite3.Row
            self.assertEqual(self.o.read(db, 'session-1'), stats)
            self.assertNotIn('PRIVATE', db.execute('SELECT details FROM ingest_sessions').fetchone()[0])
        self.o.begin(self.worker, 'session-2', 'test', '2026-12-03T01:00:00Z')
        self.outcome(dict(self.jobs[0], has_vector=1))
        second = self.o.read(self.worker.db, 'session-2')
        self.assertEqual((second['new'], second['updated'], second['processed']), (0, 1, 1))

    def test_atomic_outcome_rolls_back_if_journal_write_fails(self):
        original = dict(self.worker.db.execute('SELECT * FROM documents WHERE entity_id=?', (self.jobs[0]['entity_id'],)).fetchone())
        with patch.object(self.o, 'persist', side_effect=RuntimeError('fixture')):
            with self.assertRaises(RuntimeError):
                self.outcome(self.jobs[0])
        after = dict(self.worker.db.execute('SELECT * FROM documents WHERE entity_id=?', (self.jobs[0]['entity_id'],)).fetchone())
        self.assertEqual(after, original)
        self.assertEqual(self.o.read(self.worker.db, 'session-1')['processed'], 0)

    def test_performance_survives_inventory_only_and_coordinator_error(self):
        with self.worker.db:
            self.worker.db.execute("UPDATE runs SET refresh_phase='inventory' WHERE id='test'")
        # Inventory-only path (kill switch); pending fixture work stays queued.
        with patch.object(self.worker, 'page', return_value=None), \
                patch.dict(os.environ, {'OBV_PROCESS_DURING_INVENTORY': '0'}):
            result = self.worker.execute('test', 1, 1)
        self.assertEqual(result['session_processed'], 0)
        self.assertEqual(result['performance']['workers'], 2)
        self.assertEqual(result['performance']['peak_inflight'], 0)
        with patch.object(self.worker, 'page', side_effect=RuntimeError('SECRET_RAW')):
            with self.assertRaises(RuntimeError):
                self.worker.execute('test', 1, 1)
        evidence = self.o.finish(self.worker)
        self.assertGreater(evidence['performance']['elapsed_seconds'], 0)
        self.assertNotIn('SECRET_RAW', json.dumps(evidence))

    def test_snapshot_delta_not_generation_or_corpus_total(self):
        with self.worker.db:
            self.worker.db.execute('INSERT INTO refresh_seen VALUES(?,?,?,?,?)', ('test', 0, 'new-entity', 'Document', 'new'))
        stats = self.o.finish(self.worker)
        self.assertEqual(stats['snapshot_delta']['counts'], {'Document:new': 1})
        self.assertEqual(stats['new'], 0)  # audit new is NOT successfully indexed new
        self.o.begin(self.worker, 'session-2', 'test', '2026-12-03T01:00:00Z')
        self.assertEqual(self.o.finish(self.worker)['snapshot_delta']['counts'], {})

    def test_interrupted_session_keeps_only_committed_evidence(self):
        self.outcome(self.jobs[0])
        ledger = c.Ledger(Path(self.temp.name) / 'jobs.sqlite')
        claim = ledger.claim('openbesluitvorming', 'owner', instant('2026-12-02T01:00:00Z'))
        ledger.observe(claim, 'session-1')
        ledger.recover_worker()
        job = ledger.history(self.temp.name)['jobs'][0]
        self.assertEqual(job['session']['new'], 1)
        self.assertEqual(job['session']['processed'], 1)
        self.assertIsNone(job['session']['snapshot_delta'])
        self.assertIsNone(job['corpus']['complete'])
        self.assertIsNone(job['duration_seconds'])

    def test_actual_controller_wrapper_captures_worker_evidence_without_integrations(self):
        self.worker.http.snapshot = (b'', {'X-Has-More': 'false', 'X-Changes-Cursor': 'fixture'})
        self.worker.process = lambda run, job: 'indexed'
        module = types.SimpleNamespace(Worker=lambda state: self.worker, lock=lambda state: contextlib.nullcontext(), bounded_setting=bounded_setting)
        ledger = c.Ledger(Path(self.temp.name) / 'jobs.sqlite')
        claim = ledger.claim('openbesluitvorming', 'owner', instant('2026-12-02T01:00:00Z'))
        # Fixture index outcomes have no real metadata payload; catalog coverage
        # publication itself is covered separately by the existing stats suite.
        with patch.dict('sys.modules', {'worker': module}), patch.object(c, 'RUN_ID', 'test'), patch.object(c, 'COLLECTION', 'limburg_test'), patch('catalog.Catalog.publish'):
            c.run_worker(ledger, claim, self.temp.name)
        job = ledger.history(self.temp.name)['jobs'][0]
        self.assertEqual(job['session_status'], 'success')
        self.assertEqual(job['session']['new'], len(self.jobs))
        self.assertEqual(job['session']['processed'], len(self.jobs))
        self.assertEqual(job['session']['performance']['workers'], 2)
        self.assertIsNotNone(job['started_at'])
        self.assertIsNotNone(job['duration_seconds'])


if __name__ == '__main__':
    unittest.main()
