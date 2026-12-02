import json
from dataclasses import replace
from unittest.mock import patch

from helpers import LibraryCase
from document_library.config import Config


class FullReadTests(LibraryCase):
    def test_lossless_multiline_unicode_all_passages_and_ranges(self):
        text = ('BEGIN café 😀 e\u0301\n\n' + '中間\tpolicy\r\n' * 12 + '\nEND 🏡\n')
        doc = self.publish(text=text.encode())
        result = self.retrieval.read_full(doc['id'], doc['version_id'])
        self.assertEqual(result['text'], text)
        self.assertIs(result['completeness'], True)
        self.assertEqual(result['total_chars'], len(text))
        self.assertEqual(result['total_passages'], (len(text) + 15) // 16)
        self.assertNotIn('next_offset', result)
        self.assertNotIn('next_cursor', result)
        reconstructed = []
        for i, r in enumerate(result['passage_ranges']):
            self.assertEqual(r, {'ordinal': i, 'passage_id': doc['version_id'] + ':' + str(i),
                                 'start_char': i * 16, 'end_char': min(len(text), (i + 1) * 16)})
            partial = self.retrieval.read(doc['id'], doc['version_id'], passage_id=r['passage_id'])
            self.assertEqual(partial['passages'][0]['text'], text[r['start_char']:r['end_char']])
            reconstructed.append(partial['passages'][0]['text'])
        self.assertEqual(''.join(reconstructed), text)

    def test_exact_bound_success_and_large_refusal_no_partial_text(self):
        self.storage.config = replace(self.config, full_read_max_chars=32)
        doc = self.publish(text=b'x' * 32)
        self.assertEqual(self.retrieval.read_full(doc['id'], doc['version_id'])['text'], 'x' * 32)
        large = self.publish(text=b'y' * 33, name='large.txt')
        e = self.assertCode('FULL_DOCUMENT_TOO_LARGE', self.retrieval.read_full, large['id'], large['version_id'])
        self.assertEqual(e.status, 413)
        self.assertEqual(e.details, {'total_chars': 33, 'total_passages': 3, 'limit_chars': 32})
        self.assertNotIn('text', e.details)
        self.assertEqual(len(self.retrieval.read(large['id'], large['version_id'])['passages']), 3)

    def test_version_deleted_and_visibility_revalidation(self):
        old = self.publish()
        new = self.publish(text=b'new policy', document_id=old['id'])
        self.assertCode('stale_version', self.retrieval.read_full, old['id'], old['version_id'])
        original = self.retrieval.visible
        calls = []
        def revoke(db, document_id, version_id):
            calls.append(1)
            if len(calls) == 2:
                self.storage.delete(document_id)
            return original(db, document_id, version_id)
        with patch.object(self.retrieval, 'visible', side_effect=revoke):
            self.assertCode('document_not_published', self.retrieval.read_full, new['id'], new['version_id'])
        self.assertCode('document_not_published', self.retrieval.read_full, new['id'], new['version_id'])

    def test_gapped_or_empty_passages_fail_closed(self):
        doc = self.publish(text=b'z' * 64)
        with self.storage.transaction() as db:
            db.execute('DELETE FROM passages WHERE version_id=? AND ordinal=1', (doc['version_id'],))
        self.assertCode('invalid_full_document', self.retrieval.read_full, doc['id'], doc['version_id'])

    def test_flat_version_required_request_auth_and_unknown_duplicate_rejection(self):
        doc = self.publish()
        body = {'action': 'read_full', 'document_id': doc['id'], 'version_id': doc['version_id']}
        headers = {'Authorization': 'Bearer ' + self.config.tool_token, 'Content-Type': 'application/json'}
        self.assertTrue(self.api.dispatch('POST', '/v1/tools', headers, json.dumps(body).encode())[1]['completeness'])
        self.assertCode('unauthorized', self.api.dispatch, 'POST', '/v1/tools', {}, json.dumps(body).encode())
        for key, value in [('offset', 0), ('limit', 1), ('passage_id', doc['version_id'] + ':0'), ('url', 'http://invalid'), ('query', 'x')]:
            self.assertCode('invalid_tool_action_or_arguments', self.api.dispatch, 'POST', '/v1/tools', headers, json.dumps({**body, key: value}).encode())
        self.assertCode('missing_tool_arguments', self.api.dispatch, 'POST', '/v1/tools', headers, json.dumps({'action': 'read_full', 'document_id': doc['id']}).encode())
        self.assertCode('invalid_json_body', self.api.dispatch, 'POST', '/v1/tools', headers, b'{"action":"catalog","action":"read_full"}')
        self.assertCode('unauthorized', self.api.dispatch, 'DELETE', '/v1/documents/' + doc['id'], headers, b'')

    def test_full_read_configuration_hard_ceiling(self):
        for limit in (0, 400001, True, 1.5):
            self.assertCode('invalid_full_read_limit', replace(self.config, full_read_max_chars=limit).validate)
        for limit in (1, 200000, 400000):
            replace(self.config, full_read_max_chars=limit).validate()

    def test_safe_ceiling_handles_worst_json_expansion_without_truncation(self):
        self.storage.config = replace(self.config, full_read_max_chars=400000,
                                      max_text_bytes=2097152, max_passages=2000, passage_chars=4000)
        self.worker.config = self.storage.config
        self.parser.text = '\x01' * 400000
        doc = self.publish()
        full = self.retrieval.read_full(doc['id'], doc['version_id'])
        self.assertEqual(full['text'], self.parser.text)
        self.assertEqual(full['total_passages'], 100)
        self.assertEqual(full['total_chars'], 400000)
        size = len(json.dumps(full, ensure_ascii=False).encode())
        self.assertGreater(size, 1048576)
        self.assertLess(size, 4194304)
