"""Offline, synthetic TOPdesk controller contract tests; no tenant/network services."""
import concurrent.futures
import datetime as dt
import hashlib
import http.client
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services/openbesluitvorming-nightly'))
import controller as c
import topdesk_journal as journal


def event(stage, outcome, identity='synthetic-session', **extra):
    key = hashlib.sha256(json.dumps(['topdesk-v1', stage, outcome, identity], separators=(',', ':')).encode()).hexdigest()
    return dict(version=1, stage=stage, outcome=outcome, event_key=key, **extra)


def attempt(stage='article_write', outcome='started', task='synthetic-task', run=1, reason='write_failed'):
    digest = lambda value: hashlib.sha256(json.dumps(value, separators=(',', ':')).encode()).hexdigest()
    attempt_key = digest([task, run])
    result = dict(version=2, stage=stage, outcome=outcome, task_key=digest(task), attempt_key=attempt_key,
                  event_key=digest(['topdesk-v2', attempt_key, outcome]))
    if outcome == 'failed':
        result['reason'] = reason
    return result


class JournalTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name) / 'jobs.sqlite'
        self.ledger = c.Ledger(self.path)
        self.owner = 'synthetic:owner'
        self.claim = self.ledger.claim('topdesk', self.owner, dt.datetime(2026, 12, 3, 1, tzinfo=dt.timezone.utc))
        self.day = self.claim['day']

    def start(self):
        return self.ledger.start_topdesk(self.day, self.owner)

    def observe(self, value):
        return self.ledger.observe_topdesk(self.day, self.owner, value)

    def finish(self, status='success'):
        return self.ledger.finish('topdesk', self.day, self.owner, status)

    def session(self):
        return self.ledger.history(self.temp.name)['jobs'][0]['session']

    def inventory(self, count=1):
        self.observe(event('article_inventory', 'complete', counts={'enumerated': count, 'pages': 1}, coverage='complete'))

    def disabled(self):
        self.observe(event('attachment_inventory', 'disabled', coverage='disabled'))

    def test_start_owner_missing_and_terminal(self):
        with self.assertRaises(journal.Conflict):
            self.ledger.start_topdesk(self.day, 'wrong-owner')
        with self.assertRaises(journal.Conflict):
            self.ledger.start_topdesk('2026-12-02', self.owner)
        with self.assertRaises(journal.Conflict):
            self.observe(event('article_write', 'acknowledged'))
        self.start()
        original = self.session()
        self.assertEqual(self.start(), {'started': True})
        self.assertEqual(self.session(), original)
        self.finish('error')
        with self.assertRaises(journal.Conflict):
            self.start()
        with self.assertRaises(journal.Conflict):
            self.observe(event('article_write', 'acknowledged'))

    def test_separate_unique_writes_and_success(self):
        self.start()
        self.inventory(2)
        for identity in ('synthetic-a', 'synthetic-b'):
            self.observe(event('article_write', 'acknowledged', identity))
            self.observe(event('article_write', 'acknowledged', identity))
            self.observe(event('attachment_inventory', 'complete', identity, counts={'enumerated': 1, 'pages': 1}, coverage='complete'))
            self.observe(event('attachment_write', 'acknowledged', [identity, 'synthetic-file']))
        self.assertEqual(self.finish()['status'], 'success')
        s = self.session()
        self.assertEqual((s['article_writes'], s['attachment_writes'], s['processed']), (2, 2, 4))
        self.assertEqual(s['coverage'], dict(articles='complete', attachments='complete', scoped_complete=True, corpus_complete=None))
        for key in ('new', 'updated', 'deleted', 'attempts', 'failed_attempts', 'retries', 'snapshot_delta'):
            self.assertIsNone(s[key])
        self.assertGreaterEqual(s['duration_seconds'], 0)
        self.assertNotIn(self.owner, json.dumps(self.ledger.history(self.temp.name)))

    def test_duplicate_finish_matches_request_not_derived_status(self):
        self.start()
        first = self.finish()
        self.assertEqual(first['status'], 'incomplete')
        original = self.session()
        self.assertEqual(self.finish(), first)
        self.assertEqual(self.session(), original)
        with self.assertRaises(journal.Conflict):
            self.finish('error')
        with self.assertRaises(journal.Conflict):
            self.ledger.finish('topdesk', self.day, 'wrong-owner', 'success')

    def test_failed_stage_after_acknowledgement_prevents_success(self):
        self.start()
        self.inventory()
        self.disabled()
        self.observe(event('article_write', 'failed', 'synthetic-a', coverage='unknown'))
        self.observe(event('article_write', 'acknowledged', 'synthetic-a'))
        self.assertEqual(self.finish()['status'], 'error')
        s = self.session()
        self.assertEqual(s['processed'], 1)
        self.assertEqual(s['failures'], 1)
        self.assertEqual(s['failure_counts']['article_write'], 1)
        self.assertEqual(s['reason_counts']['stage_failed'], 1)
        self.assertEqual(sum(s['reason_counts'].values()), 1)
        self.assertIsNone(s['failed_attempts'])
        self.assertIsNone(s['retries'])

    def test_disabled_article_only_scope(self):
        self.start()
        self.inventory()
        self.disabled()
        self.observe(event('article_write', 'acknowledged'))
        self.assertEqual(self.finish()['status'], 'success')
        self.assertEqual(self.session()['coverage']['attachments'], 'disabled')
        self.assertIsNone(self.session()['coverage']['corpus_complete'])

    def test_empty_unknown_article_and_missing_toggle(self):
        self.start()
        self.observe(event('article_inventory', 'unknown', counts={'enumerated': 0, 'pages': 1}, coverage='unknown'))
        self.assertEqual(self.finish()['status'], 'incomplete')
        self.assertEqual(self.session()['coverage']['attachments'], 'unknown')

    def test_empty_attachment_for_only_one_of_two_parents_is_partial(self):
        self.start()
        self.inventory(2)
        for identity in ('synthetic-a', 'synthetic-b'):
            self.observe(event('article_write', 'acknowledged', identity))
        self.observe(event('attachment_inventory', 'complete', 'synthetic-a', counts={'enumerated': 0, 'pages': 1}, coverage='complete'))
        self.assertEqual(self.finish()['status'], 'incomplete')
        self.assertEqual(self.session()['attachment_writes'], 0)
        self.assertEqual(self.session()['coverage']['attachments'], 'unknown')

    def test_all_parents_explicit_empty_attachment_lists_are_complete(self):
        self.start()
        self.inventory()
        self.observe(event('article_write', 'acknowledged'))
        self.observe(event('attachment_inventory', 'complete', 'synthetic-parent', counts={'enumerated': 0, 'pages': 1}, coverage='complete'))
        self.assertEqual(self.finish()['status'], 'success')

    def test_pagination_failure_and_partial_acknowledgements(self):
        self.start()
        self.observe(event('article_inventory', 'failed', counts={'enumerated': 50000, 'pages': 100}, coverage='unknown'))
        self.observe(event('article_write', 'acknowledged'))
        self.assertEqual(self.finish()['status'], 'error')
        self.assertEqual(self.session()['processed'], 1)
        self.assertEqual(self.session()['coverage']['articles'], 'unknown')

    def test_count_mismatch_or_conflicting_inventory_never_success(self):
        self.start()
        self.inventory(2)
        self.disabled()
        self.observe(event('article_write', 'acknowledged'))
        self.assertEqual(self.finish()['status'], 'incomplete')

    def test_multiple_article_inventory_observations_cannot_claim_complete(self):
        self.start()
        self.inventory()
        self.observe(event('article_inventory', 'complete', 'other-synthetic-inventory', counts={'enumerated': 1, 'pages': 1}, coverage='complete'))
        self.disabled()
        self.observe(event('article_write', 'acknowledged', 'synthetic-a'))
        self.observe(event('article_write', 'acknowledged', 'synthetic-b'))
        self.assertEqual(self.finish()['status'], 'incomplete')

    def test_restart_running_retains_lower_bounds_no_end(self):
        self.start()
        self.inventory()
        self.disabled()
        self.observe(event('article_write', 'acknowledged'))
        self.ledger = c.Ledger(self.path)
        self.ledger.recover_worker()
        s = self.session()
        self.assertEqual(s['status'], 'running')
        self.assertEqual(s['processed'], 1)
        self.assertIsNone(s['ended_at'])
        self.assertIsNone(s['duration_seconds'])
        self.assertIsNone(s['coverage']['scoped_complete'])
        self.assertEqual(s['coverage']['articles'], 'unknown')
        self.assertFalse(self.ledger.claim('topdesk', 'next-owner', dt.datetime(2026, 12, 4, 1, tzinfo=dt.timezone.utc))['claimed'])

    def test_abrupt_process_exit_rolls_back_event_and_aggregate(self):
        self.start()
        script = "import sys,os;sys.path.insert(0,sys.argv[1]);import controller as c,topdesk_journal as j;d=c.Ledger(sys.argv[2]);\nwith d.connect() as db:\n db.execute('BEGIN IMMEDIATE');j.observe(db,sys.argv[3],sys.argv[4],__import__('json').loads(sys.argv[5]));os._exit(0)"
        subprocess.run([sys.executable, '-c', script, str(ROOT / 'services/openbesluitvorming-nightly'), str(self.path), self.day, self.owner, json.dumps(event('article_write', 'acknowledged'))], check=True)
        self.ledger = c.Ledger(self.path)
        self.assertEqual(self.session()['events'], 0)
        self.assertEqual(self.session()['processed'], 0)
        self.observe(event('article_write', 'acknowledged'))
        self.assertEqual(self.session()['processed'], 1)

    def test_duplicate_observations_race_and_key_conflict(self):
        self.start()
        value = event('article_inventory', 'complete', counts={'enumerated': 1, 'pages': 1}, coverage='complete')
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: self.observe(value), range(16)))
        self.assertTrue(all(r == {'accepted': True} for r in results))
        self.assertEqual(self.session()['events'], 1)
        bad = dict(value, counts={'enumerated': 2, 'pages': 1})
        with self.assertRaises(journal.Conflict):
            self.observe(bad)
        self.assertEqual(self.session()['inventory']['article']['enumerated'], 1)

    def test_finish_race_and_late_event(self):
        self.start()
        with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
            results = list(pool.map(lambda _: self.finish(), range(16)))
        self.assertTrue(all(r == results[0] for r in results))
        with self.assertRaises(journal.Conflict):
            self.observe(event('article_write', 'acknowledged'))

    def test_conflicting_finish_race_one_request_wins(self):
        self.start()
        def attempt(status):
            try:
                return self.finish(status)
            except journal.Conflict:
                return None
        with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(attempt, ('success', 'error')))
        self.assertEqual(sum(r is not None for r in results), 1)
        self.assertEqual(self.session()['status'], next(r for r in results if r)['status'])

    def test_journal_overflow_accepts_existing_retry_and_preserves_evidence(self):
        self.start()
        value = event('article_write', 'acknowledged')
        with patch.object(journal, 'MAX_EVENTS', 1):
            self.observe(value)
            self.observe(value)
            with self.assertRaises(journal.Conflict):
                self.observe(event('article_write', 'acknowledged', 'different-synthetic'))
        self.assertEqual(self.session()['events'], 1)

    def test_legacy_no_start_finish_unknown_and_idempotent(self):
        result = self.finish()
        self.assertEqual(result['status'], 'success')
        self.assertEqual(self.finish(), result)
        s = self.session()
        self.assertEqual(s['evidence'], 'unknown')
        for key in ('started_at', 'ended_at', 'duration_seconds', 'processed', 'failures', 'events'):
            self.assertIsNone(s[key])
        self.assertIsNone(s['coverage']['scoped_complete'])
        with self.assertRaises(journal.Conflict):
            self.finish('error')

    def test_old_terminal_row_retry_is_owner_bound_without_backfill(self):
        with self.ledger.connect() as db:
            db.execute("UPDATE jobs SET status='error',summary=?", (json.dumps({'complete': True, 'secret': 'PRIVATE_PAYLOAD'}),))
        self.assertEqual(self.finish('error')['status'], 'error')
        job = self.ledger.history(self.temp.name)['jobs'][0]
        self.assertIsNone(job['session'])
        self.assertIsNone(job['corpus']['complete'])
        self.assertNotIn('PRIVATE', json.dumps(job))

    def test_legacy_error_without_start_has_unknown_failure_count(self):
        self.assertEqual(self.finish('error')['status'], 'error')
        self.assertIsNone(self.session()['failures'])
        self.assertIsNone(self.session()['processed'])

    def test_strict_schema_matrix(self):
        valid = []
        for stage in journal.STAGES:
            valid.append(event(stage, 'failed', coverage='unknown'))
            if stage.endswith('_inventory'):
                valid.append(event(stage, 'failed', counts={'enumerated': 0, 'pages': 0}, coverage='unknown'))
        for value in valid:
            journal.validate(value)
        base = event('article_write', 'acknowledged')
        bad = [dict(base, version=True), dict(base, version=1.0), dict(base, event_key='A' * 64),
               dict(base, event_key='a' * 63), dict(base, content='PRIVATE'), dict(base, coverage='complete'),
               dict(base, stage='unknown'), dict(base, outcome='success'), dict(base, stage=[]),
               event('article_inventory', 'complete', counts={'enumerated': 0, 'pages': 1}, coverage='complete'),
               event('attachment_inventory', 'complete', counts={'enumerated': 0, 'pages': 0}, coverage='complete'),
               event('article_inventory', 'unknown', counts={'enumerated': True, 'pages': 1}, coverage='unknown'),
               event('article_inventory', 'failed', counts={'enumerated': 50001, 'pages': 101}, coverage='unknown'),
               event('attachment_inventory', 'disabled', counts={'enumerated': 0, 'pages': 1}, coverage='disabled')]
        for value in bad:
            with self.subTest(value=value), self.assertRaises(ValueError):
                journal.validate(value)

    def test_attempt_delivery_dedup_restart_retries_and_unique_failed_tasks(self):
        self.start()
        for run in (1, 2):
            value = attempt(run=run)
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(lambda _: self.observe(value), range(8)))
            self.observe(attempt(outcome='failed', run=run))
            self.observe(attempt(outcome='failed', run=run))
        self.ledger = c.Ledger(self.path)
        self.observe(attempt(run=3))
        self.observe(attempt(outcome='succeeded', run=3))
        s = self.session()
        self.assertEqual(s['schema_version'], 2)
        self.assertEqual([s[k] for k in ('attempts', 'failed_attempts', 'failed_tasks', 'retries', 'completed_attempts', 'unfinished_attempts')],
                         [3, 2, 1, 2, 1, 0])
        self.assertEqual(s['processed'], 0)  # Attempt terminals never count as unique writes.
        self.assertEqual(s['failures'], 0)  # Separate legacy stage evidence, not double counted.
        self.assertEqual(self.finish()['status'], 'error')
        self.assertNotIn('synthetic-task', json.dumps(s))
        from history import session
        self.assertEqual(session(s)['attempts'], 3)

    def test_attempt_terminal_requires_start_and_is_immutable(self):
        self.start()
        with self.assertRaises(journal.Conflict):
            self.observe(attempt(outcome='succeeded'))
        self.observe(attempt())
        with self.assertRaises(journal.Conflict):
            self.observe(dict(attempt(outcome='succeeded'), task_key='f' * 64))
        self.observe(attempt(outcome='succeeded'))
        with self.assertRaises(journal.Conflict):
            self.observe(attempt(outcome='failed'))
        with self.assertRaises(journal.Conflict):
            self.observe(dict(attempt(), task_key='f' * 64))
        self.assertEqual(self.session()['events'], 2)
        self.assertEqual(self.session()['failed_attempts'], 0)

    def test_unfinished_attempt_survives_restart_and_prevents_success(self):
        self.start()
        self.inventory()
        self.disabled()
        self.observe(event('article_write', 'acknowledged'))
        self.observe(attempt())
        self.ledger = c.Ledger(self.path)
        self.assertEqual(self.session()['unfinished_attempts'], 1)
        self.assertEqual(self.session()['failed_attempts'], 0)
        self.assertEqual(self.finish()['status'], 'incomplete')

    def test_abrupt_attempt_terminal_transaction_rolls_back_all_state(self):
        self.start()
        self.observe(attempt())
        script = "import sys,os,json;sys.path.insert(0,sys.argv[1]);import controller as c,topdesk_journal as j;d=c.Ledger(sys.argv[2]);\nwith d.connect() as db:\n db.execute('BEGIN IMMEDIATE');j.observe(db,sys.argv[3],sys.argv[4],json.loads(sys.argv[5]));os._exit(0)"
        subprocess.run([sys.executable, '-c', script, str(ROOT / 'services/openbesluitvorming-nightly'),
                        str(self.path), self.day, self.owner, json.dumps(attempt(outcome='failed'))], check=True)
        self.ledger = c.Ledger(self.path)
        s = self.session()
        self.assertEqual((s['events'], s['attempts'], s['unfinished_attempts'], s['failed_attempts']), (1, 1, 1, 0))
        self.observe(attempt(outcome='failed'))
        self.assertEqual(self.session()['failed_attempts'], 1)

    def test_old_aggregate_additive_migration_does_not_invent_attempts(self):
        self.start()
        self.observe(event('article_write', 'failed', coverage='unknown'))
        with self.ledger.connect() as db:
            row = db.execute('SELECT aggregate FROM topdesk_sessions').fetchone()
            old = {k: v for k, v in json.loads(row['aggregate']).items()
                   if k not in journal.ATTEMPT_COUNTS and not k.startswith('reason_')}
            db.execute('UPDATE topdesk_sessions SET aggregate=?', (json.dumps(old),))
        self.ledger = c.Ledger(self.path)
        s = self.session()
        self.assertEqual(s['schema_version'], 1)
        self.assertIsNone(s['attempts'])
        self.assertEqual(s['reason_counts']['stage_failed'], 1)

    def test_attempt_strict_schema_and_failure_reason_enum(self):
        for outcome in ('started', 'succeeded', 'failed'):
            journal.validate(attempt(outcome=outcome))
        for reason in journal.REASONS:
            journal.validate(event('article_inventory', 'failed', coverage='unknown', reason=reason))
        for value in (dict(attempt(), event_key='c' * 64), dict(attempt(), attempt_key='bad'),
                      dict(attempt(), content='PRIVATE'), dict(attempt(), reason='transport'),
                      dict(attempt(outcome='failed'), reason='PRIVATE'), dict(attempt(), version=True),
                      dict(attempt(), stage='article_embedding')):
            with self.assertRaises(ValueError):
                journal.validate(value)


class HTTPTests(unittest.TestCase):
    def setUp(self):
        JournalTests.setUp(self)
        self.server = c.BoundedHTTPServer(('127.0.0.1', 0), c.Handler)
        self.server.token, self.server.history_token = 's' * 48, 'h' * 48
        self.server.ledger, self.server.state = self.ledger, self.temp.name
        self.server.history_lock, self.server.history_window, self.server.history_requests = threading.Lock(), time.monotonic(), 0
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)

    def request(self, path, body=None, token=None, raw=None, headers=None, method='POST'):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        self.addCleanup(conn.close)
        h = {'Authorization': 'Bearer ' + (token if token is not None else self.server.token), **(headers or {})}
        conn.request(method, path, body=raw if raw is not None else json.dumps(body or {}).encode(), headers=h)
        response = conn.getresponse()
        return response.status, json.loads(response.read())

    def test_http_owner_auth_start_observe_finish_history(self):
        binding = dict(day=self.day, owner=self.owner)
        for path in ('/start/topdesk', '/observe/topdesk', '/finish/topdesk'):
            self.assertEqual(self.request(path, binding, token='')[0], 401)
            self.assertEqual(self.request(path, binding, token=self.server.history_token)[0], 401)
        self.assertEqual(self.request('/history', token=self.server.token, method='GET')[0], 401)
        self.assertEqual(self.request('/status', token=self.server.history_token, method='GET')[0], 401)
        self.assertEqual(self.request('/start/topdesk', dict(binding, owner='wrong'))[0], 409)
        self.assertEqual(self.request('/start/topdesk', binding), (200, {'started': True}))
        value = dict(binding, event=event('article_write', 'acknowledged'))
        self.assertEqual(self.request('/observe/topdesk', dict(value, owner='wrong'))[0], 409)
        self.assertEqual(self.request('/finish/topdesk', dict(binding, owner='wrong', status='success'))[0], 409)
        self.assertEqual(self.request('/observe/topdesk', value), (200, {'accepted': True}))
        self.assertEqual(self.request('/observe/topdesk', value), (200, {'accepted': True}))
        code, history = self.request('/history', token=self.server.history_token, method='GET')
        self.assertEqual(code, 200)
        self.assertEqual(history['jobs'][0]['session']['processed'], 1)
        self.assertIsNone(history['jobs'][0]['ended_at'])
        code, result = self.request('/finish/topdesk', dict(binding, status='success'))
        self.assertEqual((code, result['finished'], result['status']), (200, True, 'incomplete'))
        self.assertEqual(self.request('/finish/topdesk', dict(binding, status='success')), (code, result))
        self.assertEqual(self.request('/observe/topdesk', value)[0], 409)

    def test_http_bounds_duplicate_keys_types_unknown_fields_and_safe_errors(self):
        for raw in (b'[]', b'null', b'{', b'{"owner":true}', b'{"owner":12}',
                    b'{"owner":"synthetic","owner":"other"}', b'{"owner":NaN}',
                    b'{"owner":"PRIVATE_EXCEPTION", "timestamp":"2026-12-03"}',
                    b'{"owner":"non ascii \xc3\xa9"}', b'\xff'):
            code, result = self.request('/claim/topdesk', raw=raw)
            self.assertEqual(code, 400)
            self.assertEqual(result, {'error': 'invalid_request'})
        self.assertEqual(self.request('/observe/topdesk', raw=b'{"day":"2026-12-03","owner":"synthetic:owner","event":{"version":1,"version":1}}')[0], 400)
        self.assertEqual(self.request('/start/topdesk', raw=b'x' * 2049)[0], 400)
        self.assertEqual(self.request('/start/topdesk', raw=b'{}', headers={'Transfer-Encoding': 'chunked'})[0], 400)
        self.assertEqual(self.request('/start/topdesk?redirect=1', dict(day=self.day, owner=self.owner))[0], 404)
        with patch.object(self.ledger, 'start_topdesk', side_effect=RuntimeError('PRIVATE_EXCEPTION')):
            self.assertEqual(self.request('/start/topdesk', dict(day=self.day, owner=self.owner)), (503, {'error': 'controller_unavailable'}))

    def test_http_legacy_finish_and_duplicate_length_header(self):
        binding = dict(day=self.day, owner=self.owner, status='error')
        code, result = self.request('/finish/topdesk', binding)
        self.assertEqual((code, result['finished'], result['status']), (200, True, 'error'))
        self.assertEqual(self.request('/finish/topdesk', binding), (code, result))
        conn = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        self.addCleanup(conn.close)
        conn.putrequest('POST', '/start/topdesk')
        conn.putheader('Authorization', 'Bearer ' + self.server.token)
        conn.putheader('Content-Length', '2')
        conn.putheader('Content-Length', '2')
        conn.endheaders(b'{}')
        response = conn.getresponse()
        self.assertEqual(response.status, 400)
        self.assertEqual(json.loads(response.read()), {'error': 'invalid_request'})


if __name__ == '__main__':
    unittest.main()
