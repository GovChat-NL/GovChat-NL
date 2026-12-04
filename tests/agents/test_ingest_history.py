"""Synthetic history boundaries; no live data, mounts, or worker modifications."""
import datetime as dt
import http.client
import json
from pathlib import Path
import sys
import tempfile
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services/openbesluitvorming-ingest'))
sys.path.insert(0, str(ROOT / 'services/openbesluitvorming-nightly'))
import controller
import history
import topdesk_journal


class HistoryTests(unittest.TestCase):
    def fixtures(self):
        return json.loads((ROOT / 'tests/manual/ingest-history-fixture.json').read_text())

    def sanitize_fixture(self, value):
        return history.sanitize({'source': value['source'], 'day': value['day'],
            'status': value['session_status'], 'started_at': value.get('claimed_at'),
            'ended_at': value.get('ended_at'), 'summary': json.dumps({
                'session': value['session'], 'complete': value.get('corpus', {}).get('complete'),
                'counts': value.get('corpus', {}).get('checkpoint_counts')})})

    def test_truthful_scans_failures_writes_running_and_legacy(self):
        rows = list(map(self.sanitize_fixture, self.fixtures()))
        self.assertNotIn('UNSAFE_HISTORY', json.dumps(rows))
        self.assertFalse(rows[0]['session']['snapshot_complete'])
        self.assertEqual(rows[0]['session']['reason'], 'page_budget')
        self.assertEqual(rows[1]['session']['status'], 'completed_with_failures')
        self.assertEqual(rows[1]['session']['attempts'], 7)
        self.assertEqual(rows[1]['session']['processed'], 6)
        self.assertEqual(rows[1]['session']['errors'], [{'stage': 'embedding', 'reason': 'rate_limited', 'count': 2}])
        self.assertFalse(rows[1]['corpus']['complete'])
        self.assertEqual(rows[2]['session']['article_writes'], 2)
        self.assertEqual(rows[2]['session']['inventory']['article']['enumerated'], 5)
        self.assertEqual(rows[2]['session']['coverage']['attachments'], 'disabled')
        self.assertTrue(rows[2]['session']['coverage']['scoped_complete'])
        for row in rows[2:5]:
            self.assertTrue(all(v is None for v in row['corpus'].values()))
            self.assertIsNone(row['session']['attempts'])
            self.assertIsNone(row['session']['new'])
        self.assertIsNone(rows[3]['ended_at'])
        self.assertIsNone(rows[3]['session']['duration_seconds'])
        self.assertEqual(rows[3]['session']['attachment_writes'], 2)
        self.assertIsNone(rows[4]['started_at'])
        self.assertIsNone(rows[4]['session']['processed'])
        self.assertIsNone(rows[4]['session']['inventory']['article']['enumerated'])
        self.assertEqual(rows[4]['session']['coverage']['articles'], 'unknown')
        for row, counters in zip(rows[5:], [(6, 3, 2, 1, 4), (1, 1, 0, 0, 0)]):
            self.assertIsNone(row['started_at'])
            self.assertTrue(all(v is None for v in row['corpus'].values()))
            self.assertIsNone(row['session']['new'])
            self.assertEqual(tuple(row['session'][key] for key in
                ('attempts', 'completed_attempts', 'failed_attempts', 'unfinished_attempts', 'retries')), counters)

    def test_strict_types_bounds_enums_and_bounded_error_groups(self):
        for bad in (True, False, '1', [], {}, -1, 0.5, float('nan'), float('inf'), 10**1000):
            with self.subTest(bad=str(bad)[:30]):
                result = history.session({'evidence': 'persisted_session_outcomes', 'attempts': bad,
                    'task_seconds': bad, 'stage': bad, 'reason': bad, 'errors': [{'stage': 'embedding', 'reason': 'task_failed', 'count': bad}]})
                self.assertIsNone(result['attempts'])
                self.assertEqual(result['errors'], [])
                self.assertIsNone(result['stage'])
        for evidence in ('persisted_session_outcomes', 'persisted_topdesk_events'):
            result = history.session({'evidence': evidence, 'schema_version': 1, 'processed': 10**12})
            self.assertEqual(result['processed'], 10**12)
            self.assertIsNone(history.session({'evidence': evidence, 'schema_version': 1, 'processed': 10**12+1})['processed'])
        self.assertIsNone(history.session({'evidence': 'persisted_session_outcomes', 'errors': [{}]*513})['errors'])
        self.assertIsNone(history.session({'evidence': 'persisted_topdesk_events', 'schema_version': True}))
        self.assertIsNone(history.day('2026-02-30'))
        for value in ('2026-02-30T01:00:00Z', '2026-12-03', '2026-12-03T01:00:00', 'UNSAFE_HISTORY'):
            self.assertIsNone(history.timestamp(value))

    def test_queue_completion_never_proves_corpus_coverage(self):
        for summary in ({'complete': True}, {'complete': True, 'snapshot_complete': True,
                         'counts': {'indexed': 9, 'pending': 0, 'retry': 0, 'dead_letter': 0}},
                        {'complete': True, 'session': {'evidence': 'persisted_session_outcomes',
                         'schema_version': 2, 'status': 'success', 'corpus_complete': True}}):
            row = history.sanitize({'source': 'openbesluitvorming', 'status': 'success',
                                    'summary': json.dumps(summary)})
            self.assertIsNone(row['corpus']['complete'])
        for contrary in ({'complete': False}, {'complete': True, 'snapshot_complete': False},
                         *({'complete': True, 'counts': {state: 1}}
                           for state in ('pending', 'processing', 'retry', 'dead_letter')),
                         {'complete': True, 'audit': {'Document': {'missing_retained': 1}}},
                         {'complete': True, 'session': {'evidence': 'persisted_session_outcomes',
                          'corpus_complete': False}}):
            row = history.sanitize({'source': 'openbesluitvorming', 'status': 'success',
                                    'summary': json.dumps(contrary)})
            self.assertIs(row['corpus']['complete'], False)

    def test_claim_counts_require_explicit_measurement_evidence(self):
        base = {'evidence': 'persisted_session_outcomes', 'attempts': 9, 'retries': 3, 'processed': 7}
        for version in (None, 1, 2):
            result = history.session(dict(base, schema_version=version))
            self.assertEqual(result['processed'], 7)
            self.assertIsNone(result['attempts'])
            self.assertIsNone(result['retries'])
            self.assertEqual(result['claim_evidence'], 'unknown')
            self.assertIsNone(result['status'])
        measured = history.session(dict(base, schema_version=2, claim_evidence='persisted_session_claims'))
        self.assertEqual((measured['attempts'], measured['retries']), (9, 3))
        zero = history.session(dict(base, schema_version=2, claim_evidence='persisted_session_claims', attempts=0, retries=0))
        self.assertEqual((zero['attempts'], zero['retries'], zero['processed']), (0, 0, 7))

    def test_legacy_and_interruption_do_not_invent_measurements(self):
        for summary in (None, 'UNSAFE_HISTORY', '[]', '{"counts":{"indexed":9},"complete":true}'):
            result = history.sanitize({'source': 'topdesk', 'day': [], 'status': 'success', 'summary': summary})
            self.assertIsNone(result['session'])
            self.assertIsNone(result['duration_seconds'])
            self.assertTrue(all(v is None for v in result['corpus'].values()))
        value = self.fixtures()[1]
        value['session_status'] = 'interrupted'
        result = self.sanitize_fixture(value)
        self.assertIsNotNone(result['recovered_at'])
        self.assertIsNone(result['ended_at'])
        self.assertIsNone(result['session']['ended_at'])
        self.assertIsNone(result['session']['elapsed_seconds'])
        value['session_status'] = 'error'
        value['session']['status'] = 'running'
        result = self.sanitize_fixture(value)
        self.assertIsNone(result['ended_at'])
        self.assertIsNone(result['duration_seconds'])

    def test_source_evidence_cannot_be_relabelled(self):
        value = self.fixtures()[2]
        value['source'] = 'openbesluitvorming'
        self.assertIsNone(self.sanitize_fixture(value)['session'])
        value = self.fixtures()[0]
        value['source'] = 'topdesk'
        self.assertIsNone(self.sanitize_fixture(value)['session'])

    def test_finalized_observation_end_precedes_ledger_publication_end(self):
        value = self.fixtures()[1]
        value['ended_at'] = '2026-12-02T01:12:00Z'
        result = self.sanitize_fixture(value)
        self.assertEqual(result['ended_at'], '2026-12-02T01:11:00+00:00')
        self.assertEqual(result['duration_seconds'], 600)
        self.assertEqual(result['session']['elapsed_seconds'], 599)

    def test_real_controller_history_api_safe_schema_auth_and_bounds(self):
        with tempfile.TemporaryDirectory() as root:
            ledger = controller.Ledger(Path(root) / 'jobs.sqlite')
            instant = dt.datetime(2026, 12, 3, 1, tzinfo=dt.timezone.utc)
            claim = ledger.claim('topdesk', 'synthetic-owner', instant)
            ledger.start_topdesk(claim['day'], 'synthetic-owner')
            ledger.observe_topdesk(claim['day'], 'synthetic-owner', {'version': 1, 'stage': 'article_write', 'outcome': 'acknowledged', 'event_key': 'a'*64})
            # The existing controller exports TOPdesk's independent fixed summary,
            # whereas OBV goes through history.sanitize. Verify both boundaries.
            server = controller.ThreadingHTTPServer(('127.0.0.1', 0), controller.Handler)
            server.token, server.history_token = 's'*48, 'r'*48
            server.ledger, server.state = ledger, root
            server.history_lock, server.history_window, server.history_requests = threading.Lock(), time.monotonic(), 0
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                def request(path, token='r'*48):
                    connection = http.client.HTTPConnection('127.0.0.1', server.server_port)
                    try:
                        connection.request('GET', path, headers={'Authorization': 'Bearer '+token})
                        response = connection.getresponse()
                        return response.status, json.loads(response.read())
                    finally:
                        connection.close()
                for query in ('limit=0', 'limit=31', 'offset=10001', 'offset=-1', 'limit=1&limit=2', 'url=http://invalid', 'limit=1.5'):
                    self.assertEqual(request('/history?'+query)[0], 400)
                self.assertEqual(request('/history', 's'*48)[0], 401)
                status, result = request('/history?limit=30&offset=0')
                self.assertEqual(status, 200)
                self.assertNotIn('synthetic-owner', json.dumps(result))
                self.assertNotIn('a'*64, json.dumps(result))
                session = result['jobs'][0]['session']
                safe = history.session(session)
                self.assertEqual(set(session), set(safe))
                self.assertEqual(safe['article_writes'], 1)
                self.assertIsNone(safe['attempts'])
                self.assertIsNone(safe['duration_seconds'])
                self.assertEqual(set(safe['failure_counts']), set(topdesk_journal.STAGES))
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == '__main__':
    unittest.main()
