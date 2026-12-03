"""Offline resolver, ingest provenance, paging and metadata-only safety tests."""
import concurrent.futures
import contextlib
import copy
import importlib.util
import io
import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'services/openbesluitvorming-ingest'))
import preview_links as portal
spec = importlib.util.spec_from_file_location('preview_enrich', ROOT / 'scripts/openbesluitvorming-preview-enrich.py')
bulk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bulk)

DOC = '576fd279-fc64-456e-a319-db10aba1b4cf'
REPORT = '79d4e0e6-695d-4214-acba-c04b0705dc33'
OTHER = '816dfb44-e9f8-4561-a58e-c960b59f68c7'
CATEGORY = '0c0b395d-1580-406a-a66f-dd61947f4854'
ENTITY = portal.DOCUMENT_PREFIX + DOC
CONTEXT = {'document_id': DOC, 'kind': 'report', 'context_id': REPORT, 'source': 'limburg_portal'}
VIEWER = portal.BASE + f'/Reports/Document/{REPORT}?documentId={DOC}'
DOWNLOAD = portal.BASE + f'/Document/View/{DOC}'


def result(doc=DOC, relations=None):
    return {'ObjectType': 7, 'ObjectId': doc, 'Title': 'Ontwerp Omgevingsverordening Limburg 2026',
            'Relations': relations if relations is not None else [
                {'ObjectType': 5, 'ObjectId': REPORT}, {'ObjectType': 8, 'ObjectId': CATEGORY}]}


def response(rows, page=1, total=None, size=100):
    total = len(rows) if total is None else total
    return {'Results': rows, 'Pager': {'CurrentPage': page, 'TotalNumberOfItems': total,
            'TotalNumberOfPages': (total + size - 1) // size, 'NumberOfItemsPerPage': size}}


class RelationTests(unittest.TestCase):
    def test_exact_reported_case_and_category_not_report(self):
        self.assertEqual(portal.exact_context([result()], DOC), CONTEXT)
        self.assertEqual(portal.preview_url(CONTEXT), VIEWER)
        self.assertIsNone(portal.relation_context(result(relations=[{'ObjectType': 8, 'ObjectId': REPORT}])))

    def test_agenda_item_and_agenda_relation_merge(self):
        context = portal.relation_context(result(relations=[{'ObjectType': 2, 'ObjectId': OTHER, 'AgendaId': REPORT},
                                                            {'ObjectType': 1, 'ObjectId': REPORT}]))
        self.assertEqual(context['kind'], 'agenda')
        self.assertEqual(context['agenda_item_id'], OTHER)
        self.assertEqual(portal.preview_url(context), portal.BASE + f'/Agenda/Document/{REPORT}?documentId={DOC}&agendaItemId={OTHER}')
        self.assertEqual(portal.relation_context(result(relations=[{'ObjectType': 1, 'ObjectId': REPORT}]))['context_id'], REPORT)

    def test_duplicate_identity_fails_closed_but_multiple_proven_contexts_are_selectable(self):
        self.assertIsNone(portal.exact_context([result(), result()], DOC))
        for relations in ([{'ObjectType': 5, 'ObjectId': REPORT}, {'ObjectType': 5, 'ObjectId': OTHER}],
                          [{'ObjectType': 5, 'ObjectId': REPORT}, {'ObjectType': 1, 'ObjectId': OTHER}]):
            self.assertEqual(portal.relation_context(result(relations=relations)), CONTEXT)
            self.assertEqual(portal.relation_context(result(relations=list(reversed(relations)))), CONTEXT)
        context = portal.relation_context(result(relations=[
            {'ObjectType': 2, 'ObjectId': OTHER, 'AgendaId': REPORT},
            {'ObjectType': 2, 'ObjectId': CATEGORY, 'AgendaId': REPORT}]))
        self.assertEqual(context['context_id'], REPORT)
        self.assertEqual(context['agenda_item_id'], CATEGORY)

    def test_unrelated_document_same_title_is_not_identity(self):
        self.assertIsNone(portal.exact_context([result(OTHER)], DOC))

    def test_bad_zero_uuid_and_unexpected_relations(self):
        for value in (None, '', 'evil', '0' * 36, '00000000-0000-0000-0000-000000000000', 'z' * 36):
            self.assertIsNone(portal.valid_uuid(value))
            self.assertIsNone(portal.relation_context(result(doc=value)))
            self.assertIsNone(portal.preview_url({**CONTEXT, 'context_id': value}))
        for value in ({'ObjectType': 5, 'ObjectId': REPORT}, None, 'html'):
            row = result()
            row['Relations'] = value
            self.assertIsNone(portal.relation_context(row))
        self.assertIsNone(portal.relation_context(result(relations=[{'ObjectType': 2, 'ObjectId': OTHER, 'AgendaId': 'bad'}])))

    def test_valid_links_and_download_provenance(self):
        self.assertEqual(portal.public_links(ENTITY, None, DOWNLOAD, VIEWER)['public_url'], VIEWER)
        self.assertEqual(portal.public_links(ENTITY, None, DOWNLOAD)['original_download_url'], DOWNLOAD)
        for field in ('public_url', 'original_url'):
            self.assertIsNone(portal.public_links(ENTITY, None, DOWNLOAD)[field])
        for kind, path in (('meeting', 'Agenda'), ('motion', 'Reports')):
            links = portal.public_links(ENTITY, f'{kind}:ibabs:provincie:provincie_limburg:{REPORT}', DOWNLOAD)
            self.assertIn('/' + path + '/Document/', links['public_url'])

    def test_bad_host_and_viewer_ids_never_preserved(self):
        for viewer in (VIEWER.replace(portal.BASE, 'https://evil.example'), VIEWER.replace(REPORT, '0' * 36),
                       VIEWER.replace(DOC, OTHER), VIEWER + '&documentId=' + OTHER,
                       VIEWER.replace('https://', 'http://'), VIEWER + '#fragment',
                       VIEWER.replace('limburg.', 'user@limburg.'), VIEWER + '&agendaItemId=bad'):
            self.assertIsNone(portal.public_links(ENTITY, None, DOWNLOAD, viewer)['public_url'])

    def test_other_sources_rejected(self):
        self.assertIsNone(portal.document_uuid(ENTITY.replace('provincie_limburg', 'other')))


class ResolverTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'cache.sqlite'

    def tearDown(self):
        self.tmp.cleanup()

    def test_normalized_title_numeric_order_exact_uuid_and_durable_cache(self):
        request = Mock(return_value=response([result()]))
        resolver = portal.PortalResolver(self.path, request)
        self.assertEqual(resolver.resolve(ENTITY, 'Ontwerp_Omgevingsverordening_Limburg_2026.pdf'), (CONTEXT, 'resolved'))
        self.assertEqual(request.call_args.args[0]['OrderBy'], 0)
        self.assertEqual(request.call_args.args[0]['Query'], 'Ontwerp Omgevingsverordening Limburg 2026')
        fail = Mock(side_effect=AssertionError('no network for cached UUID'))
        self.assertEqual(portal.PortalResolver(self.path, fail).resolve(ENTITY, 'changed title'), (CONTEXT, 'resolved'))
        fail.assert_not_called()

    def test_success_cache_thread_safe(self):
        request = Mock(return_value=response([result()]))
        resolver = portal.PortalResolver(self.path, request)
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            contexts = list(pool.map(lambda _: resolver.resolve(ENTITY, 'title'), range(8)))
        self.assertEqual(contexts, [(CONTEXT, 'resolved')] * 8)
        request.assert_called_once()

    def test_failures_and_unresolved_not_cached_forever(self):
        request = Mock(side_effect=[OSError('private'), response([result(OTHER)]), response([result()])])
        resolver = portal.PortalResolver(self.path, request)
        self.assertEqual(resolver.resolve(ENTITY, 'title'), (None, 'lookup_failed'))
        self.assertEqual(resolver.resolve(ENTITY, 'title'), (None, 'lookup_failed'))
        resolver.not_before = 0
        self.assertEqual(resolver.resolve(ENTITY, 'title'), (None, 'unresolved'))
        self.assertEqual(resolver.resolve(ENTITY, 'title'), (CONTEXT, 'resolved'))

    def test_expired_success_requires_new_verification(self):
        resolver = portal.PortalResolver(self.path, Mock(return_value=response([result()])), ttl=0)
        resolver.resolve(ENTITY, 'title')
        resolver.request = Mock(return_value=response([result(OTHER)]))
        self.assertEqual(resolver.resolve(ENTITY, 'title'), (None, 'unresolved'))

    def test_corrupt_success_entry_and_wrong_uuid_reverified(self):
        request = Mock(return_value=response([result()]))
        resolver = portal.PortalResolver(self.path, request)
        for value in ('invalid JSON', json.dumps({**CONTEXT, 'document_id': OTHER})):
            with contextlib.closing(sqlite3.connect(self.path)) as db, db:
                db.execute('INSERT OR REPLACE INTO previews VALUES(?,?,?)', (DOC, value, portal.time.time()))
            self.assertEqual(resolver.resolve(ENTITY, 'title'), (CONTEXT, 'resolved'))
        self.assertEqual(request.call_count, 2)

    def test_resolver_bounds_cannot_be_unbounded(self):
        for bounds in ({'max_pages': 4}, {'max_pages': 0}, {'ttl': -1}, {'ttl': 31 * 86400}):
            with self.assertRaises(portal.PortalError):
                portal.PortalResolver(self.path, **bounds)

    def test_bad_json_schema_fails_safely(self):
        for malformed in (None, [], '<html>', {'Results': [], 'Pager': {}}, {'Results': 'wrong', 'Pager': {}}):
            resolver = portal.PortalResolver(self.path, Mock(return_value=malformed))
            self.assertEqual(resolver.resolve(ENTITY, 'title'), (None, 'lookup_failed'))

    def test_paging_honors_actual_size_and_rejects_truncated_candidates(self):
        request = Mock(side_effect=[response([result(OTHER)], total=2, size=1), response([result()], page=2, total=2, size=1)])
        self.assertEqual(portal.PortalResolver(self.path, request).resolve(ENTITY, 'title'), (CONTEXT, 'resolved'))
        self.assertEqual([call.args[0]['Page'] for call in request.call_args_list], [1, 2])
        resolver = portal.PortalResolver(self.path, Mock(return_value=response([result()], total=2, size=1)), ttl=0, max_pages=1)
        self.assertEqual(resolver.resolve(ENTITY, 'title'), (None, 'unresolved'))

    def test_duplicate_across_pages_rejected(self):
        request = Mock(side_effect=[response([result()], total=2, size=1), response([result()], page=2, total=2, size=1)])
        self.assertEqual(portal.PortalResolver(self.path, request).resolve(ENTITY, 'title'), (None, 'unresolved'))

    def test_requests_bound_bytes_timeout_and_forbid_redirects_html(self):
        class Response(io.BytesIO):
            def __init__(self, body, url=portal.SEARCH, content_type='application/json'):
                super().__init__(body)
                self.url = url
                self.headers = Mock()
                self.headers.get_content_type.return_value = content_type
            def geturl(self):
                return self.url
        opener = Mock()
        opener.open.return_value = Response(json.dumps(response([])).encode())
        with patch.object(portal.urllib.request, 'build_opener', return_value=opener):
            portal.search_page(portal.request_json, 'title')
        self.assertEqual(opener.open.call_args.kwargs['timeout'], 10)
        self.assertEqual(opener.open.call_args.args[0].full_url, portal.SEARCH)
        for reply in (Response(b'<html>', content_type='text/html'), Response(b'{}', url='https://evil.example/'),
                      Response(b'bad json'), Response(b'x' * 5)):
            opener.open.return_value = reply
            with patch.object(portal.urllib.request, 'build_opener', return_value=opener), patch.object(portal, 'MAX_BYTES', 4), self.assertRaises(portal.PortalError):
                portal.request_json({})
        with self.assertRaises(portal.PortalError):
            portal.NoRedirect().redirect_request(None, None, 302, 'found', {}, 'https://evil.example/')

    def test_numeric_order_required_and_malformed_pager_rejected(self):
        for order in ('relevance', '2', True):
            with self.assertRaises(portal.PortalError):
                portal.search_page(Mock(), '*', order=order)
        for delta in ({'CurrentPage': 2}, {'NumberOfItemsPerPage': 500}, {'TotalNumberOfItems': '1'}, {'TotalNumberOfPages': 5}):
            value = response([result()])
            value['Pager'].update(delta)
            with self.assertRaises(portal.PortalError):
                portal.search_page(Mock(return_value=value), '*')


class IndexAndBulkTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.path = Path(self.tmp.name) / 'index.sqlite'
        self.request = Mock(return_value=response([result()]))
        portal.build_index(self.path, self.request)
        self.index = portal.PortalIndex(self.path)
        self.payload = {'source_id': ENTITY, 'source_key': 'provincie_limburg', 'entity_type': 'Document',
                        'public_url': DOWNLOAD, 'original_url': DOWNLOAD, 'original_download_url': DOWNLOAD,
                        'meeting_id': 'organization:nl:provincie:provincie_limburg'}

    def tearDown(self):
        self.index.close()
        self.tmp.cleanup()

    def test_index_scope_and_numeric_order(self):
        self.assertEqual(self.index.get(ENTITY), CONTEXT)
        self.assertIsNone(self.index.get(OTHER))
        self.assertEqual(self.request.call_args.args[0]['Query'], '*')
        self.assertEqual(self.request.call_args.args[0]['OrderBy'], 2)
        self.assertEqual(self.request.call_args.args[0]['NumberOfItemsPerPage'], 100)

    def test_index_duplicate_across_pages_rejected(self):
        self.index.close()
        request = Mock(side_effect=[response([result()], total=2, size=1), response([result()], page=2, total=2, size=1)])
        with patch.object(portal.time, 'sleep'):
            portal.build_index(self.path, request)
        self.index = portal.PortalIndex(self.path)
        self.assertIsNone(self.index.get(ENTITY))

    def test_incomplete_index_and_changed_pager_rejected(self):
        path = Path(self.tmp.name) / 'incomplete.sqlite'
        request = Mock(side_effect=[response([result()], total=2, size=1), response([result()], page=2, total=3, size=1)])
        with patch.object(portal.time, 'sleep'), self.assertRaises(portal.PortalError):
            portal.build_index(path, request)
        with self.assertRaises(portal.PortalError):
            portal.PortalIndex(path)

    def test_bulk_transport_retry_is_bounded_and_schema_errors_not_retried(self):
        path = Path(self.tmp.name) / 'retry.sqlite'
        request = Mock(side_effect=[portal.PortalError('portal_lookup_failed'), response([result()])])
        with patch.object(portal.time, 'sleep'):
            findings = portal.build_index(path, request)
        self.assertEqual(findings['portal_rows'], 1)
        self.assertEqual(request.call_count, 2)
        request = Mock(side_effect=portal.PortalError('portal_lookup_failed'))
        with patch.object(portal.time, 'sleep'), self.assertRaises(portal.PortalError):
            portal.build_index(path, request)
        self.assertEqual(request.call_count, 2)
        request = Mock(return_value={'Results': [], 'Pager': {}})
        with self.assertRaises(portal.PortalError):
            portal.build_index(path, request)
        request.assert_called_once()

    def test_apply_backup_failure_prevents_remote_write_and_integer_ids_retained(self):
        client = Mock()
        client.scroll.return_value = {'points': [{'id': 7, 'payload': self.payload}], 'next_page_offset': None}
        path = Path(self.tmp.name) / 'backup.sqlite'
        with contextlib.closing(bulk.open_backup(path, 'limburg_test', self.path)) as backup:
            # Trigger a local durable-backup constraint failure BEFORE any batch.
            backup.execute('INSERT INTO changes VALUES(?,?,?,?,0)', ('7', '{}', '[]', '{}'))
            backup.commit()
            with self.assertRaises(sqlite3.IntegrityError):
                bulk.enrich(client, self.index, 'limburg_test', True, backup)
            client.set_batch.assert_not_called()
            backup.execute('DELETE FROM changes')
            backup.commit()
            bulk.enrich(client, self.index, 'limburg_test', True, backup)
            self.assertEqual(json.loads(backup.execute('SELECT point_id FROM changes').fetchone()[0]), 7)

    def test_dry_run_no_writes_and_only_exact_join(self):
        client = Mock()
        client.scroll.return_value = {'points': [{'id': OTHER, 'payload': self.payload}], 'next_page_offset': None}
        findings = bulk.enrich(client, self.index, 'limburg_test')
        self.assertEqual((findings['scanned'], findings['exact_join'], findings['applied']), (1, 1, 0))
        client.set_batch.assert_not_called()
        client.scroll.assert_called_once_with(None, 100)

    def test_backup_durable_before_batch_old_values_and_absent_fields(self):
        path = Path(self.tmp.name) / 'backup.sqlite'
        with contextlib.closing(bulk.open_backup(path, 'limburg_test', self.path)) as backup:
            client = Mock()
            client.scroll.return_value = {'points': [{'id': OTHER, 'payload': self.payload}], 'next_page_offset': None}
            def set_batch(patches):
                with contextlib.closing(sqlite3.connect(path)) as reader:
                    row = reader.execute('SELECT * FROM changes').fetchone()
                    self.assertEqual(json.loads(row[1]), {'public_url': DOWNLOAD, 'original_url': DOWNLOAD,
                                                         'original_download_url': DOWNLOAD})
                    self.assertEqual(set(json.loads(row[2])), {'preview_status', 'preview_context', 'report_id'})
                    self.assertEqual(row[4], 0)
                self.assertEqual(patches[0][1]['preview_context'], CONTEXT)
                self.assertEqual(set(patches[0][1]), set(bulk.PATCH_FIELDS))
            client.set_batch.side_effect = set_batch
            findings = bulk.enrich(client, self.index, 'limburg_test', True, backup)
            self.assertEqual(findings['applied'], 1)
            self.assertEqual(backup.execute('SELECT applied FROM changes').fetchone()[0], 1)
        with self.assertRaises(FileExistsError):
            bulk.open_backup(path, 'limburg_test', self.path)

    def test_interrupted_batch_keeps_original_backup_and_stops(self):
        path = Path(self.tmp.name) / 'backup.sqlite'
        with contextlib.closing(bulk.open_backup(path, 'limburg_test', self.path)) as backup:
            client = Mock()
            client.scroll.return_value = {'points': [{'id': OTHER, 'payload': self.payload}], 'next_page_offset': None}
            client.set_batch.side_effect = portal.PortalError('failed')
            with self.assertRaises(portal.PortalError):
                bulk.enrich(client, self.index, 'limburg_test', True, backup)
            self.assertEqual(backup.execute('SELECT applied FROM changes').fetchone()[0], 0)

    def test_existing_viewer_and_meeting_context_preserved_rerun_idempotent(self):
        for payload in ({**self.payload, 'public_url': VIEWER},
                        {**self.payload, 'referenced_by': f'meeting:ibabs:provincie:provincie_limburg:{REPORT}'}):
            self.assertEqual(bulk.patch_for(payload, self.index), (None, 'existing_context'))
        change, _ = bulk.patch_for(self.payload, self.index)
        self.assertIsNone(bulk.patch_for({**self.payload, **change}, self.index)[0])
        self.assertEqual(bulk.patch_for({**self.payload, 'source_key': 'other'}, self.index), (None, 'out_of_scope'))
        self.assertEqual(bulk.patch_for({**self.payload, 'source_id': portal.DOCUMENT_PREFIX + OTHER}, self.index), (None, 'unresolved'))

    def test_legacy_download_provenance_is_saved_and_explicit_null_is_not_overwritten(self):
        legacy = {k: v for k, v in self.payload.items() if k != 'original_download_url'}
        legacy['source_payload'] = {'original_url': DOWNLOAD}
        change, _ = bulk.patch_for(legacy, self.index)
        self.assertEqual(change['original_download_url'], DOWNLOAD)
        change, _ = bulk.patch_for({**legacy, 'original_download_url': None}, self.index)
        self.assertIsNone(change['original_download_url'])

    def test_apply_requires_backup_and_collection(self):
        for collection, apply, backup in (('', False, None), ('test', True, None)):
            with self.assertRaises(portal.PortalError):
                bulk.enrich(Mock(), self.index, collection, apply, backup)
        with self.assertRaises(portal.PortalError):
            bulk.private_path(ROOT / 'unsafe.sqlite')

    def test_scroll_selection_never_full_payload_vectors_and_batch_shape(self):
        client = bulk.Qdrant('limburg_test')
        client.call = Mock(return_value={})
        client.scroll(None, 100)
        data = client.call.call_args.args[1]
        self.assertEqual(data['with_payload'], bulk.READ_FIELDS)
        self.assertFalse(data['with_vector'])
        self.assertNotIn('source_payload', data['with_payload'])
        client.call.return_value = [{'status': 'completed'}]
        change, _ = bulk.patch_for(self.payload, self.index)
        client.set_batch([(OTHER, change)])
        self.assertEqual(client.call.call_args.args, ('/batch?wait=true', {'operations': [
            {'set_payload': {'points': [OTHER], 'payload': change}}]}))

    def test_repeated_scroll_and_unexpected_vector_abort(self):
        for pages in ([{'points': [], 'next_page_offset': OTHER}],
                      [{'points': [{'id': OTHER, 'payload': self.payload, 'vector': []}], 'next_page_offset': None}],
                      [{'points': [{'id': OTHER, 'payload': self.payload}], 'next_page_offset': OTHER}] * 2):
            client = Mock()
            client.scroll.side_effect = pages
            with self.assertRaises(portal.PortalError):
                bulk.enrich(client, self.index, 'test')


class IngestIntegrationTests(unittest.TestCase):
    def test_enrichment_before_embedding_and_provenance_unchanged(self):
        from test_openbesluitvorming_ingest import obv, FakeHttp, Encoder, RECORDS, DETAIL
        with tempfile.TemporaryDirectory() as directory:
            http, resolver = FakeHttp(), Mock()
            record = copy.deepcopy(RECORDS[3])
            record['entity_id'] = ENTITY
            record['payload']['original_url'] = DOWNLOAD
            record['payload']['is_referenced_by'] = 'organization:nl:provincie:provincie_limburg'
            resolver.resolve.return_value = (CONTEXT, 'resolved')
            worker = obv.Worker(directory, http, Encoder(), resolver)
            original_embed = worker.embed
            def embed(*args):
                resolver.resolve.assert_called_once()
                return original_embed(*args)
            worker.embed = embed
            try:
                worker.process({'collection': 'limburg_test', 'id': 'test', 'model': 'test'}, {'record': json.dumps(record)})
                payload = http.payload['payload']
                self.assertEqual(payload['public_url'], VIEWER)
                self.assertEqual(payload['report_id'], REPORT)
                self.assertEqual(payload['preview_context'], CONTEXT)
                self.assertEqual(payload['source_record'], record)
                self.assertEqual(payload['source_payload'], record['payload'])
                self.assertEqual(payload['referenced_by'], record['payload']['is_referenced_by'])
                self.assertEqual(payload['original_download_url'], DOWNLOAD)
                self.assertEqual(payload['meeting_id'], DETAIL['meetingId'])
            finally:
                worker.db.close()

    def test_portal_outage_and_wrong_identity_do_not_block_indexing(self):
        from test_openbesluitvorming_ingest import obv, FakeHttp, Encoder, RECORDS
        for answer in (OSError('private transport error'), (None, 'unresolved'),
                       ({**CONTEXT, 'document_id': OTHER}, 'resolved')):
            with tempfile.TemporaryDirectory() as directory:
                resolver, http = Mock(), FakeHttp()
                if isinstance(answer, Exception):
                    resolver.resolve.side_effect = answer
                else:
                    resolver.resolve.return_value = answer
                record = copy.deepcopy(RECORDS[3])
                record['entity_id'] = ENTITY
                worker = obv.Worker(directory, http, Encoder(), resolver)
                try:
                    self.assertEqual(worker.process({'collection': 'limburg_test', 'id': 'test', 'model': 'test'}, {'record': json.dumps(record)}), 'indexed')
                    self.assertIsNone(http.payload['payload']['public_url'])
                    self.assertIsNone(http.payload['payload']['original_url'])
                    self.assertIn(http.payload['payload']['preview_status'], ('unresolved', 'lookup_failed'))
                finally:
                    worker.db.close()

    def test_existing_context_does_not_lookup_and_fake_http_is_offline(self):
        from test_openbesluitvorming_ingest import obv, FakeHttp, Encoder, RECORDS
        with tempfile.TemporaryDirectory() as directory:
            resolver, http = Mock(), FakeHttp()
            worker = obv.Worker(directory, http, Encoder(), resolver)
            try:
                worker.process({'collection': 'limburg_test', 'id': 'test', 'model': 'test'}, {'record': json.dumps(RECORDS[0])})
                resolver.resolve.assert_not_called()
            finally:
                worker.db.close()
            with patch.object(portal, 'request_json', side_effect=AssertionError('live network forbidden')):
                worker = obv.Worker(directory, FakeHttp(), Encoder())
                try:
                    worker.process({'collection': 'limburg_test', 'id': 'test', 'model': 'test'}, {'record': json.dumps(RECORDS[3])})
                    self.assertIsNone(worker.preview_resolver)
                finally:
                    worker.db.close()


if __name__ == '__main__':
    unittest.main()
