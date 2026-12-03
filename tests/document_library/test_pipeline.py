import hashlib
import os
import time
from dataclasses import replace

from helpers import LibraryCase, LibraryError, Storage, Intake, Worker, Retrieval
from document_library.scanner import Scanner


class PipelineTests(LibraryCase):
    def test_concurrent_claim_has_single_owner(self):
        from concurrent.futures import ThreadPoolExecutor
        self.submit()
        with ThreadPoolExecutor(max_workers=4) as pool:
            claims = list(pool.map(lambda _: self.storage.claim(), range(4)))
        self.assertEqual(sum(claim is not None for claim in claims), 1)

    def test_concurrent_same_source_intake_is_deduplicated(self):
        from concurrent.futures import ThreadPoolExecutor
        with ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda _: self.submit(source='watch:policy.txt'), range(4)))
        self.assertEqual(len({result['version_id'] for result in results}), 1)
        self.assertEqual(sum(not result['duplicate'] for result in results), 1)

    def test_cleanup_and_ingestion_both_progress(self):
        deleted = [self.publish() for _ in range(3)]
        for doc in deleted:
            self.storage.delete(doc['id'])
        queued = self.submit(text=b'new policy')
        self.worker.run_once()
        self.worker.run_once()
        self.assertEqual(self.state(queued['version_id']), 'published')
        self.drain()
        self.assertTrue(all(self.state(doc['version_id']) == 'cleaned' for doc in deleted))

    def test_upload_publish_catalog_search_read(self):
        doc = self.publish()
        catalog = self.retrieval.catalog()['documents']
        self.assertEqual(catalog[0]['version_id'], doc['version_id'])
        search = self.retrieval.search('housing')['matches']
        self.assertEqual(search[0]['text'], 'coalition agreem')
        self.assertNotIn('page', search[0])
        read = self.retrieval.read(doc['id'], doc['version_id'], passage_id=search[0]['passage_id'])
        self.assertEqual(read['passages'][0]['text'], search[0]['text'])
        self.assertEqual(self.retrieval.content(doc['id'], doc['version_id'])[0], b'coalition agreement housing')

    def test_not_visible_until_complete(self):
        doc = self.submit()
        self.assertEqual(self.retrieval.catalog()['documents'], [])
        self.assertCode('document_not_published', self.retrieval.read, doc['id'], doc['version_id'])

    def test_duplicate_watched_version_and_failed_not_auto_requeued(self):
        doc = self.submit(source='watch:policy.txt')
        self.assertTrue(self.submit(source='watch:policy.txt')['duplicate'])
        self.parser.error = LibraryError('parser_failed', 502)
        for _ in range(self.config.max_attempts):
            self.force_available(doc['version_id'])
            self.worker.run_once()
        self.assertEqual(self.state(doc['version_id']), 'failed')
        duplicate = self.submit(source='watch:policy.txt')
        self.assertEqual(duplicate['status'], 'failed')

    def test_failed_replacement_preserves_good_version_and_filename(self):
        prior = self.publish(name='old.txt')
        newer = self.submit(text=b'new version', name='new.txt', document_id=prior['id'])
        self.parser.error = LibraryError('parser_failed', 502)
        self.drain()
        self.assertEqual(self.retrieval.catalog()['documents'][0]['version_id'], prior['version_id'])
        self.assertEqual(self.retrieval.catalog()['documents'][0]['filename'], 'old.txt')
        self.assertEqual(self.retrieval.content(prior['id'], prior['version_id'])[2], 'old.txt')
        self.assertEqual(self.state(newer['version_id']), 'queued')
        self.assertTrue(self.storage.blob(prior['version_id']).exists())

    def test_successful_replacement_stale_read_and_eventual_cleanup(self):
        prior = self.publish()
        new = self.submit(text=b'new approved policy', document_id=prior['id'])
        self.drain()
        self.assertCode('stale_version', self.retrieval.read, prior['id'], prior['version_id'])
        self.assertEqual(self.retrieval.catalog()['documents'][0]['version_id'], new['version_id'])
        self.assertFalse(self.storage.blob(prior['version_id']).exists())
        self.assertEqual(self.state(prior['version_id']), 'cleaned')

    def test_latest_desired_version_wins_race(self):
        first = self.submit()
        task = self.storage.claim()
        second = self.submit(text=b'changed', document_id=first['id'])
        self.assertFalse(self.storage.publish(task, ['stale']))
        self.drain()
        self.assertEqual(self.retrieval.catalog()['documents'][0]['version_id'], second['version_id'])

    def test_replacement_arrives_during_indexing(self):
        first = self.submit()
        replacements = []
        self.index.hook = lambda: replacements.append(self.submit(text=b'replacement', document_id=first['id']))
        self.worker.run_once()
        self.index.hook = None
        self.assertEqual(self.retrieval.catalog()['documents'], [])
        self.drain()
        self.assertEqual(self.retrieval.catalog()['documents'][0]['version_id'], replacements[0]['version_id'])

    def test_delete_during_parser_or_index_never_publishes(self):
        for boundary in ('parser', 'index'):
            doc = self.submit()
            adapter = self.parser if boundary == 'parser' else self.index
            adapter.hook = lambda: self.storage.delete(doc['id'])
            self.worker.run_once()
            adapter.hook = None
            self.assertEqual(self.retrieval.catalog()['documents'], [])
            self.assertEqual(self.state(doc['version_id']), 'obsolete')
            self.force_available(doc['version_id'])
            self.drain()

    def test_delete_immediately_filters_stale_vectors_and_content(self):
        doc = self.publish()
        self.index.delete_error = True
        self.storage.delete(doc['id'])
        self.assertEqual(self.retrieval.search('housing')['matches'], [])
        self.assertEqual(self.retrieval.catalog()['documents'], [])
        self.assertCode('document_not_published', self.retrieval.content, doc['id'], doc['version_id'])
        self.worker.run_once()
        self.assertTrue(self.storage.blob(doc['version_id']).exists())
        self.index.delete_error = False
        with self.storage.transaction() as db:
            db.execute('UPDATE versions SET cleanup_due=0 WHERE id=?', (doc['version_id'],))
        self.drain()
        self.assertFalse(self.storage.blob(doc['version_id']).exists())

    def test_restart_recovers_task_and_fences_expired_worker(self):
        doc = self.submit()
        old_task = self.storage.claim()
        self.assertIsNone(self.storage.claim())
        storage = Storage(self.config)
        self.force_available(doc['version_id'])
        new_task = storage.claim()
        self.assertNotEqual(old_task['lease'], new_task['lease'])
        self.assertFalse(storage.publish(old_task, ['old']))
        self.assertTrue(storage.publish(new_task, ['new'], self.summary.generate.return_value))
        storage.fail(old_task, 'old_failure')
        self.assertEqual(self.state(doc['version_id']), 'published')

    def test_restart_retries_after_expired_lease(self):
        doc = self.submit()
        self.storage.claim()
        self.force_available(doc['version_id'])
        restarted = Worker(Storage(self.config), self.parser, self.index, self.summary)
        self.assertTrue(restarted.run_once())
        self.assertEqual(self.state(doc['version_id']), 'published')

    def test_retry_exhaustion_and_manual_retry(self):
        doc = self.submit()
        self.parser.error = RuntimeError('SECRET CONTENT SHOULD NEVER LEAVE WORKER')
        for _ in range(self.config.max_attempts):
            self.force_available(doc['version_id'])
            self.worker.run_once()
        self.assertEqual(self.state(doc['version_id']), 'failed')
        self.assertEqual(self.version(doc['version_id'])['error'], 'processing_failed')
        self.storage.retry(doc['id'])
        self.parser.error = None
        self.drain()
        self.assertEqual(self.state(doc['version_id']), 'published')
        self.assertCode('version_not_retryable', self.storage.retry, doc['id'])

    def test_partial_index_failure_never_publishes_and_durable_gc(self):
        doc = self.submit()
        self.index.error = LibraryError('index_failed', 502)
        self.index.delete_error = True
        self.worker.run_once()
        self.assertEqual(self.retrieval.catalog()['documents'], [])
        self.index.error = None
        self.assertEqual(self.retrieval.search('housing')['matches'], [])
        self.assertTrue(self.index.points)
        self.index.delete_error = False
        with self.storage.transaction() as db:
            db.execute('UPDATE index_gc SET due=0')
        restarted = Worker(Storage(self.config), self.parser, self.index, self.summary)
        restarted.run_once()
        self.assertEqual(self.index.points, [])

    def test_old_attempt_payload_cannot_supply_text(self):
        doc = self.publish()
        genuine = self.index.points[0]
        self.index.points = [{'score': 1.0, 'payload': {**genuine['payload'], 'publication': 'expired'}},
                             {'score': 1.0, 'payload': {**genuine['payload'], 'ordinal': 99999}},
                             {'score': float('nan'), 'payload': genuine['payload']}, {}, genuine, genuine]
        rows = self.retrieval.search('housing')['matches']
        self.assertEqual(len(rows), 1)
        self.assertNotEqual(rows[0]['text'], genuine['payload']['text'])

    def test_lease_exhaustion_on_crashed_final_attempt(self):
        doc = self.submit()
        with self.storage.transaction() as db:
            db.execute('UPDATE versions SET attempts=? WHERE id=?', (self.config.max_attempts, doc['version_id']))
        self.assertIsNone(self.storage.claim())
        self.assertEqual(self.state(doc['version_id']), 'failed')

    def test_tampered_blob_is_rejected(self):
        doc = self.submit(text=b'original')
        self.storage.blob(doc['version_id']).write_bytes(b'tampered')
        self.worker.run_once()
        self.assertEqual(self.version(doc['version_id'])['error'], 'invalid_blob')

    def test_cleanup_restart_and_late_orphan_recleanup(self):
        doc = self.publish()
        stale = self.index.points[0]
        self.storage.delete(doc['id'])
        restarted = Worker(Storage(self.config), self.parser, self.index, self.summary)
        restarted.run_once()
        self.assertEqual(self.state(doc['version_id']), 'cleaned')
        self.index.points.append(stale)
        self.assertEqual(self.retrieval.search('housing')['matches'], [])
        with self.storage.transaction() as db:
            db.execute('UPDATE versions SET cleanup_due=0 WHERE id=?', (doc['version_id'],))
        restarted.run_once()
        self.assertEqual(self.index.points, [])

    def test_orphan_blob_sweep_grace(self):
        import uuid
        orphan = self.storage.blob(str(uuid.uuid4()))
        orphan.write_bytes(b'orphan')
        self.storage.sweep_orphans()
        self.assertTrue(orphan.exists())
        os.utime(orphan, (time.time() - 7200,) * 2)
        self.storage.sweep_orphans()
        self.assertFalse(orphan.exists())


class ScannerTests(LibraryCase):
    def scanner(self):
        return Scanner(self.storage, self.intake)

    def scan_ingest(self):
        scanner = self.scanner()
        scanner.scan()
        return scanner.scan()

    def test_same_pipeline_and_durable_stability(self):
        path = self.watch / 'policy.txt'
        path.write_text('watched housing policy')
        config = replace(self.config, stable_seconds=30)
        storage = Storage(config)
        scanner = Scanner(storage, Intake(storage))
        scanner.scan()
        self.assertEqual(scanner.scan()['submitted'], 0)
        with storage.transaction() as db:
            db.execute('UPDATE observations SET stable_since=?', (time.time() - 60,))
        restarted = Scanner(Storage(config), Intake(Storage(config)))
        self.assertEqual(restarted.scan()['submitted'], 1)
        self.drain()
        self.assertEqual(len(self.retrieval.catalog()['documents']), 1)
        self.assertEqual(restarted.scan()['submitted'], 0)

    def test_unstable_file_needs_new_stability_interval(self):
        path = self.watch / 'policy.txt'
        path.write_text('first')
        scanner = self.scanner()
        scanner.scan()
        path.write_text('different length')
        self.assertEqual(scanner.scan()['submitted'], 0)
        self.assertEqual(scanner.scan()['submitted'], 1)

    def test_delete_readonly_source_persists_tombstone_restart_changed_hash_allowed(self):
        path = self.watch / 'policy.txt'
        path.write_text('unchanged')
        self.scan_ingest()
        self.drain()
        doc = self.retrieval.catalog()['documents'][0]
        path.chmod(0o444)
        try:
            self.storage.delete(doc['id'])
            self.drain()
            restarted_storage = Storage(self.config)
            scanner = Scanner(restarted_storage, Intake(restarted_storage))
            self.assertEqual(scanner.scan()['submitted'], 0)
            self.assertEqual(self.retrieval.catalog()['documents'], [])
        finally:
            path.chmod(0o644)
        path.write_text('changed version')
        scanner.scan()
        self.assertEqual(scanner.scan()['submitted'], 1)
        self.drain()
        self.assertEqual(self.retrieval.catalog()['documents'][0]['id'], doc['id'])

    def test_removed_and_reappeared_same_hash_not_resurrected(self):
        path = self.watch / 'policy.txt'
        path.write_text('same policy')
        self.scan_ingest()
        self.drain()
        path.unlink()
        self.scanner().scan()
        self.assertEqual(self.retrieval.catalog()['documents'], [])
        path.write_text('same policy')
        self.assertEqual(self.scan_ingest()['submitted'], 0)

    def test_deleted_pending_and_previous_hashes_cannot_resurrect(self):
        prior = self.publish(source='watch:policy.txt', text=b'prior')
        pending = self.submit(source='watch:policy.txt', text=b'pending')
        self.storage.delete(prior['id'])
        self.assertCode('tombstoned_source_version', self.submit, source='watch:policy.txt', text=b'prior')
        self.assertCode('tombstoned_source_version', self.submit, source='watch:policy.txt', text=b'pending')
        self.assertEqual(self.state(pending['version_id']), 'obsolete')

    def test_missing_mount_and_overflow_do_not_delete(self):
        self.publish(source='watch:policy.txt')
        self.watch.rmdir()
        self.assertCode('watch_directory_unavailable', self.scanner().scan)
        self.assertEqual(len(self.retrieval.catalog()['documents']), 1)
        self.watch.mkdir()
        for name in ('a.txt', 'b.txt'):
            (self.watch / name).write_text('text')
        config = replace(self.config, max_watch_entries=1)
        storage = Storage(config)
        self.assertCode('watch_entry_limit', Scanner(storage, Intake(storage)).scan)
        self.assertEqual(len(self.retrieval.catalog()['documents']), 1)

    def test_nested_directory_ignored(self):
        (self.watch / 'nested').mkdir()
        (self.watch / 'nested' / 'policy.txt').write_text('must not ingest')
        self.assertEqual(self.scan_ingest()['submitted'], 0)
        self.assertEqual(self.retrieval.catalog()['documents'], [])

    def test_symlink_rejected(self):
        outside = self.root / 'outside.txt'
        outside.write_text('private')
        try:
            (self.watch / 'policy.txt').symlink_to(outside)
        except OSError:
            self.skipTest('host lacks symlink permission; also tested in Linux container')
        self.assertEqual(self.scan_ingest()['submitted'], 0)
        self.assertEqual(self.retrieval.catalog()['documents'], [])

    def test_invalid_changed_document_preserves_previous(self):
        path = self.watch / 'policy.txt'
        path.write_text('good')
        self.scan_ingest()
        self.drain()
        prior = self.retrieval.catalog()['documents'][0]['version_id']
        path.write_bytes(b'\xffinvalid UTF8')
        self.scan_ingest()
        self.assertEqual(self.retrieval.catalog()['documents'][0]['version_id'], prior)

    def test_watched_version_cannot_be_overridden_by_upload(self):
        doc = self.publish(source='watch:policy.txt')
        self.assertCode('watched_document_replacement_forbidden', self.submit,
                        document_id=doc['id'], text=b'changed')
