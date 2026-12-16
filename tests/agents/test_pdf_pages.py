"""Synthetic pagewise completeness and protected-resume contracts."""
import contextlib
import io
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'services/openbesluitvorming-ingest'))
import pdf_pages as pdf
from pypdf import PdfWriter, PdfReader
from pypdf.generic import DecodedStreamObject, NameObject, NumberObject, DictionaryObject, ArrayObject, TextStringObject


def document(count=4, blank=(), encrypted=False, marker='fixture'):
    writer = PdfWriter()
    for index in range(count):
        page = writer.add_blank_page(width=100, height=100)
        page[NameObject('/SyntheticPage')] = NumberObject(index)
        if index not in blank:
            content = DecodedStreamObject()
            content.set_data(('BT (' + marker + ') Tj ET').encode())
            page[NameObject('/Contents')] = content
    if encrypted:
        writer.encrypt('fixture-only-password')
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


class PagewiseTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.state = Path(self.temp.name)
        self.env = patch.dict(os.environ, {'OBV_PDF_PAGEWISE': '1',
            'OBV_PDF_POLICY_ID': 'synthetic-policy-v1',
            'OBV_PDF_DECODER_READY_POLICY': 'synthetic-decoder-v1'}, clear=True)
        self.env.start()
        self.addCleanup(self.env.stop)
        self.policy = pdf.policy_from_env()
        self.calls = []

    def extractor(self, data, policy, tika, max_chars, deadline):
        index = int(PdfReader(io.BytesIO(data)).pages[0]['/SyntheticPage'])
        self.calls.append(index)
        return 'page-' + str(index)

    def run_pipeline(self, data, policy=None, chars=10000, extractor=None):
        progress = {}
        pipeline = pdf.Pipeline(self.state, policy or self.policy,
                                'http://fixture.invalid/tika', chars, extractor or self.extractor)
        result = pipeline.extract(data, 'fixture-run', 'fixture-document', 'fixture-attachment',
            {'calls': 0, 'bytes': len(data), 'pages': 0}, time.monotonic() + 30, progress)
        return result, progress

    def test_complete_pages_assemble_in_order_and_cache_is_reused(self):
        data = document()
        (text, evidence), progress = self.run_pipeline(data)
        self.assertEqual(text, '\n\n'.join('page-' + str(i) for i in range(4)))
        self.assertEqual(evidence['page_count'], 4)
        self.assertEqual(progress['pdf_pages_completed'], 4)
        (again, _), reused = self.run_pipeline(data)
        self.assertEqual(text, again)
        self.assertEqual(self.calls, [0, 1, 2, 3])
        self.assertEqual(reused['pdf_pages_reused'], 4)

    def test_page_budget_resumes_without_returning_partial_document(self):
        policy = {**self.policy, 'pages_per_delivery': 2}
        data = document(5)
        for _ in range(2):
            with self.assertRaises(pdf.Incomplete):
                self.run_pipeline(data, policy)
        (text, evidence), progress = self.run_pipeline(data, policy)
        self.assertEqual(self.calls, [0, 1, 2, 3, 4])
        self.assertEqual(evidence['page_count'], 5)
        self.assertEqual(text.split('\n\n'), ['page-' + str(i) for i in range(5)])
        self.assertEqual(progress['pdf_pages_reused'], 4)

    def test_changed_bytes_and_policy_invalidate_cached_text(self):
        self.run_pipeline(document(2))
        self.run_pipeline(document(2, marker='changed'))
        self.run_pipeline(document(2, marker='changed'), {**self.policy, 'identity': 'changed-policy'})
        self.assertEqual(self.calls, [0, 1, 0, 1, 0, 1])

    def test_exact_page_reuse_keeps_destination_provenance_and_requires_same_policy(self):
        data = document(3)
        self.run_pipeline(data)
        pipeline = pdf.Pipeline(self.state, self.policy, 'http://fixture.invalid/tika', 10000, self.extractor)
        progress = {}
        text, proof = pipeline.extract(data, 'fixture-run', 'different-authorized-document', 'attachment',
            {'calls': 0, 'bytes': len(data), 'pages': 0}, time.monotonic() + 30, progress)
        self.assertEqual(self.calls, [0, 1, 2])
        self.assertEqual(progress['pdf_pages_reused'], 3)
        self.assertEqual([p['page'] for p in proof['pages']], [0, 1, 2])
        different = pdf.Pipeline(self.state, {**self.policy, 'identity': 'other-policy'},
                                 'http://fixture.invalid/tika', 10000, self.extractor)
        different.extract(data, 'fixture-run', 'another-document', 'attachment',
            {'calls': 0, 'bytes': len(data), 'pages': 0}, time.monotonic() + 30, {})
        self.assertEqual(self.calls, [0, 1, 2, 0, 1, 2])

    def test_failed_page_cannot_return_success_and_retry_reuses_prior_pages(self):
        failed = False
        def extractor(data, *args):
            nonlocal failed
            index = int(PdfReader(io.BytesIO(data)).pages[0]['/SyntheticPage'])
            if index == 1 and not failed:
                failed = True
                raise pdf.PdfError('synthetic_extraction_failure')
            return self.extractor(data, *args)
        with self.assertRaises(pdf.PdfError):
            self.run_pipeline(document(3), extractor=extractor)
        self.run_pipeline(document(3), extractor=extractor)
        self.assertEqual(self.calls, [0, 1, 2])

    def test_empty_ocr_is_not_a_blank_page(self):
        with self.assertRaises(pdf.PdfError):
            self.run_pipeline(document(1), extractor=lambda *args: '')

    def test_verified_metadata_non_text_page_is_distinct_from_empty_plaintext(self):
        def extractor(data, *args):
            index = int(PdfReader(io.BytesIO(data)).pages[0]['/SyntheticPage'])
            if index == 1:
                return pdf.VerifiedText('', {'metadata_verified': True, 'page_count': 1,
                                             'text_hash': pdf.digest(b''), 'non_text': True})
            return self.extractor(data, *args)
        (text, evidence), progress = self.run_pipeline(document(2), extractor=extractor)
        self.assertEqual(text.strip(), 'page-0')
        self.assertTrue(evidence['pages'][1]['verified_non_text'])
        self.assertEqual(progress['pdf_non_text_pages'], 1)
        self.run_pipeline(document(2), extractor=extractor)
        self.assertEqual(self.calls, [0])
        with self.assertRaises(pdf.PdfError):
            self.run_pipeline(document(1), extractor=lambda *args: pdf.VerifiedText('', {}))

    def test_signature_only_metadata_allowed_but_text_forms_and_scripts_rejected(self):
        for kind in ['signature', 'text', 'script']:
            writer = PdfWriter()
            writer.add_blank_page(width=100, height=100)
            if kind == 'script':
                writer._root_object[NameObject('/OpenAction')] = DictionaryObject({
                    NameObject('/S'): NameObject('/JavaScript'),
                    NameObject('/JS'): TextStringObject('app.alert("synthetic")')})
            else:
                field = DictionaryObject({NameObject('/FT'): NameObject('/Sig' if kind == 'signature' else '/Tx'),
                                          NameObject('/T'): TextStringObject('synthetic-field')})
                form = DictionaryObject({NameObject('/Fields'): ArrayObject([writer._add_object(field)])})
                writer._root_object[NameObject('/AcroForm')] = writer._add_object(form)
            stream = io.BytesIO()
            writer.write(stream)
            with tempfile.TemporaryDirectory() as directory:
                if kind == 'signature':
                    self.assertEqual(pdf.split_original(stream.getvalue(), Path(directory), self.policy), 1)
                else:
                    with self.assertRaises(pdf.PdfError):
                        pdf.split_original(stream.getvalue(), Path(directory), self.policy)

    def test_structured_parser_metadata_requires_complete_exception_free_pdf_page(self):
        import worker
        good = {'xmpTPg:NPages': '1', 'access-permission:extract-content': 'true',
                'tk:parsed-by': ['org.apache.tika.parser.pdf.PDFParser'], 'tk:content': ''}
        for change in [{}, {'xmpTPg:NPages': '2'}, {'access-permission:extract-content': 'false'},
                       {'tk:parsed-by': []}, {'tk:exception:container-exception': 'PRIVATE_SENTINEL'},
                       {'tk:exception:write-limit-reached': 'true'}]:
            item = {**good, **change}
            class Http:
                def request(self, endpoint, *args, **kwargs):
                    self.assert_endpoint = endpoint
                    return pdf.canonical([item]).encode(), {'Content-Type': 'application/json'}
            with tempfile.TemporaryDirectory() as directory, patch.object(worker, 'Http', Http):
                path = Path(directory)
                (path / 'input.pdf').write_bytes(b'synthetic')
                policy = {**self.policy, 'tika': 'http://fixture.invalid/tika', 'max_chars': 1000}
                if change:
                    with self.assertRaises(pdf.PdfError) as caught:
                        pdf.extract_child(path, policy)
                    self.assertNotIn('PRIVATE_SENTINEL', str(caught.exception))
                else:
                    pdf.extract_child(path, policy)
                    receipt = __import__('json').loads((path / 'receipt.json').read_text())
                    self.assertTrue(receipt['metadata_verified'])
                    self.assertTrue(receipt['non_text'])

    def test_structurally_blank_page_is_measured_but_empty_document_rejected(self):
        (text, evidence), _ = self.run_pipeline(document(2, blank=(0,)))
        self.assertEqual(self.calls, [1])
        self.assertTrue(evidence['pages'][0]['structurally_blank'])
        self.assertEqual(text.strip(), 'page-1')
        with self.assertRaises(pdf.PdfError):
            self.run_pipeline(document(2, blank=(0, 1)))

    def test_aggregate_character_limit_is_not_per_page(self):
        with self.assertRaises(pdf.PdfError):
            self.run_pipeline(document(3), chars=10)

    def test_extra_or_corrupted_cache_pages_do_not_establish_completeness(self):
        data = document(2)
        self.run_pipeline(data)
        with contextlib.closing(pdf.checkpoint(self.state)) as db, db:
            db.execute("UPDATE page_text SET text='altered' WHERE page=0")
        with self.assertRaises(pdf.PdfError):
            self.run_pipeline(data)

    def test_split_rejects_invalid_encrypted_and_excessive_page_documents(self):
        for data, policy in [(b'%PDF-not-valid', self.policy),
                             (document(2, encrypted=True), self.policy),
                             (document(3), {**self.policy, 'max_pages': 2})]:
            with tempfile.TemporaryDirectory() as directory:
                with self.assertRaises(pdf.PdfError):
                    pdf.split_original(data, Path(directory), policy)

    def test_checkpoint_permissions_are_private(self):
        self.run_pipeline(document(1))
        self.assertEqual((self.state / 'pdf-checkpoints').stat().st_mode & 0o777, 0o700)
        self.assertEqual((self.state / 'pdf-checkpoints/pages.sqlite').stat().st_mode & 0o777, 0o600)

    def test_hard_child_deadline_reaps_an_uncooperative_process(self):
        original = subprocess.Popen
        children = []
        def launch(_args, **kwargs):
            process = original([sys.executable, '-c', 'import time; time.sleep(60)'], **kwargs)
            children.append(process)
            return process
        began = time.monotonic()
        with patch.object(pdf.subprocess, 'Popen', launch):
            with self.assertRaises(pdf.PdfError):
                pdf.child_run('extract', self.state, self.policy, 0.05)
        self.assertLess(time.monotonic() - began, 2)
        self.assertIsNotNone(children[0].poll())

    def test_explicit_policy_and_decoder_readiness_are_required(self):
        with patch.dict(os.environ, {'OBV_PDF_DECODER_READY_POLICY': ''}):
            with self.assertRaises(pdf.PdfError):
                pdf.policy_from_env()

    def test_worker_budget_stop_preserves_queue_without_document_failure(self):
        from test_openbesluitvorming_ingest import FakeHttp, Encoder, obv as worker
        import observation
        w = worker.Worker(self.state, FakeHttp(), Encoder())
        self.addCleanup(w.db.close)
        w.fresh('test', 'limburg_test')
        w.page(w.run_info('test'), 5)
        with w.db:
            w.db.execute("UPDATE runs SET snapshot_complete=1,refresh_phase='complete' WHERE id='test'")
        w.task = lambda *_: (None, worker.ResumeIncomplete('pdf_resume_page_budget', 'processing'), {}, 0.1, None,
                            {'pdf_pages_total': 257, 'pdf_pages_completed': 10, 'pdf_incomplete': 1})
        result = w.execute('test', max_documents=1, max_pages=1, workers=1,
                           inventory_seconds=1, processing_seconds=10)
        outcome = w.db.execute('SELECT * FROM ingest_outcomes ORDER BY id DESC LIMIT 1').fetchone()
        row = w.db.execute('SELECT * FROM documents WHERE entity_id=?', (outcome['entity_id'],)).fetchone()
        self.assertEqual(outcome['outcome'], 'incomplete')
        self.assertEqual(row['status'], 'pending')
        self.assertEqual(row['attempts'], 0)
        self.assertEqual(row['resumable_claim'], 0)
        measured = observation.read(w.db, outcome['session_id'])
        self.assertEqual(measured['failures'], 0)
        self.assertEqual(measured['new'], 0)
        self.assertEqual(measured['pdf_progress']['pdf_pages_total'], 257)

    def test_observation_page_manifest_count_is_not_multiplied_by_resume(self):
        from test_openbesluitvorming_ingest import FakeHttp, Encoder, obv as worker
        import observation
        w = worker.Worker(self.state, FakeHttp(), Encoder())
        self.addCleanup(w.db.close)
        w.fresh('test', 'limburg_test')
        observation.begin(w, 'synthetic-session', 'test', worker.now())
        for _ in range(2):
            with w.db:
                w.db.execute('''INSERT INTO ingest_outcomes(session_id,entity_id,outcome,retried,elapsed,progress)
                    VALUES(?,?,?,?,?,?)''', ('synthetic-session', 'synthetic-entity', 'incomplete', 0, 1,
                                            '{"pdf_pages_total":257,"pdf_pages_completed":10}'))
        measured = observation.read(w.db, 'synthetic-session')
        self.assertEqual(measured['pdf_progress']['pdf_pages_total'], 257)
        self.assertEqual(measured['pdf_progress']['pdf_pages_completed'], 20)


if __name__ == '__main__':
    unittest.main()
