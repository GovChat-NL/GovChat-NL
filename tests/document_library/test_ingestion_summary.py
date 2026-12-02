import json
import threading
import time
from dataclasses import replace
from unittest.mock import Mock

from helpers import LibraryCase
from document_library.api import API
from document_library.config import LibraryError
from document_library.retrieval import Retrieval
from document_library.scanner import Scanner
from document_library.storage import Storage
from document_library.summary import Summary, validate_summary
from document_library.worker import Worker


class SummaryTests(LibraryCase):
    def model(self, sentences=None):
        transport = Mock()
        transport.json.return_value = {'choices': [{'finish_reason': 'stop', 'message': {
            'content': json.dumps({'sentences': sentences or ['The document concerns housing.', 'It describes local priorities.']})}}]}
        return Summary(self.config, transport), transport

    def test_real_model_request_and_two_sentence_output(self):
        summary, transport = self.model()
        result = summary.generate('synthetic original content')
        self.assertEqual(result['summary'], 'The document concerns housing. It describes local priorities.')
        args, kwargs = transport.json.call_args
        self.assertEqual(args[0], self.config.summary_url)
        self.assertEqual(args[2]['model'], self.config.summary_model)
        self.assertEqual(args[2]['max_tokens'], 512)
        self.assertEqual(args[2]['response_format'], {'type': 'json_object'})
        self.assertEqual(args[2]['messages'][1]['content'], 'synthetic original content')
        self.assertNotIn(self.config.litellm_token, json.dumps(args[2]))
        self.assertEqual(args[3], {'Authorization': 'Bearer ' + self.config.litellm_token})
        self.assertEqual(kwargs['limit'], 16384)

    def test_sentence_count_and_size_validation(self):
        self.assertEqual(validate_summary(['One sentence.']), 'One sentence.')
        for value in ([], ['One.', 'Two.', 'Three.'], ['No terminator'], ['Two. Sentences.'],
                      ['Embedded\nnewline.'], ['x' * 501 + '.'], [123], 'extractive placeholder'):
            self.assertCode('invalid_summary_response', validate_summary, value)

    def test_malformed_and_truncated_model_responses_fail_closed(self):
        summary, transport = self.model()
        for result in ({}, {'choices': []}, {'choices': [{'finish_reason': 'length', 'message': {'content': '{}'}}]},
                       {'choices': [{'finish_reason': 'stop', 'message': {'content': 'unsafe upstream text'}}]},
                       {'choices': [{'finish_reason': 'stop', 'message': {'content': '{"sentences":["One."],"extra":"x"}'}}]}):
            transport.json.return_value = result
            self.assertCode('invalid_summary_response', summary.generate, 'content')

    def test_provider_failure_never_becomes_fake_summary_or_error_body(self):
        summary, transport = self.model()
        transport.json.side_effect = LibraryError('unsafe-provider-body-with-secret', 502)
        error = self.assertCode('summary_failed', summary.generate, 'content')
        self.assertNotIn('secret', str(error))

    def test_bounded_excerpt_coverage_is_explicit_metadata(self):
        summary, transport = self.model()
        summary.config = replace(self.config, summary_input_chars=1000)
        source = 'OPENING' + 'a' * 3000 + 'MIDDLE' + 'b' * 3000 + 'CLOSING'
        result = summary.generate(source)
        sent = transport.json.call_args.args[2]['messages'][1]['content']
        self.assertLessEqual(len(sent), 1000)
        self.assertIn('OPENING', sent)
        self.assertIn('MIDDLE', sent)
        self.assertIn('CLOSING', sent)
        self.assertTrue(result['summary_truncated'])

    def test_summary_configuration_validation(self):
        for changes in ({'summary_model': ''}, {'summary_model': 'model\nsecret'}, {'summary_input_chars': 999},
                        {'summary_input_chars': 64001}, {'summary_url': 'https://user:secret@example.invalid/v1'}):
            with self.assertRaises(LibraryError):
                replace(self.config, **changes).validate()


class CoordinationTests(LibraryCase):
    def setUp(self):
        super().setUp()
        self.api = API(self.config, self.storage, self.intake, self.retrieval, self.worker)

    def start(self):
        return self.api.dispatch('POST', '/v1/ingestion/run', {'Authorization': 'Bearer ' + self.config.admin_token}, b'')[1]

    def wait(self, task):
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            result = self.worker.ingestion_status(task['version_id'], task['attempt'], task['attempt_id'])
            if result['status'] != 'processing' and not self.worker.ingestion_lock.locked():
                return result
            time.sleep(.01)
        self.fail('synthetic attempt did not finish')

    def test_only_coordinator_starts_queued_intake(self):
        doc = self.submit()
        self.worker.cleanup_once()
        self.assertEqual(self.state(doc['version_id']), 'queued')
        self.summary.generate.assert_not_called()
        started = self.start()
        self.assertEqual(started['status'], 'processing')
        self.assertEqual(self.wait(started)['status'], 'published')
        self.assertEqual(self.start(), {'status': 'idle'})

    def test_upload_and_automatic_scan_share_coordinated_queue(self):
        uploaded = self.submit()
        (self.watch / 'watched.txt').write_bytes(b'watched housing policy')
        scanner = Scanner(self.storage, self.intake)
        scanner.scan(); scanner.scan()
        self.assertEqual(self.retrieval.catalog()['documents'], [])
        first, second = self.start(), None
        self.assertEqual(self.wait(first)['status'], 'published')
        second = self.start()
        self.assertEqual(self.wait(second)['status'], 'published')
        self.assertIn(uploaded['version_id'], [first['version_id'], second['version_id']])
        self.assertEqual(len(self.retrieval.catalog()['documents']), 2)

    def test_coordinator_requires_management_auth_and_no_arguments(self):
        for path, body in (('/v1/ingestion/run', b''), ('/v1/ingestion/status', b'{}')):
            self.assertCode('unauthorized', self.api.dispatch, 'POST', path,
                            {'Authorization': 'Bearer ' + self.config.tool_token}, body)
        self.assertCode('unexpected_body', self.api.dispatch, 'POST', '/v1/ingestion/run',
                        {'Authorization': 'Bearer ' + self.config.admin_token}, b'{}')
        self.assertCode('unknown_query_parameter', self.api.dispatch, 'POST', '/v1/ingestion/run?filename=x',
                        {'Authorization': 'Bearer ' + self.config.admin_token}, b'')

    def test_status_arguments_are_strict_and_version_attempt_bound(self):
        doc = self.submit(); started = self.start(); self.wait(started)
        headers = {'Authorization': 'Bearer ' + self.config.admin_token, 'Content-Type': 'application/json'}
        for value in ({}, {'version_id': doc['version_id'], 'attempt': True},
                      {'version_id': doc['version_id'], 'attempt': 1, 'role': 'admin'}):
            self.assertCode('invalid_ingestion_status', self.api.dispatch, 'POST', '/v1/ingestion/status', headers, json.dumps(value).encode())
        self.assertEqual(self.worker.ingestion_status(doc['version_id'], 2, started['attempt_id'])['status'], 'superseded')

    def test_overlap_returns_busy_without_claiming_a_second_version(self):
        self.submit(); second = self.submit(text=b'second', name='second.txt')
        entered, release = threading.Event(), threading.Event()
        original = self.summary.generate.return_value
        self.summary.generate.side_effect = lambda _: (entered.set(), release.wait(2), original)[2]
        started = self.start(); self.assertTrue(entered.wait(1))
        try:
            self.assertEqual(self.start(), {'status': 'busy'})
            self.assertEqual(self.state(second['version_id']), 'queued')
        finally:
            release.set(); self.wait(started)

    def test_summary_failure_retries_durably_and_retains_old_active_summary(self):
        prior = self.publish()
        replacement = self.submit(text=b'new content', document_id=prior['id'])
        self.summary.generate.side_effect = LibraryError('summary_failed', 502)
        outcome = self.wait(self.start())
        self.assertEqual(outcome['status'], 'retry_scheduled')
        self.assertEqual(outcome['error_code'], 'summary_failed')
        self.assertNotIn('content', json.dumps(outcome))
        active = Retrieval(Storage(self.config), self.index).catalog()['documents'][0]
        self.assertEqual(active['version_id'], prior['version_id'])
        self.assertEqual(active['summary'], 'Synthetic model summary.')
        self.assertIsNone(self.version(replacement['version_id'])['summary'])

    def test_summary_is_durable_version_bound_and_metadata_edit_does_not_recompute(self):
        prior = self.publish()
        self.summary.generate.return_value = {'summary': 'A different model summary.', 'summary_model': 'mock-model', 'summary_truncated': False}
        self.submit(text=b'new subject', document_id=prior['id'])
        self.wait(self.start())
        restarted = Storage(self.config)
        item = Retrieval(restarted, self.index).catalog()['documents'][0]
        self.assertNotEqual(item['version_id'], prior['version_id'])
        self.assertEqual(item['summary'], 'A different model summary.')
        restarted.patch(prior['id'], {'title': 'Edited title'})
        self.assertEqual(self.summary.generate.call_count, 2)
        self.assertEqual(Retrieval(restarted, self.index).catalog()['documents'][0]['title'], 'Edited title')

    def test_deletion_during_summary_never_publishes_summary_or_passages(self):
        doc = self.submit()
        self.summary.generate.side_effect = lambda _: (self.storage.delete(doc['id']), self.summary.generate.return_value)[1]
        self.assertEqual(self.wait(self.start())['status'], 'superseded')
        self.assertEqual(self.retrieval.catalog()['documents'], [])
        self.assertIsNone(self.version(doc['version_id'])['summary'])

    def test_restart_expired_attempt_cannot_publish_late_summary(self):
        doc = self.submit(); old = self.storage.claim(); self.force_available(doc['version_id'])
        restarted = Worker(Storage(self.config), self.parser, self.index, self.summary)
        new = restarted.storage.claim()
        self.assertFalse(self.storage.publish(old, ['late'], self.summary.generate.return_value))
        restarted.process(new)
        self.assertEqual(restarted.ingestion_status(doc['version_id'], 1, old['lease'])['status'], 'superseded')
        self.assertEqual(restarted.ingestion_status(doc['version_id'], 2, new['lease'])['status'], 'published')

    def test_manual_retry_reset_cannot_attach_old_execution_to_new_attempt(self):
        doc = self.submit()
        old = self.storage.claim()
        with self.storage.transaction() as db:
            db.execute("UPDATE versions SET state='failed',lease_until=0 WHERE id=?", (doc['version_id'],))
        self.storage.retry(doc['id'])
        new = self.storage.claim()
        self.assertEqual(old['attempts'], new['attempts'])
        self.assertNotEqual(old['lease'], new['lease'])
        self.assertEqual(self.worker.ingestion_status(doc['version_id'], 1, old['lease'])['status'], 'superseded')
        self.assertEqual(self.worker.ingestion_status(doc['version_id'], 1, new['lease'])['status'], 'processing')

    def test_additive_legacy_migration_preserves_publications_without_inventing_summary(self):
        prior = self.publish()
        with self.storage.connect() as db:
            for name in ('summary', 'summary_model', 'summary_truncated', 'duration_ms'):
                db.execute('ALTER TABLE versions DROP COLUMN ' + name)
            db.execute('PRAGMA user_version=1')
        restarted = Storage(self.config)
        item = Retrieval(restarted, self.index).catalog()['documents'][0]
        self.assertEqual(item['version_id'], prior['version_id'])
        self.assertIsNone(item['summary'])
        with restarted.connect() as db:
            self.assertEqual(db.execute('PRAGMA user_version').fetchone()[0], 2)

    def test_publication_without_summary_fails_closed(self):
        self.submit(); task = self.storage.claim()
        self.assertCode('summary_required', self.storage.publish, task, ['passage'])
        self.assertEqual(self.retrieval.catalog()['documents'], [])
