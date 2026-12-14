import contextlib
import os
import sqlite3
import time
import uuid
from pathlib import Path

from .config import LibraryError


SCHEMA = """
CREATE TABLE IF NOT EXISTS documents (
 id TEXT PRIMARY KEY, source TEXT UNIQUE NOT NULL, filename TEXT NOT NULL,
 title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
 deleted INTEGER NOT NULL DEFAULT 0, active TEXT, desired TEXT,
 created REAL NOT NULL, updated REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS versions (
 id TEXT PRIMARY KEY, document_id TEXT NOT NULL REFERENCES documents(id),
 hash TEXT NOT NULL, size INTEGER NOT NULL, mime TEXT NOT NULL, filename TEXT NOT NULL,
 state TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0,
 available REAL NOT NULL DEFAULT 0, lease TEXT, lease_until REAL NOT NULL DEFAULT 0,
 error TEXT, created REAL NOT NULL, published_lease TEXT,
  cleanup_due REAL NOT NULL DEFAULT 0,
  summary TEXT, summary_model TEXT, summary_truncated INTEGER,
  duration_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS version_tasks ON versions(state,available,lease_until);
CREATE INDEX IF NOT EXISTS version_document ON versions(document_id);
CREATE TABLE IF NOT EXISTS passages (
 version_id TEXT NOT NULL REFERENCES versions(id), ordinal INTEGER NOT NULL,
 text TEXT NOT NULL, PRIMARY KEY(version_id,ordinal)
);
CREATE TABLE IF NOT EXISTS tombstones (
 source TEXT NOT NULL, hash TEXT NOT NULL, created REAL NOT NULL,
 PRIMARY KEY(source,hash)
);
CREATE TABLE IF NOT EXISTS observations (
 source TEXT PRIMARY KEY, signature TEXT NOT NULL, stable_since REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS index_gc (
 version_id TEXT NOT NULL, publication TEXT NOT NULL, due REAL NOT NULL,
 PRIMARY KEY(version_id,publication)
);
PRAGMA user_version=2;
"""


class Connection(sqlite3.Connection):
    def __exit__(self, *args):
        try:
            return super().__exit__(*args)
        finally:
            self.close()


class Storage:
    def __init__(self, config):
        self.config = config
        self.root = Path(config.data_dir)
        self.root.mkdir(parents=True, exist_ok=True, mode=0o700)
        if self.root.is_symlink() or any(p.is_symlink() for p in self.root.parents):
            raise LibraryError('unsafe_data_directory', 503)
        os.chmod(self.root, 0o700)
        self.blobs = self.root / 'blobs'
        self.blobs.mkdir(mode=0o700, exist_ok=True)
        if self.blobs.is_symlink() or (self.root / 'library.sqlite3').is_symlink():
            raise LibraryError('unsafe_data_directory', 503)
        with self.connect() as db:
            if db.execute('PRAGMA user_version').fetchone()[0] not in (0, 1, 2):
                raise LibraryError('unsupported_schema_version', 503)
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('PRAGMA synchronous=FULL')
            # Additive migration: legacy publications stay readable, with null summary.
            columns = {r[1] for r in db.execute('PRAGMA table_info(versions)')}
            if columns:
                for name, kind in (('summary', 'TEXT'), ('summary_model', 'TEXT'), ('summary_truncated', 'INTEGER'),
                                   ('duration_ms', 'INTEGER NOT NULL DEFAULT 0')):
                    if name not in columns:
                        db.execute(f'ALTER TABLE versions ADD COLUMN {name} {kind}')
            db.executescript(SCHEMA)

    def connect(self):
        db = sqlite3.connect(self.root / 'library.sqlite3', timeout=10, factory=Connection)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA foreign_keys=ON')
        db.execute('PRAGMA synchronous=FULL')
        return db

    @contextlib.contextmanager
    def transaction(self):
        db = self.connect()
        try:
            db.execute('BEGIN IMMEDIATE')
            yield db
            db.commit()
        except BaseException:
            db.rollback()
            raise
        finally:
            db.close()

    def blob(self, version):
        try:
            if str(uuid.UUID(version)) != version:
                raise ValueError()
        except (ValueError, TypeError, AttributeError):
            raise LibraryError('invalid_version') from None
        return self.blobs / version

    def write_blob(self, version, content):
        path = self.blob(version)
        # Immutable unique files; fsync before committing the referencing row.
        with open(path, 'xb') as output:
            os.chmod(path, 0o600)
            output.write(content)
            output.flush()
            os.fsync(output.fileno())
        if os.name != 'nt':
            fd = os.open(self.blobs, os.O_RDONLY | os.O_DIRECTORY)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)

    def delete(self, document_id):
        now = time.time()
        with self.transaction() as db:
            doc = db.execute('SELECT * FROM documents WHERE id=?', (document_id,)).fetchone()
            if not doc:
                raise LibraryError('document_not_found', 404)
            db.execute('INSERT OR IGNORE INTO tombstones SELECT ?,hash,? FROM versions WHERE document_id=?',
                       (doc['source'], now, document_id))
            db.execute('UPDATE documents SET deleted=1,active=NULL,desired=NULL,updated=? WHERE id=?',
                       (now, document_id))
            db.execute("UPDATE versions SET state='obsolete',cleanup_due=0 WHERE document_id=?",
                       (document_id,))
        return {'id': document_id, 'deleted': True}

    def retry(self, document_id):
        with self.transaction() as db:
            doc = db.execute('SELECT * FROM documents WHERE id=? AND deleted=0', (document_id,)).fetchone()
            if not doc:
                raise LibraryError('document_not_found', 404)
            result = db.execute("UPDATE versions SET state='queued',attempts=0,error=NULL,available=0 "
                                "WHERE id=? AND state='failed' AND lease_until<=?",
                                (doc['desired'], time.time()))
            if not result.rowcount:
                raise LibraryError('version_not_retryable', 409)
        return {'id': document_id, 'version_id': doc['desired'], 'status': 'queued'}

    def patch(self, document_id, metadata):
        if not metadata or set(metadata) - {'title', 'description'}:
            raise LibraryError('invalid_metadata')
        for key, value in metadata.items():
            if (not isinstance(value, str) or len(value) > (200 if key == 'title' else 2000)
                    or any(ord(c) < 32 and c not in '\n\t' for c in value)
                    or (key == 'title' and not value.strip())):
                raise LibraryError('invalid_metadata')
        with self.transaction() as db:
            assignments = ','.join(key + '=?' for key in metadata)
            result = db.execute(f'UPDATE documents SET {assignments},updated=? WHERE id=? AND deleted=0',
                                (*metadata.values(), time.time(), document_id))
            if not result.rowcount:
                raise LibraryError('document_not_found', 404)
        return {'id': document_id, **metadata}

    def claim(self):
        now = time.time()
        with self.transaction() as db:
            row = db.execute("SELECT v.* FROM versions v JOIN documents d ON d.id=v.document_id "
                             "WHERE d.deleted=0 AND d.desired=v.id AND v.state IN ('queued','processing') "
                             "AND v.available<=? AND v.lease_until<=? ORDER BY v.created LIMIT 1",
                             (now, now)).fetchone()
            if not row:
                return None
            if row['attempts'] >= self.config.max_attempts:
                db.execute("UPDATE versions SET state='failed',error='attempts_exhausted' WHERE id=?", (row['id'],))
                return None
            lease = str(uuid.uuid4())
            db.execute("UPDATE versions SET state='processing',attempts=attempts+1,lease=?,lease_until=?,duration_ms=0 WHERE id=?",
                       (lease, now + self.config.processing_timeout + self.config.http_timeout + 30, row['id']))
            db.execute('INSERT INTO index_gc VALUES (?,?,?)',
                       (row['id'], lease, now + self.config.processing_timeout + self.config.http_timeout + 30))
            return {**dict(row), 'lease': lease, 'attempts': row['attempts'] + 1}

    def current(self, version, lease):
        with self.connect() as db:
            return bool(db.execute("SELECT 1 FROM versions v JOIN documents d ON d.id=v.document_id "
                                   "WHERE v.id=? AND v.lease=? AND v.state='processing' AND v.lease_until>? "
                                   "AND d.deleted=0 AND d.desired=v.id", (version, lease, time.time())).fetchone())

    def publish(self, task, passages, summary=None):
        with self.transaction() as db:
            row = db.execute("SELECT d.* FROM documents d JOIN versions v ON v.document_id=d.id "
                             "WHERE v.id=? AND v.lease=? AND v.lease_until>? AND v.state='processing' "
                             "AND d.desired=v.id AND d.deleted=0", (task['id'], task['lease'], time.time())).fetchone()
            if not row:
                return False
            if not summary or not isinstance(summary.get('summary'), str) or not summary['summary'].strip():
                raise LibraryError('summary_required', 503)
            if row['active']:
                db.execute("UPDATE versions SET state='obsolete',cleanup_due=0 WHERE id=?", (row['active'],))
            db.execute('DELETE FROM passages WHERE version_id=?', (task['id'],))
            db.executemany('INSERT INTO passages VALUES (?,?,?)',
                           [(task['id'], i, text) for i, text in enumerate(passages)])
            db.execute("UPDATE versions SET state='published',published_lease=?,lease_until=0,error=NULL,"
                       "summary=?,summary_model=?,summary_truncated=? WHERE id=?",
                       (task['lease'], (summary or {}).get('summary'), (summary or {}).get('summary_model'),
                        (summary or {}).get('summary_truncated'), task['id']))
            db.execute('UPDATE documents SET active=?,updated=? WHERE id=?',
                       (task['id'], time.time(), row['id']))
            db.execute('DELETE FROM index_gc WHERE version_id=? AND publication=?', (task['id'], task['lease']))
            return True

    def fail(self, task, code):
        with self.transaction() as db:
            state = 'failed' if task['attempts'] >= self.config.max_attempts else 'queued'
            db.execute('UPDATE versions SET state=?,error=?,lease_until=0,available=? '
                       "WHERE id=? AND lease=? AND state='processing'",
                       (state, code, time.time() + min(300, 2 ** task['attempts']), task['id'], task['lease']))

    def claim_cleanup(self):
        now = time.time()
        with self.transaction() as db:
            row = db.execute("SELECT * FROM versions WHERE state IN ('obsolete','cleaned') "
                             "AND lease_until<=? AND cleanup_due<=? ORDER BY cleanup_due,created LIMIT 1",
                             (now, now)).fetchone()
            if not row:
                return None
            token = str(uuid.uuid4())
            db.execute('UPDATE versions SET lease=?,lease_until=? WHERE id=?',
                       (token, now + self.config.http_timeout + 30, row['id']))
            return {**dict(row), 'lease': token}

    def finish_cleanup(self, task, success):
        with self.transaction() as db:
            # Fence all derived-content deletion, not only the state update.
            # A delayed cleanup completion must not act for a newer lease owner.
            if not db.execute("SELECT 1 FROM versions WHERE id=? AND lease=? AND lease_until>? "
                              "AND state IN ('obsolete','cleaned')",
                              (task['id'], task['lease'], time.time())).fetchone():
                return
            if success:
                db.execute('DELETE FROM passages WHERE version_id=?', (task['id'],))
                db.execute('UPDATE versions SET summary=NULL,summary_model=NULL,summary_truncated=NULL WHERE id=?',
                           (task['id'],))
            db.execute('UPDATE versions SET state=?,lease_until=0,cleanup_due=? WHERE id=? AND lease=?',
                       ('cleaned' if success else 'obsolete', time.time() + (3600 if success else 30),
                        task['id'], task['lease']))

    def sweep_orphans(self):
        # Grace prevents deleting an intake blob whose referencing transaction is in progress.
        with self.connect() as db:
            known = {r[0] for r in db.execute('SELECT id FROM versions')}
        for path in self.blobs.iterdir():
            if path.is_file() and not path.is_symlink() and path.name not in known:
                if path.stat().st_mtime < time.time() - 3600:
                    path.unlink(missing_ok=True)

    def collect_attempt(self):
        with self.transaction() as db:
            row = db.execute('SELECT * FROM index_gc WHERE due<=? ORDER BY due LIMIT 1', (time.time(),)).fetchone()
            if row:
                db.execute('UPDATE index_gc SET due=? WHERE version_id=? AND publication=?',
                           (time.time() + 3600, row['version_id'], row['publication']))
                return dict(row)

    def defer_attempt(self, task):
        with self.transaction() as db:
            db.execute('UPDATE index_gc SET due=? WHERE version_id=? AND publication=?',
                       (time.time() + 30, task['version_id'], task['publication']))
