import hashlib
import threading
import time

from .config import LibraryError
from .extraction import chunk
from .summary import Summary
from .transport import Transport


class Worker:
    def __init__(self, storage, extraction, index, summary=None):
        self.storage, self.extraction, self.index = storage, extraction, index
        self.config = storage.config
        self.summary = summary or Summary(self.config, Transport(self.config.http_timeout))
        self.ingestion_lock = threading.Lock()
        self.prefer_cleanup = True
        self.prefer_attempt = True

    def start_ingestion(self):
        """A short n8n start call, followed by version/attempt-bound status polls."""
        if not self.ingestion_lock.acquire(blocking=False):
            return {'status': 'busy'}
        try:
            task = self.storage.claim()
            if not task:
                self.ingestion_lock.release()
                return {'status': 'idle'}
            def process():
                start = time.monotonic()
                try:
                    self.process(task)
                    with self.storage.transaction() as db:
                        db.execute('UPDATE versions SET duration_ms=? WHERE id=? AND lease=?',
                                   (int((time.monotonic() - start) * 1000), task['id'], task['lease']))
                except Exception:
                    # SQLite/worker interruption is recovered by lease expiry. Never
                    # let threading print exception bodies into operational logs.
                    pass
                finally:
                    self.ingestion_lock.release()
            threading.Thread(target=process, daemon=True).start()
            return {'status': 'processing', 'document_id': task['document_id'], 'version_id': task['id'],
                    'attempt': task['attempts'], 'attempt_id': task['lease'], 'duration_ms': 0}
        except BaseException:
            self.ingestion_lock.release()
            raise

    def ingestion_status(self, version, attempt, attempt_id):
        with self.storage.connect() as db:
            row = db.execute('SELECT v.*,d.active,d.desired,d.deleted FROM versions v '
                             'JOIN documents d ON d.id=v.document_id WHERE v.id=?', (version,)).fetchone()
        if not row:
            raise LibraryError('version_not_found', 404)
        if row['deleted'] or row['desired'] != version or row['attempts'] != attempt or row['lease'] != attempt_id:
            status = 'superseded'
        elif row['state'] == 'published' and row['active'] == version:
            status = 'published'
        elif row['state'] == 'processing' and row['lease_until'] > time.time():
            status = 'processing'
        else:
            status = 'failed' if row['state'] == 'failed' else 'retry_scheduled'
        errors = {'summary_failed', 'invalid_summary_response', 'processing_timeout', 'version_superseded',
                  'invalid_blob', 'unsafe_blob', 'empty_extracted_text', 'too_many_passages',
                  'upstream_timeout', 'upstream_unavailable'}
        error_code = None if status not in ('failed', 'retry_scheduled') else (
            row['error'] if row['error'] in errors else 'processing_failed')
        return {'status': status, 'document_id': row['document_id'], 'version_id': version,
                'attempt': attempt, 'attempt_id': attempt_id,
                'duration_ms': row['duration_ms'] if row['lease'] == attempt_id else 0,
                'error_code': error_code}

    def run_once(self):
        # Alternate ingestion and cleanup, and both cleanup types, to avoid starvation.
        if self.prefer_cleanup and self.cleanup_once():
            self.prefer_cleanup = False
            return True
        task = self.storage.claim()
        if not task:
            if self.cleanup_once():
                self.prefer_cleanup = False
                return True
            return False
        self.prefer_cleanup = True
        return self.process(task)

    def cleanup_once(self):
        garbage = self.storage.collect_attempt() if self.prefer_attempt else None
        cleanup = self.storage.claim_cleanup() if not garbage else None
        if not cleanup and not garbage:
            garbage = self.storage.collect_attempt()
        if garbage:
            self.prefer_attempt = False
            try:
                self.index.delete(garbage['version_id'], garbage['publication'])
            except Exception:
                self.storage.defer_attempt(garbage)
            return True
        if cleanup:
            self.prefer_attempt = True
            try:
                self.index.delete(cleanup['id'])
                self.storage.blob(cleanup['id']).unlink(missing_ok=True)
                self.storage.finish_cleanup(cleanup, True)
            except Exception:
                self.storage.finish_cleanup(cleanup, False)
            return True
        return False

    def process(self, task):
        deadline = time.monotonic() + self.config.processing_timeout

        def check():
            if time.monotonic() >= deadline:
                raise LibraryError('processing_timeout', 504)
            if not self.storage.current(task['id'], task['lease']):
                raise LibraryError('version_superseded', 409)

        try:
            check()
            self.index.ensure()
            check()
            path = self.storage.blob(task['id'])
            if path.is_symlink():
                raise LibraryError('unsafe_blob', 503)
            with open(path, 'rb') as source:
                data = source.read(self.config.max_bytes + 1)
            if len(data) != task['size'] or hashlib.sha256(data).hexdigest() != task['hash']:
                raise LibraryError('invalid_blob', 503)
            text = self.extraction.extract(data, task['mime'])
            check()
            passages = chunk(text, self.config)
            summary = self.summary.generate(text)
            check()
            self.index.upsert(task, passages, check)
            check()
            if not self.storage.publish(task, passages, summary):
                raise LibraryError('version_superseded', 409)
        except Exception as error:
            # Attempt-specific cleanup cannot remove a concurrent retry's vectors.
            try:
                self.index.delete(task['id'], task['lease'])
            except Exception:
                pass
            self.storage.fail(task, error.code if isinstance(error, LibraryError) else 'processing_failed')
        return True
