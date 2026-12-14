import io
import os
import zipfile
from dataclasses import replace

from helpers import LibraryCase, LibraryError, Storage, Intake, Worker
from document_library.config import Config
from document_library.extraction import Extraction, chunk
from document_library.intake import filename, validate_content


class ValidationTests(LibraryCase):
    def test_filename_traversal_urls_devices_and_unsupported_formats(self):
        for name in ('../a.txt', '/a.txt', 'C:\\a.txt', 'a/b.txt', 'https://example/a.txt',
                     'a\x00.txt', 'a\r\n.txt', 'NUL.txt', 'COM1.txt', 'policy.txt.', ' file.txt',
                     'file.txt ', '', 'a' * 201 + '.txt'):
            with self.subTest(name=name):
                self.assertCode('invalid_filename', filename, name)
        for name in ('a.doc', 'a.xlsm', 'a.html', 'a.zip', 'a.exe'):
            self.assertCode('unsupported_format', filename, name)

    def test_size_empty_and_magic_limits(self):
        self.assertCode('empty_document', self.submit, text=b'')
        self.assertCode('document_too_large', self.submit, text=b'x' * 513)
        self.assertCode('format_mismatch', self.submit, text=b'not a pdf', name='policy.pdf')
        self.assertCode('invalid_utf8', self.submit, text=b'\xff')
        self.assertCode('invalid_text', self.submit, text=b'abc\x00')
        self.assertCode('invalid_archive', self.submit, text=b'bad zip', name='policy.docx')

    def archive(self, entries, compression=zipfile.ZIP_STORED):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, 'w', compression=compression) as archive:
            for key, value in entries.items():
                archive.writestr(key, value)
        return stream.getvalue()

    def test_valid_office_format_and_mismatch(self):
        config = replace(self.config, max_bytes=2 * 1024 * 1024)
        data = self.archive({'word/document.xml': '<document>text</document>'})
        self.assertIn('wordprocessingml', validate_content('policy.docx', data, config))
        self.assertCode('format_mismatch', validate_content, 'policy.xlsx', data, config)
        data = self.archive({'content.xml': '<text/>', 'mimetype': 'application/vnd.oasis.opendocument.text'})
        self.assertEqual(validate_content('policy.odt', data, config), 'application/vnd.oasis.opendocument.text')

    def test_zip_traversal_macro_and_bomb(self):
        config = replace(self.config, max_bytes=2 * 1024 * 1024)
        for entry in ('../escape', '/escape', 'C:escape', 'word/vbaProject.bin'):
            data = self.archive({'word/document.xml': '<doc/>', entry: 'unsafe'})
            self.assertCode('unsafe_archive', validate_content, 'policy.docx', data, config)
        data = self.archive({'word/document.xml': 'x' * 1000000}, zipfile.ZIP_DEFLATED)
        self.assertCode('unsafe_archive', validate_content, 'policy.docx', data, config)

    def test_storage_capacity_and_metadata_capacity_fail_closed(self):
        config = replace(self.config, max_storage_bytes=5)
        storage = Storage(config)
        self.assertCode('storage_capacity_exceeded', Intake(storage).submit, 'a.txt', b'123456')
        config = replace(self.config, max_documents=1)
        storage = Storage(config)
        intake = Intake(storage)
        intake.submit('a.txt', b'123')
        self.assertCode('document_capacity_exceeded', intake.submit, 'b.txt', b'123')
        config = replace(self.config, max_versions=1)
        self.assertCode('storage_capacity_exceeded', Intake(Storage(config)).submit, 'b.txt', b'123')

    def test_extraction_output_encoding_empty_and_chunk_limits(self):
        class Transport:
            def request(self, *args, **kwargs):
                return self.raw
        transport = Transport()
        extraction = Extraction(self.config, transport)
        for raw, code in ((b'\xff', 'invalid_extracted_encoding'), (b'  ', 'empty_or_invalid_extraction'),
                          (b'a\x00', 'empty_or_invalid_extraction')):
            transport.raw = raw
            self.assertCode(code, extraction.extract, b'pdf', 'application/pdf')
        self.assertCode('extracted_text_too_large', chunk, 'x' * 1025, self.config)
        self.assertCode('too_many_passages', chunk, 'x' * 33, replace(self.config, max_passages=2))
        self.assertCode('empty_or_invalid_extraction', chunk, '', self.config)

    def test_parser_output_limit_and_timeout_fail_without_publish(self):
        for error in (LibraryError('upstream_output_too_large', 502), LibraryError('upstream_timeout', 504)):
            doc = self.submit()
            self.parser.error = error
            self.worker.run_once()
            self.assertEqual(self.retrieval.catalog()['documents'], [])
            self.assertEqual(self.version(doc['version_id'])['error'], error.code)

    def test_processing_deadline_fails_before_index(self):
        config = replace(self.config, processing_timeout=0.000000001)
        doc = self.submit()
        Worker(Storage(config), self.parser, self.index).run_once()
        self.assertEqual(self.version(doc['version_id'])['error'], 'processing_timeout')
        self.assertEqual(self.index.points, [])

    def test_credential_config_and_hard_limits_fail_closed(self):
        for config in (replace(self.config, admin_token=''), replace(self.config, tool_token=''),
                       replace(self.config, tool_token=self.config.admin_token),
                       replace(self.config, admin_token='a' * 40 + '\n'),
                       replace(self.config, litellm_token=''), replace(self.config, max_bytes=0),
                       replace(self.config, max_bytes=51 * 1024 * 1024),
                       replace(self.config, collection='existing_obv_collection'),
                       replace(self.config, tika_url='file:///private'),
                       replace(self.config, tika_url='http://user:secret@tika/tika'),
                       replace(self.config, tika_url='http://tika:999999/tika'),
                       replace(self.config, http_timeout=float('nan')),
                       replace(self.config, stable_seconds=float('inf'))):
            with self.assertRaises(LibraryError):
                config.validate()

    def test_environment_fractional_timeouts(self):
        from unittest.mock import patch
        values = {'DOCUMENT_LIBRARY_ADMIN_TOKEN': self.config.admin_token,
                  'DOCUMENT_LIBRARY_TOOL_TOKEN': self.config.tool_token,
                  'DOCUMENT_LIBRARY_LITELLM_TOKEN': self.config.litellm_token,
                  'DOCUMENT_LIBRARY_HTTP_TIMEOUT': '0.5', 'DOCUMENT_LIBRARY_STABLE_SECONDS': '0.25'}
        with patch.dict(os.environ, values, clear=True):
            config = Config.from_env()
        self.assertEqual(config.http_timeout, 0.5)
        self.assertEqual(config.stable_seconds, 0.25)

    def test_metadata_validation_and_published_updates(self):
        doc = self.publish()
        for metadata in ({}, {'unknown': 'x'}, {'title': ''}, {'title': 1},
                         {'description': 'x' * 2001}, {'title': 'x\x00'}):
            self.assertCode('invalid_metadata', self.storage.patch, doc['id'], metadata)
        self.storage.patch(doc['id'], {'title': 'Coalition', 'description': 'Shared policy'})
        self.assertEqual(self.retrieval.catalog(query='shared')['documents'][0]['title'], 'Coalition')
        self.assertEqual(self.retrieval.catalog()['documents'][0]['version_id'], doc['version_id'])

    def test_pagination_and_limit_errors(self):
        for _ in range(3):
            self.publish()
        first = self.retrieval.catalog(limit=2)
        second = self.retrieval.catalog(limit=2, cursor=first['next_cursor'])
        self.assertEqual(len(first['documents']), 2)
        self.assertEqual(len(second['documents']), 1)
        self.assertIsNone(second['next_cursor'])
        for value in (0, 101, True, '1.0', '1000000000', -1):
            self.assertCode('invalid_limit_or_offset', self.retrieval.catalog, limit=value)
        self.assertCode('invalid_query', self.retrieval.search, '')
        self.assertCode('invalid_query', self.retrieval.search, 'x' * 1001)
        doc = first['documents'][0]
        self.assertCode('passage_not_found', self.retrieval.read, doc['id'], doc['version_id'], offset=100)
        self.assertCode('invalid_passage_identifier', self.retrieval.read, doc['id'], doc['version_id'], passage_id='wrong:0')

    def test_query_wildcards_are_literal(self):
        self.publish(name='normal.txt')
        self.assertEqual(self.retrieval.catalog(query='%')['documents'], [])
        self.assertEqual(self.retrieval.catalog(query='_')['documents'], [])
