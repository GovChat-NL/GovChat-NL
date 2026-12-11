"""Opt-in, bounded, crash-resumable Limburg document ingestion. No scheduler."""
import argparse
from collections import OrderedDict
import contextlib
import concurrent.futures
import datetime
import email.utils
import hashlib
import gzip
import json
import math
import os
import re
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pdf_pages import Pipeline, PdfError, Incomplete, policy_from_env

# Shared metadata materializer in a source checkout; both modules live in /app
# in the ingest image. The service is not contacted from document workers.
_metadata_library = Path(__file__).resolve().parent.parent / 'openbesluitvorming-statistics'
if _metadata_library.is_dir():
    sys.path.insert(0, str(_metadata_library))

SOURCE = 'provincie_limburg'
DIMENSIONS = 3072
API = 'https://openbesluitvorming.nl/api'
ATTACHMENT_HOSTS = {'openbesluitvorming.nl', 'api1.ibabs.eu', 'api.ibabs.eu',
                    'limburg.bestuurlijkeinformatie.nl', 'fsn1.your-objectstorage.com'}


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def bounded_setting(name, default, minimum, maximum):
    try:
        value = int(os.getenv(name, str(default)))
    except (ValueError, TypeError):
        raise IngestError('invalid_execution_bounds') from None
    if not minimum <= value <= maximum:
        raise IngestError('invalid_execution_bounds')
    return value


class IngestError(Exception):
    def __init__(self, code, stage='validation', evidence=None):
        super().__init__(code)
        self.code, self.stage, self.evidence = code, stage, evidence or []


class ResumeIncomplete(IngestError):
    """A bounded delivery stopped; no failure or indexing acknowledgement."""
    pass


def parse_page(body, headers, cursor=None):
    """A malformed line/header aborts the entire page, never a silent filter."""
    h = {k.lower(): str(v).strip() for k, v in headers.items()}
    if h.get('x-has-more') not in ('true', 'false'):
        raise IngestError('missing_or_invalid_has_more', 'pagination')
    more = h['x-has-more'] == 'true'
    nxt = h.get('x-next-cursor') or None
    if more and (not nxt or nxt == cursor):
        raise IngestError('missing_or_repeated_cursor', 'pagination')
    if not h.get('x-changes-cursor'):
        raise IngestError('missing_changes_cursor', 'pagination')
    records = []
    try:
        text = body.decode('utf-8') if isinstance(body, bytes) else body
        for number, line in enumerate(text.splitlines(), 1):
            if not line.strip():
                continue
            r = json.loads(line)
            if (not isinstance(r, dict) or not isinstance(r.get('entity_id'), str)
                    or not r['entity_id'] or r.get('source_key') != SOURCE
                    or r.get('op') not in ('upsert', 'delete') or not r.get('entity_type')
                    or (r['op'] == 'upsert' and not isinstance(r.get('payload'), dict))):
                raise ValueError('invalid record')
            records.append(r)
    except (ValueError, UnicodeError, TypeError):
        raise IngestError(f'malformed_snapshot_line_{number if "number" in locals() else 0}', 'pagination') from None
    if more and not records:
        raise IngestError('empty_nonterminal_page', 'pagination')
    ids = [r['entity_id'] for r in records]
    if len(ids) != len(set(ids)):
        raise IngestError('duplicate_entity_in_page', 'pagination')
    if ids != sorted(ids) or (cursor and ids and ids[0] <= cursor):
        raise IngestError('snapshot_records_not_strictly_advancing', 'pagination')
    if more and nxt != ids[-1]:
        raise IngestError('cursor_does_not_match_last_snapshot_record', 'pagination')
    return records, nxt, more, h['x-changes-cursor']


def point_id(entity_id):
    # Stable UUID-shaped IDs for fresh isolated collections. The retired n8n
    # worker used a different custom hash; source_id and vector schema provide
    # search compatibility, and no legacy collection is mutated by this worker.
    h = hashlib.sha256(entity_id.encode()).hexdigest()[:32]
    return f'{h[:8]}-{h[8:12]}-{h[12:16]}-{h[16:20]}-{h[20:]}'


def public_links(entity_id, reference, original, existing=None, config=None):
    from preview_links import public_links as links, PreviewConfigError
    try:
        return links(entity_id, reference, original, existing, config=config)
    except PreviewConfigError:
        raise
    except ValueError:
        raise IngestError('invalid_limburg_document_id') from None


def validate_attachment_url(url):
    if not isinstance(url, str) or any(ord(c) < 32 or ord(c) == 127 for c in url):
        raise IngestError('invalid_attachment_url', 'download')
    try:
        u = urllib.parse.urlsplit(url)
        port = u.port
    except ValueError:
        raise IngestError('invalid_attachment_url', 'download') from None
    extra = set(filter(None, os.getenv('OBV_ATTACHMENT_HOSTS', '').split(',')))
    if (u.scheme != 'https' or u.hostname not in ATTACHMENT_HOSTS | extra
            or u.username or u.password or port not in (None, 443)):
        raise IngestError('attachment_url_not_allowlisted', 'download')
    # Source object-storage paths include literal spaces and Unicode filenames.
    # Encode only the wire URL; retain the exact source URL in metadata. Preserve
    # existing escapes and signed-query delimiters without decoding/reordering.
    return urllib.parse.urlunsplit((u.scheme, u.netloc,
        urllib.parse.quote(u.path, safe="/%:@!$&'()*+,;=-._~"),
        urllib.parse.quote(u.query, safe="%/:?@!$&'()*+,;=-._~"), u.fragment))


class SafeRedirect(urllib.request.HTTPRedirectHandler):
    def __init__(self, pace=None):
        super().__init__()
        self.pace = pace

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        newurl = validate_attachment_url(newurl)
        if self.pace:
            self.pace()
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Credentialed internal calls never follow redirects (no key forwarding)."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Http:
    def __init__(self):
        # Optional internal Qdrant API key, sent only to OBV_QDRANT_URL; never logged.
        self.qdrant_base = os.getenv('OBV_QDRANT_URL', 'http://qdrant:6333').rstrip('/') + '/'
        self.qdrant_key = os.getenv('OBV_QDRANT_API_KEY', '').strip()
        self.last_api = 0
        self.api_lock = threading.Lock()
        self.api_not_before = 0
        self.download_slots = threading.BoundedSemaphore(2)
        self.download_lock = threading.Lock()
        self.last_download = 0
        self.download_not_before = 0
        self.timeout = bounded_setting('OBV_HTTP_TIMEOUT_SECONDS', 120, 1, 120)
        self.attempts = bounded_setting('OBV_HTTP_ATTEMPTS', 4, 1, 4)
        self.deadline = None

    def remaining(self):
        remaining = self.deadline - time.monotonic() if self.deadline else self.timeout
        if remaining <= 0:
            raise IngestError('execution_time_budget_exceeded', 'http')
        return min(self.timeout, remaining)

    def wait(self, delay):
        if delay > 300:
            raise IngestError('cooldown_time_budget_exceeded', 'http')
        if self.deadline and delay >= self.deadline - time.monotonic():
            raise IngestError('execution_time_budget_exceeded', 'http')
        time.sleep(delay)

    @staticmethod
    def retry_delay(value, attempt):
        try:
            delay = float(value)
        except (ValueError, TypeError):
            try:
                delay = email.utils.parsedate_to_datetime(value).timestamp() - time.time()
            except (ValueError, TypeError, OverflowError):
                delay = 0
        return max(delay if math.isfinite(delay) else 0, 2 ** attempt)

    def pace_download(self):
        with self.download_lock:
            self.wait(max(0, max(self.last_download + 0.5, self.download_not_before) - time.monotonic()))
            self.last_download = time.monotonic()

    def request(self, url, method='GET', data=None, headers=None, max_bytes=64 * 1024 * 1024, attachment=False):
        if attachment:
            url = validate_attachment_url(url)
        hdr = {'User-Agent': 'GovChat-NL-OpenBesluitvorming-Ingest/1.0', **(headers or {})}
        if isinstance(data, dict):
            data = json.dumps(data, ensure_ascii=False, allow_nan=False).encode()
            hdr['Content-Type'] = 'application/json'
        qdrant = not attachment and url.startswith(self.qdrant_base)
        if qdrant and self.qdrant_key:
            hdr['api-key'] = self.qdrant_key
        opener = (urllib.request.build_opener(SafeRedirect(self.pace_download)) if attachment
                  else urllib.request.build_opener(NoRedirect()) if qdrant else urllib.request.build_opener())
        for attempt in range(self.attempts):
            source = url.startswith(API + '/')
            # Serialize actual source starts (and response reads), not just slot
            # reservations. All snapshot/detail/reference/retry calls share this
            # limiter. Downstream HTTP remains concurrent. A final 429 also
            # establishes a shared cooldown before another document can start.
            with self.download_slots if attachment else contextlib.nullcontext(), \
                    self.api_lock if source else contextlib.nullcontext():
                if source:
                    self.wait(max(0, max(self.last_api + 1.1, self.api_not_before) - time.monotonic()))
                    self.last_api = time.monotonic()
                try:
                    req = urllib.request.Request(url, data=data, headers=hdr, method=method)
                    if attachment:
                        self.pace_download()
                    with opener.open(req, timeout=self.remaining()) as response:
                        content = response.read(max_bytes + 1)
                        if len(content) > max_bytes:
                            raise IngestError('response_size_budget_exceeded', 'http')
                        return content, dict(response.headers)
                except urllib.error.HTTPError as error:
                    # Never log bodies, headers, credentials or signed URLs.
                    code = error.code
                    delay = self.retry_delay(error.headers.get('Retry-After', '0'), attempt)
                    error.close()
                    if source and code in (429, 503):
                        self.api_not_before = max(self.api_not_before, time.monotonic() + delay)
                    if attachment and code in (429, 503):
                        with self.download_lock:
                            self.download_not_before = max(self.download_not_before, time.monotonic() + delay)
                    if code not in (408, 429, 500, 502, 503, 504) or attempt == self.attempts - 1:
                        raise IngestError(f'http_{code}', 'http') from None
                except (urllib.error.URLError, TimeoutError, OSError):
                    if attempt == self.attempts - 1:
                        raise IngestError('http_transport_failure', 'http') from None
                    delay = 2 ** attempt
            self.wait(delay)
        raise IngestError('http_attempts_exhausted', 'http')

    def json(self, url, method='GET', data=None, headers=None):
        body, _ = self.request(url, method, data, headers)
        try:
            result = json.loads(body)
        except (ValueError, UnicodeError):
            raise IngestError('malformed_json_response', 'http') from None
        if not isinstance(result, dict):
            raise IngestError('unexpected_json_schema', 'http')
        return result


@contextlib.contextmanager
def lock(state):
    """Kernel lock shared by all one-shot containers; released automatically on crash."""
    state.mkdir(parents=True, exist_ok=True)
    handle = open(state / 'worker.lock', 'a+b')
    try:
        try:
            if os.name == 'nt':
                import msvcrt
                handle.seek(0)
                if not handle.read(1):
                    handle.write(b'0')
                    handle.flush()
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise IngestError('another_ingestion_command_holds_lock', 'locking') from None
        yield
    finally:
        handle.close()


def connect(state):
    state.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(state / 'ingest.sqlite', timeout=30)
    db.row_factory = sqlite3.Row
    db.executescript('''
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        CREATE TABLE IF NOT EXISTS runs (
            id TEXT PRIMARY KEY, collection TEXT UNIQUE NOT NULL, source TEXT NOT NULL,
            cursor TEXT, changes_cursor TEXT, pages INTEGER NOT NULL DEFAULT 0,
            snapshot_complete INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL, last_error TEXT, model TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS documents (
            run_id TEXT NOT NULL, entity_id TEXT NOT NULL, record TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
            next_attempt REAL NOT NULL DEFAULT 0, error TEXT, evidence TEXT,
            updated_at TEXT NOT NULL, PRIMARY KEY(run_id, entity_id));
        CREATE INDEX IF NOT EXISTS pending_jobs ON documents(run_id,status,next_attempt);
        CREATE TABLE IF NOT EXISTS pages (
            run_id TEXT NOT NULL, page INTEGER NOT NULL, cursor TEXT, next_cursor TEXT,
            raw BLOB NOT NULL, headers TEXT NOT NULL, PRIMARY KEY(run_id,page));
        CREATE TABLE IF NOT EXISTS rejected_pages (
            id INTEGER PRIMARY KEY, run_id TEXT NOT NULL, cursor TEXT,
            raw BLOB NOT NULL, headers TEXT NOT NULL, error TEXT NOT NULL, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS contexts (
            entity_id TEXT PRIMARY KEY, detail TEXT NOT NULL, fetched_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS refresh_generations (
            run_id TEXT NOT NULL, generation INTEGER NOT NULL, baseline TEXT NOT NULL,
            started_at TEXT NOT NULL, retry_size INTEGER NOT NULL,
            PRIMARY KEY(run_id,generation));
        CREATE TABLE IF NOT EXISTS source_entities (
            run_id TEXT NOT NULL, entity_id TEXT NOT NULL, entity_type TEXT NOT NULL,
            record TEXT NOT NULL, PRIMARY KEY(run_id,entity_id));
        CREATE TABLE IF NOT EXISTS refresh_seen (
            run_id TEXT NOT NULL, generation INTEGER NOT NULL, entity_id TEXT NOT NULL,
            entity_type TEXT NOT NULL, disposition TEXT NOT NULL,
            PRIMARY KEY(run_id,generation,entity_id));
        CREATE TABLE IF NOT EXISTS document_history (
            run_id TEXT NOT NULL, generation INTEGER NOT NULL, entity_id TEXT NOT NULL,
            checkpoint TEXT NOT NULL, PRIMARY KEY(run_id,generation,entity_id));
    ''')
    for table, columns in {
        'runs': [('generation', 'INTEGER NOT NULL DEFAULT 0'), ('refresh_phase', "TEXT NOT NULL DEFAULT 'none'")],
        'documents': [('has_vector', 'INTEGER NOT NULL DEFAULT 0'), ('refresh_generation', 'INTEGER NOT NULL DEFAULT 0'),
                      ('resumable_claim', 'INTEGER NOT NULL DEFAULT 0')],
    }.items():
        existing = {r[1] for r in db.execute(f'PRAGMA table_info({table})')}
        for name, declaration in columns:
            if name not in existing:
                db.execute(f'ALTER TABLE {table} ADD COLUMN {name} {declaration}')
                if name == 'has_vector':
                    db.execute("UPDATE documents SET has_vector=1 WHERE status='indexed'")
    db.commit()
    return db


class Worker:
    def __init__(self, state, http=None, encoder=None, preview_resolver=None, preview_config=None):
        from preview_links import resolve_config, PortalResolver
        # Validate before state/cache creation; configuration errors are not outages.
        self.preview_config = resolve_config(preview_config)
        self.state = Path(state)
        self.db = connect(self.state)
        self.http = http or Http()
        # Injected HTTP means an offline/test pipeline unless a resolver is also
        # explicitly injected. Never let existing fake transports hit the portal.
        preview_enabled = self.preview_config.enabled and self.preview_config.source_key == SOURCE
        self.preview_resolver = preview_resolver if preview_enabled else None
        if preview_enabled and http is None and preview_resolver is None:
            try:
                self.preview_resolver = PortalResolver(self.state / 'preview-cache.sqlite', config=self.preview_config)
            except Exception:
                pass  # Cache availability is not an extraction prerequisite.
        self.encoder = encoder
        self.qdrant = os.getenv('OBV_QDRANT_URL', 'http://qdrant:6333').rstrip('/')
        self.litellm = os.getenv('LITELLM_URL', 'http://litellm:4000').rstrip('/')
        self.tika = os.getenv('OBV_TIKA_URL', 'http://tika:9998/tika')
        self.max_bytes = int(os.getenv('OBV_ATTACHMENT_MAX_BYTES', str(64 * 1024 * 1024)))
        self.max_chars = int(os.getenv('OBV_DOCUMENT_MAX_CHARS', '10000000'))
        self.context_lock = threading.Lock()
        self.encoder_lock = threading.Lock()
        self.metrics_lock = threading.Lock()
        self.context_cache = OrderedDict()
        self.context_dirty = {}
        self.metrics = {}
        self.local = threading.local()
        self.catalog = None
        try:
            self.pdf_policy = policy_from_env()
        except PdfError as error:
            raise IngestError(error.code, 'extraction') from None
        self.pdf = Pipeline(self.state, self.pdf_policy, self.tika, self.max_chars) if self.pdf_policy else None

    def timed(self, stage, function, *args, **kwargs):
        start = time.perf_counter()
        try:
            return function(*args, **kwargs)
        finally:
            elapsed = time.perf_counter() - start
            with self.metrics_lock:
                metric = self.metrics.setdefault(stage, {'calls': 0, 'seconds': 0.0})
                metric['calls'] += 1
                metric['seconds'] += elapsed
            if hasattr(self.local, 'timings'):
                self.local.timings[stage] = self.local.timings.get(stage, 0.0) + elapsed

    def flush_contexts(self):
        # Only the coordinator touches SQLite; thread-fetched reference metadata
        # is an optimization cache, never the authoritative document checkpoint.
        with self.context_lock:
            with self.db:
                for reference, detail in self.context_dirty.items():
                    self.db.execute('INSERT OR REPLACE INTO contexts VALUES(?,?,?)', (reference, json.dumps(detail), now()))
            self.context_dirty.clear()

    def run_info(self, run_id):
        row = self.db.execute('SELECT * FROM runs WHERE id=?', (run_id,)).fetchone()
        if row is None:
            raise IngestError('unknown_run')
        return dict(row)

    def collection_url(self, collection):
        return f'{self.qdrant}/collections/{urllib.parse.quote(collection, safe="")}'

    def fresh(self, run_id, collection):
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}', run_id) or not re.fullmatch(r'limburg_[a-zA-Z0-9_-]{1,100}', collection):
            raise IngestError('fresh_run_requires_unique_limburg_prefixed_collection')
        if self.db.execute('SELECT 1 FROM runs WHERE id=? OR collection=?', (run_id, collection)).fetchone():
            raise IngestError('run_or_collection_already_registered')
        url = self.collection_url(collection)
        try:
            self.http.json(url)
        except IngestError as e:
            if e.code != 'http_404':
                raise
        else:
            raise IngestError('refusing_existing_collection')
        self.http.json(url, 'PUT', {'vectors': {'size': DIMENSIONS, 'distance': 'Cosine', 'on_disk': True},
                                    'hnsw_config': {'on_disk': True}, 'on_disk_payload': True})
        for field, schema in [('source_id', 'keyword'), ('source_key', 'keyword'), ('entity_type', 'keyword'), ('ingest_run_id', 'keyword'),
                              ('title', 'text'), ('content_preview', 'text'), ('date', 'datetime'),
                              ('classification', 'keyword'), ('document_type', 'keyword')]:
            self.http.json(url + '/index?wait=true', 'PUT', {'field_name': field, 'field_schema': schema})
        with self.db:
            self.db.execute('INSERT INTO runs(id,collection,source,created_at,updated_at,model) VALUES(?,?,?,?,?,?)',
                            (run_id, collection, SOURCE, now(), now(), os.getenv('OBV_EMBEDDING_MODEL', 'govchat-embedding')))
        from catalog import Catalog, scope_key
        if self.catalog is None:
            self.catalog = Catalog(self.state / 'metadata-catalog.sqlite')
        self.catalog.initialize(scope_key(collection, run_id, SOURCE))
        return self.status(run_id)

    def validate_collection(self, run):
        result = self.http.json(self.collection_url(run['collection']))
        v = result.get('result', {}).get('config', {}).get('params', {}).get('vectors', {})
        if v.get('size') != DIMENSIONS or v.get('distance') != 'Cosine':
            raise IngestError('qdrant_vector_schema_mismatch', 'qdrant')

    @staticmethod
    def canonical(record):
        # Compare the ENTIRE record, including metadata, commit and schema. A
        # content_hash alone does not prove parent/document metadata unchanged.
        return json.dumps(record, sort_keys=True, ensure_ascii=False, separators=(',', ':'))

    def refresh(self, run_id, approve=False, retry_size=False):
        """Explicit generation start, under the command lock. `run` resumes it."""
        if not approve:
            raise IngestError('refresh_requires_approve_full_run')
        run = self.run_info(run_id)
        if run['refresh_phase'] == 'inventory':
            raise IngestError('refresh_already_active_use_run_to_resume')
        if not run['snapshot_complete']:
            raise IngestError('refresh_requires_completed_previous_snapshot')
        if retry_size and self.max_bytes <= 64 * 1024 * 1024:
            raise IngestError('size_retry_requires_increased_attachment_budget')
        self.validate_collection(run)
        generation = run['generation'] + 1
        with self.db:
            # Seed the original parent inventory from the immutable page archive,
            # without remote calls or modifying old pages/checkpoints.
            if not run['generation']:
                for page in self.db.execute('SELECT raw FROM pages WHERE run_id=? ORDER BY page', (run_id,)):
                    for line in bytes(page['raw']).decode('utf-8').splitlines():
                        if line.strip():
                            record = json.loads(line)
                            self.db.execute('INSERT OR REPLACE INTO source_entities VALUES(?,?,?,?)',
                                (run_id, record['entity_id'], record['entity_type'], self.canonical(record)))
            self.db.execute('INSERT INTO refresh_generations VALUES(?,?,?,?,?)',
                (run_id, generation, json.dumps(run), now(), int(retry_size)))
            self.db.execute("UPDATE runs SET generation=?,refresh_phase='inventory',cursor=NULL,changes_cursor=NULL,snapshot_complete=0,last_error=NULL,updated_at=? WHERE id=?",
                (generation, now(), run_id))
            self.db.execute('DELETE FROM contexts')
        with self.context_lock:
            self.context_cache.clear()
            self.context_dirty.clear()
        return self.status(run_id)

    def audit_record(self, run, record):
        run_id, generation, entity = run['id'], run['generation'], record['entity_id']
        old = self.db.execute('SELECT record FROM source_entities WHERE run_id=? AND entity_id=?', (run_id, entity)).fetchone()
        disposition = 'new' if old is None else ('unchanged' if old['record'] == self.canonical(record) else 'changed')
        job = self.db.execute('SELECT * FROM documents WHERE run_id=? AND entity_id=?', (run_id, entity)).fetchone()
        if record['entity_type'] == 'Document':
            if job and self.canonical(json.loads(job['record'])) == self.canonical(record):
                disposition = 'unchanged' if job['status'] in ('indexed', 'deleted') else 'failed_retained'
            elif job:
                disposition = 'changed'
            if record['op'] == 'delete' and disposition != 'unchanged':
                disposition = 'deleted_source'
            retry_size = self.db.execute('SELECT retry_size FROM refresh_generations WHERE run_id=? AND generation=?', (run_id, generation)).fetchone()[0]
            size_failure = bool(job and 'response_size_budget_exceeded' in (job['evidence'] or '') and retry_size)
            if disposition == 'failed_retained' and size_failure:
                disposition = 'retry_size_once'
            if disposition not in ('unchanged', 'failed_retained'):
                self.queue_refresh(run, record, job, once=disposition == 'retry_size_once')
        self.db.execute('INSERT INTO refresh_seen VALUES(?,?,?,?,?)', (run_id, generation, entity, record['entity_type'], disposition))
        self.db.execute('INSERT OR REPLACE INTO source_entities VALUES(?,?,?,?)', (run_id, entity, record['entity_type'], self.canonical(record)))

    def queue_refresh(self, run, record, job, once=False):
        if job:
            self.db.execute('INSERT OR IGNORE INTO document_history VALUES(?,?,?,?)',
                (run['id'], run['generation'], record['entity_id'], json.dumps(dict(job))))
        self.db.execute('''INSERT INTO documents(run_id,entity_id,record,updated_at,refresh_generation,attempts)
            VALUES(?,?,?,?,?,?) ON CONFLICT(run_id,entity_id) DO UPDATE SET record=excluded.record,
            status='pending',attempts=excluded.attempts,next_attempt=0,updated_at=excluded.updated_at,
            refresh_generation=excluded.refresh_generation''',
            (run['id'], record['entity_id'], json.dumps(record, ensure_ascii=False), now(), run['generation'],
              bounded_setting('OBV_JOB_MAX_ATTEMPTS', 3, 1, 10) - 1 if once else 0))

    def finish_inventory(self, run):
        # Parent pages come AFTER document pages. Only schedule after all parent
        # records are known. Missing records are retained and flagged, never
        # inferred to be deletes from a non-atomic live snapshot.
        args = (run['id'], run['generation'])
        self.db.execute('''INSERT INTO refresh_seen SELECT s.run_id,?,s.entity_id,s.entity_type,'missing_retained'
            FROM source_entities s WHERE s.run_id=? AND NOT EXISTS
            (SELECT 1 FROM refresh_seen a WHERE a.run_id=s.run_id AND a.generation=? AND a.entity_id=s.entity_id)''',
            (run['generation'], run['id'], run['generation']))
        parents = {r[0] for r in self.db.execute("SELECT entity_id FROM refresh_seen WHERE run_id=? AND generation=? AND entity_type IN ('Meeting','Motion') AND disposition IN ('new','changed','deleted_source')", args)}
        for job in self.db.execute('''SELECT d.* FROM documents d JOIN refresh_seen s
                ON s.run_id=d.run_id AND s.entity_id=d.entity_id AND s.generation=?
                WHERE d.run_id=? AND d.status='indexed' AND s.disposition='unchanged' ''',
                (run['generation'], run['id'])):
            record = json.loads(job['record'])
            reference = record.get('payload', {}).get('is_referenced_by')
            # Older detail-only meetingId dependencies were not checkpointed.
            # Conservatively refresh unreferenced acknowledged documents if any
            # parent changed rather than silently missing those dependencies.
            if (reference in parents or (not reference and parents)) and record['op'] != 'delete':
                seen = self.db.execute('SELECT disposition FROM refresh_seen WHERE run_id=? AND generation=? AND entity_id=?', (*args, job['entity_id'])).fetchone()
                if seen and seen[0] == 'unchanged' and job['status'] == 'indexed':
                    self.queue_refresh(run, record, job)
                    self.db.execute("UPDATE refresh_seen SET disposition='parent_changed' WHERE run_id=? AND generation=? AND entity_id=?", (*args, job['entity_id']))
        self.db.execute("UPDATE runs SET refresh_phase='apply' WHERE id=?", (run['id'],))

    def archive_vector(self, run, job):
        """Durably preserve previous point BEFORE an upsert/delete. Crash replay
        must not replace this backup with the already refreshed point."""
        if not job.get('refresh_generation') or not job.get('has_vector'):
            return
        path = self.state / 'vector-history' / run['id'] / str(job['refresh_generation']) / (point_id(job['entity_id']) + '.json.gz')
        if path.exists():
            return
        result = self.http.json(self.collection_url(run['collection']) + '/points', 'POST',
            {'ids': [point_id(job['entity_id'])], 'with_payload': True, 'with_vector': True})
        points = result.get('result')
        if (not isinstance(points, list) or len(points) != 1 or points[0].get('id') != point_id(job['entity_id'])
                or len(points[0].get('vector', [])) != DIMENSIONS):
            raise IngestError('cannot_archive_previous_vector', 'qdrant')
        path.parent.mkdir(parents=True, exist_ok=True)
        temporary = path.with_suffix('.tmp')
        with open(temporary, 'wb') as handle:
            with gzip.GzipFile(fileobj=handle, mode='wb') as compressed:
                compressed.write(json.dumps(points[0], ensure_ascii=False, allow_nan=False).encode('utf-8'))
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(temporary, path)
        if os.name != 'nt':
            directory = os.open(path.parent, os.O_RDONLY)
            try:
                os.fsync(directory)
            finally:
                os.close(directory)

    def page(self, run, limit):
        query = {'source': SOURCE, 'limit': limit}
        if run['cursor']:
            query['cursor'] = run['cursor']
        try:
            body, headers = self.timed('source', self.http.request, API + '/export/snapshot?' + urllib.parse.urlencode(query))
        except IngestError as error:
            with self.db:
                self.db.execute('UPDATE runs SET last_error=?,updated_at=? WHERE id=?', (error.code, now(), run['id']))
            raise
        try:
            records, nxt, more, changes = parse_page(body, headers, run['cursor'])
            # Snapshot cursors are entity IDs ordered lexicographically. Prevent cycles/backtracking.
            if more and run['cursor'] and nxt <= run['cursor']:
                raise IngestError('nonadvancing_snapshot_cursor', 'pagination')
            if len(records) > limit:
                raise IngestError('snapshot_exceeded_requested_limit', 'pagination')
        except IngestError as e:
            with self.db:
                self.db.execute('INSERT INTO rejected_pages(run_id,cursor,raw,headers,error,created_at) VALUES(?,?,?,?,?,?)',
                                (run['id'], run['cursor'], body, json.dumps(headers), e.code, now()))
                self.db.execute('UPDATE runs SET last_error=?,updated_at=? WHERE id=?', (e.code, now(), run['id']))
            raise
        with self.db:
            page = run['pages'] + 1
            self.db.execute('INSERT INTO pages VALUES(?,?,?,?,?,?)',
                            (run['id'], page, run['cursor'], nxt, body, json.dumps(headers)))
            for record in records:
                if run['refresh_phase'] == 'inventory':
                    self.audit_record(run, record)
                elif record['entity_type'] == 'Document':
                    self.db.execute('''INSERT INTO documents(run_id,entity_id,record,updated_at) VALUES(?,?,?,?)
                        ON CONFLICT(run_id,entity_id) DO UPDATE SET record=excluded.record,status='pending',
                        attempts=0,next_attempt=0,error=NULL,updated_at=excluded.updated_at''',
                                    (run['id'], record['entity_id'], json.dumps(record, ensure_ascii=False), now()))
            self.db.execute('''UPDATE runs SET cursor=?,changes_cursor=COALESCE(changes_cursor,?),pages=?,
                snapshot_complete=?,updated_at=?,last_error=NULL WHERE id=?''',
                             (nxt, changes, page, int(not more), now(), run['id']))
            if run['refresh_phase'] == 'inventory' and not more:
                self.finish_inventory(run)
        if run['refresh_phase'] == 'inventory':
            print(json.dumps({'event': 'refresh_inventory_page', 'generation': run['generation'],
                              'page': page, 'records': len(records), 'inventory_complete': not more}), flush=True)

    def detail(self, entity_id):
        d = self.http.json(API + '/entities/' + urllib.parse.quote(entity_id, safe=''))
        if d.get('entityId') != entity_id or not d.get('entityType'):
            raise IngestError('entity_detail_identity_mismatch', 'entity_detail')
        return d

    def context(self, reference):
        if not reference:
            return None
        if not isinstance(reference, str):
            raise IngestError('unsupported_reference_schema', 'metadata')
        if reference.startswith('organization:'):
            # Actual API: organization:nl:provincie:provincie_limburg returns
            # 404 from /entities. Preserve the exact ID and document detail's
            # display name without fabricating unavailable entity metadata.
            return {'entity_id': reference, 'metadata_status': 'reference_only',
                    'reason': 'organization_not_exposed_by_entity_detail_api'}
        with self.context_lock:
            if reference not in self.context_cache:
                # A short-lived thread-owned read connection avoids sharing the
                # coordinator connection. Keep only 128 references in memory;
                # the durable cache can grow without growing worker RSS forever.
                with contextlib.closing(sqlite3.connect(self.state / 'ingest.sqlite', timeout=30)) as reader:
                    cached = reader.execute('SELECT detail FROM contexts WHERE entity_id=?', (reference,)).fetchone()
                d = json.loads(cached[0]) if cached else self.timed('detail', self.detail, reference)
                self.context_cache[reference] = d
                if not cached:
                    self.context_dirty[reference] = d
                if len(self.context_cache) > 128:
                    self.context_cache.popitem(last=False)
            self.context_cache.move_to_end(reference)
            return self.context_cache[reference]

    def download_text(self, urls, name):
        errors = []
        attachment = getattr(self.local, 'attachment_number', 0)
        self.local.attachment_number = attachment + 1
        if self.pdf and self.local.attachment_number > self.pdf_policy['max_attachments']:
            raise IngestError('pdf_document_attachment_limit', 'attachment')
        for url in dict.fromkeys(filter(None, urls)):
            try:
                data, headers = self.timed('attachment', self.http.request, url,
                    max_bytes=min(self.max_bytes, self.pdf_policy['max_bytes']) if self.pdf else self.max_bytes, attachment=True)
                mime = next((v for k, v in headers.items() if k.lower() == 'content-type'), '').split(';')[0]
                if not data or mime == 'text/html' or data.lstrip()[:30].lower().startswith((b'<!doctype html', b'<html')):
                    raise IngestError('empty_or_html_attachment', 'download')
                if self.pdf:
                    self.local.pdf_delivery['bytes'] += len(data)
                    if self.local.pdf_delivery['bytes'] > self.pdf_policy['max_document_bytes']:
                        raise IngestError('pdf_document_aggregate_limit', 'attachment')
                if self.pdf and (mime.lower().strip() == 'application/pdf' or data.startswith(b'%PDF-')
                        or str(name or '').lower().endswith('.pdf') or urllib.parse.urlsplit(url).path.lower().endswith('.pdf')):
                    try:
                        text, proof = self.timed('tika', self.pdf.extract, data, self.local.run_id, self.local.entity_id,
                            str(attachment), self.local.pdf_delivery, self.http.deadline, self.local.pdf_progress)
                    except Incomplete as error:
                        raise ResumeIncomplete(error.code, 'processing') from None
                    except PdfError as error:
                        # PDF validation/extraction must not silently choose a
                        # different candidate after a rejected original.
                        raise IngestError(error.code, 'extraction') from None
                    return text, {**proof, 'name': name, 'url': url, 'mime_type': mime, 'fallback_errors': errors}
                extracted, _ = self.timed('tika', self.http.request, self.tika, 'PUT', data,
                                                 {'Accept': 'text/plain', 'Content-Type': mime or 'application/octet-stream'},
                                                 max_bytes=self.max_chars * 4)
                text = extracted.decode('utf-8', errors='strict').strip()
                if not text:
                    raise IngestError('empty_tika_text_ocr_may_be_required', 'tika')
                if len(text) > self.max_chars:
                    raise IngestError('document_character_budget_exceeded', 'tika')
                return text, {'name': name, 'method': 'tika', 'url': url, 'mime_type': mime,
                              'bytes': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
                              'characters': len(text), 'fallback_errors': errors}
            except UnicodeError:
                errors.append({'code': 'invalid_utf8_tika_response', 'stage': 'tika'})
            except IngestError as e:
                if self.pdf and e.code == 'execution_time_budget_exceeded':
                    raise ResumeIncomplete('pdf_resume_time_budget', 'processing') from None
                if isinstance(e, ResumeIncomplete) or e.code.startswith('pdf_'):
                    raise
                errors.append({'code': e.code, 'stage': e.stage})
        raise IngestError('all_attachment_candidates_failed', 'attachment', errors)

    def content(self, record, detail):
        p = record['payload']
        name = p.get('file_name') or detail.get('title') or record['entity_id']
        media = p.get('media_urls', [])
        if not isinstance(media, list) or any(not isinstance(m, dict) or not isinstance(m.get('url'), str) for m in media):
            raise IngestError('unsupported_media_urls_schema', 'attachment')
        markdown = detail.get('markdownText') or detail.get('markdown_text')
        if markdown is not None and not isinstance(markdown, str):
            raise IngestError('invalid_markdown_schema', 'extraction')
        parts, evidence = [], []
        if markdown and markdown.strip():
            parts.append(markdown.strip())
            evidence.append({'name': name, 'method': 'source_markdown', 'characters': len(parts[0])})
        else:
            # Multiple media entries are distinct required attachments, not a
            # fallback list that would silently discard all but the first.
            urls = ([media[0]['url'], media[0].get('original_url')] if media else [])
            urls += [detail.get('downloadUrl'), detail.get('pdfUrl'), p.get('original_url')]
            text, extraction = self.download_text(urls, name)
            parts.append(text)
            evidence.append(extraction)
        # In the actual Limburg schema each snapshot Document IS an attachment;
        # these optional arrays support additional attachments if the API adds them.
        attachments = list(media[1:])
        for parent in (p, detail):
            if 'attachments' in parent:
                if not isinstance(parent['attachments'], list):
                    raise IngestError('unsupported_attachments_schema', 'attachment')
                attachments.extend(parent['attachments'])
        seen = {u for u in [detail.get('downloadUrl'), detail.get('pdfUrl'), p.get('original_url')]
                + ([media[0]['url'], media[0].get('original_url')] if media else []) if u}
        for a in attachments:
            if not isinstance(a, dict):
                raise IngestError('unsupported_attachment_schema', 'attachment')
            urls = [a.get('url'), a.get('downloadUrl'), a.get('download_url'), a.get('original_url')]
            key = next(filter(None, urls), None)
            if not key:
                raise IngestError('attachment_without_download_url', 'attachment')
            if key in seen:
                continue
            seen.add(key)
            text, extraction = self.download_text(urls, a.get('name') or a.get('file_name'))
            parts.append(text)
            evidence.append(extraction)
        text = '\n\n'.join(parts)
        if len(text) > self.max_chars:
            raise IngestError('document_character_budget_exceeded', 'extraction')
        return text, evidence

    def embed(self, text, title, model):
        with self.encoder_lock:
            if self.encoder is None:
                import tiktoken
                self.encoder = tiktoken.get_encoding('cl100k_base')
        # No truncation/chunk-count cap. Non-overlapping token windows ensure every
        # token contributes exactly once. Batches bound memory and provider limits.
        prefix = f'Titel: {title}\nOrganisatie: Limburg\n\nInhoud:\n'
        prefix_tokens = self.encoder.encode(prefix, disallowed_special=())[:512]
        tokens = self.encoder.encode(text, disallowed_special=())
        if not tokens:
            raise IngestError('empty_content', 'embedding')
        summed = [0.0] * DIMENSIONS
        total, count, batches = 0, 0, 0
        for start in range(0, len(tokens), 2000 * 8):
            windows = [tokens[i:i + 2000] for i in range(start, min(start + 16000, len(tokens)), 2000)]
            result = self.http.json(self.litellm + '/embeddings', 'POST',
                                    {'model': model, 'input': [prefix_tokens + w for w in windows], 'dimensions': DIMENSIONS},
                                    {'Authorization': 'Bearer ' + os.getenv('LITELLM_API_KEY', '')})
            rows = result.get('data')
            if not isinstance(rows, list) or len(rows) != len(windows):
                raise IngestError('embedding_batch_cardinality_mismatch', 'embedding')
            indexed = {}
            for row in rows:
                if not isinstance(row, dict) or type(row.get('index')) is not int or row['index'] in indexed:
                    raise IngestError('invalid_embedding_indices', 'embedding')
                indexed[row['index']] = row.get('embedding')
            if set(indexed) != set(range(len(windows))):
                raise IngestError('missing_embedding_index', 'embedding')
            for i, window in enumerate(windows):
                v = indexed[i]
                if (not isinstance(v, list) or len(v) != DIMENSIONS
                        or any(type(x) not in (int, float) or not math.isfinite(x) for x in v)):
                    raise IngestError('invalid_embedding_vector', 'embedding')
                weight = len(window)
                for dimension in range(DIMENSIONS):
                    summed[dimension] += v[dimension] * weight
                total += weight
                count += 1
            batches += 1
        norm = math.sqrt(sum((x / total) ** 2 for x in summed))
        if not math.isfinite(norm) or norm == 0:
            raise IngestError('zero_or_invalid_pooled_vector', 'embedding')
        return [x / total / norm for x in summed], {'chunk_count': count, 'embedding_batch_count': batches,
                                                   'embedding_tokens': total, 'pooling': 'token_weighted_mean_l2',
                                                   'embedding_model': model, 'embedding_dimensions': DIMENSIONS}

    def process(self, run, job):
        record = json.loads(job['record'])
        url = self.collection_url(run['collection']) + '/points'
        if record['op'] == 'delete':
            self.archive_vector(run, job)
            ack = self.timed('upsert', self.http.json, url + '/delete?wait=true', 'POST', {'points': [point_id(record['entity_id'])]})
            if ack.get('status') != 'ok' or ack.get('result', {}).get('status') != 'completed':
                raise IngestError('qdrant_delete_not_completed', 'qdrant')
            return 'deleted'
        detail = self.timed('detail', self.detail, record['entity_id'])
        if detail['entityType'] != 'Document':
            raise IngestError('entity_is_not_document', 'entity_detail')
        p = record['payload']
        reference = p.get('is_referenced_by') or detail.get('meetingId')
        context = self.context(reference)
        text, extraction = self.content(record, detail)
        title = detail.get('title') or p.get('name') or record['entity_id']
        links = public_links(record['entity_id'], reference, p.get('original_url'), p.get('public_url'), config=self.preview_config)
        preview_context = None
        # An agenda viewer is usable, but the report viewer is preferred when the portal has one.
        agenda_fallback = dict(links) if '/agenda/document/' in (links['public_url'] or '').lower() else None
        if (not links['public_url'] or agenda_fallback) and self.preview_config.enabled:
            from preview_links import document_uuid, preview_url, matches_source
            links['preview_status'] = 'lookup_failed'
            try:
                if self.preview_resolver is not None and matches_source(record['entity_id'], self.preview_config):
                    preview_context, status = self.preview_resolver.resolve(record['entity_id'], title)
                    viewer = preview_url(preview_context, self.preview_config)
                    if viewer and preview_context['document_id'] == document_uuid(record['entity_id']):
                        links.update(public_url=viewer, original_url=viewer, preview_status='resolved')
                    else:
                        preview_context = None
                        links['preview_status'] = 'unresolved' if status == 'unresolved' else 'lookup_failed'
            except Exception:
                preview_context = None
            if agenda_fallback and '/reports/document/' not in (links['public_url'] or '').lower():
                links, preview_context = agenda_fallback, None
        # Resolve before embeddings/upsert; source payload/reference stays exact.
        vector, stats = self.timed('embedding', self.embed, text, title, run['model'])
        payload = {
            'source_id': record['entity_id'], 'source_key': SOURCE, 'entity_type': 'Document',
            'title': title, 'organization': detail.get('organization') or p.get('organization'),
            'date': detail.get('sortDate') or p.get('last_discussed_at') or p.get('date_modified'),
            'meeting_id': detail.get('meetingId'), 'download_url': detail.get('downloadUrl'),
            'pdf_url': detail.get('pdfUrl'), 'file_name': p.get('file_name'),
            'classification': p.get('classification', []), 'last_discussed_at': p.get('last_discussed_at'),
            'referenced_by': reference, 'derived_content': p.get('derived_content', {}),
            'media_urls': p.get('media_urls', []), 'source_payload': p,
            'source_record': record, 'entity_detail': detail, 'reference_detail': context,
            'supplier': record.get('supplier'), 'commit_id': record.get('commit_id'),
            'content_hash': record.get('content_hash'), 'source_sequence': record.get('seq'),
            'source_operation': record.get('op'), 'source_time': record.get('time'),
            'schema_version': record.get('schema_version'), 'content_preview': text[:3000],
            'full_text': text, 'document_characters': len(text), 'text_truncated': False,
            'extraction': extraction, 'ingest_run_id': run['id'], 'indexed_at': now(), **stats,
            **links, 'preview_context': preview_context,
            'report_id': preview_context['context_id'] if preview_context and preview_context['kind'] == 'report' else None,
        }
        self.archive_vector(run, job)
        ack = self.timed('upsert', self.http.json, url + '?wait=true', 'PUT', {'points': [{'id': point_id(record['entity_id']),
                                                                 'vector': vector, 'payload': payload}]})
        if ack.get('status') != 'ok' or ack.get('result', {}).get('status') != 'completed':
            raise IngestError('qdrant_upsert_not_completed', 'qdrant')
        # Transfer only safe metadata to the coordinator, never extracted text.
        from catalog import safe_payload
        self.local.catalog_payload = safe_payload(payload)
        return 'indexed'

    def task(self, run, job):
        self.local.timings = {}
        self.local.catalog_payload = None
        self.local.run_id, self.local.entity_id = run['id'], job['entity_id']
        self.local.attachment_number = 0
        self.local.pdf_delivery = {'calls': 0, 'bytes': 0, 'pages': 0}
        self.local.pdf_progress = {}
        start = time.perf_counter()
        try:
            outcome = self.process(run, job)
            return outcome, None, self.local.timings, time.perf_counter() - start, self.local.catalog_payload, self.local.pdf_progress
        except Exception as error:
            e = error if isinstance(error, IngestError) else IngestError('unexpected_' + type(error).__name__, 'worker')
            if self.pdf and e.code == 'execution_time_budget_exceeded':
                e = ResumeIncomplete('pdf_resume_time_budget', 'processing')
            return None, e, self.local.timings, time.perf_counter() - start, None, self.local.pdf_progress
        finally:
            del self.local.timings
            del self.local.catalog_payload
            for key in ('run_id', 'entity_id', 'attachment_number', 'pdf_delivery', 'pdf_progress'):
                delattr(self.local, key)

    def persist_task(self, run_id, job, future):
        result = future.result()
        outcome, error, timings, elapsed = result[:4]
        payload = result[4] if len(result) > 4 else None
        progress = result[5] if len(result) > 5 else {}
        with self.db:
            if error is None:
                self.db.execute('UPDATE documents SET status=?,has_vector=?,error=NULL,evidence=NULL,updated_at=? WHERE run_id=? AND entity_id=?',
                                 (outcome, int(outcome == 'indexed'), now(), run_id, job['entity_id']))
                from catalog import Catalog, scope_key
                if self.catalog is None:
                    self.catalog = Catalog(self.state / 'metadata-catalog.sqlite')
                run = self.run_info(run_id)
                scope = scope_key(run['collection'], run_id, run['source'])
                self.catalog.update(scope, job['entity_id'], payload if outcome == 'indexed' else None)
            elif isinstance(error, ResumeIncomplete):
                outcome = 'pending'
                self.db.execute('''UPDATE documents SET status='pending',attempts=MAX(0,attempts-1),
                    resumable_claim=0,error=NULL,evidence=NULL,next_attempt=0,updated_at=? WHERE run_id=? AND entity_id=?''',
                    (now(), run_id, job['entity_id']))
                self.execution_stop = ('processing', 'page_budget' if 'page_budget' in error.code else 'time_budget')
            else:
                attempts = job['attempts'] + 1
                outcome = 'dead_letter' if attempts >= bounded_setting('OBV_JOB_MAX_ATTEMPTS', 3, 1, 10) else 'retry'
                self.db.execute('UPDATE documents SET status=?,error=?,evidence=?,next_attempt=?,updated_at=? WHERE run_id=? AND entity_id=?',
                                (outcome, json.dumps({'code': error.code, 'stage': error.stage}), json.dumps(error.evidence),
                                 time.time() + min(3600, 60 * 2 ** (attempts - 1)), now(), run_id, job['entity_id']))
            self.db.execute('UPDATE runs SET updated_at=? WHERE id=?', (now(), run_id))
            from observation import persist
            persist(self, job, 'incomplete' if isinstance(error, ResumeIncomplete) else outcome,
                    error, elapsed, progress)
        self.execution_processed = getattr(self, 'execution_processed', 0) + 1
        print(json.dumps({'entity_id': job['entity_id'], 'outcome': outcome,
                          'elapsed_seconds': elapsed, 'timings_seconds': timings}), flush=True)

    def performance_snapshot(self):
        if not hasattr(self, 'execution_started'):
            return None
        elapsed = max(time.perf_counter() - self.execution_started, 1e-9)
        return {'workers': self.execution_workers, 'elapsed_seconds': elapsed,
                'peak_inflight': self.execution_peak,
                'documents_per_second': self.execution_processed / elapsed, 'stages': self.metrics}

    def execute(self, run_id, max_documents=5, max_pages=5, page_size=20, approve=False, workers=None,
                inventory_seconds=300, processing_seconds=1800):
        from observation import begin, finish
        owns_session = not getattr(self, 'session_id', None)
        result, error = None, None
        self.http.deadline = None
        if owns_session:
            self.run_info(run_id)
            begin(self, str(uuid.uuid4()), run_id, now())
        try:
            result = self._execute(run_id, max_documents, max_pages, page_size, approve, workers,
                                   inventory_seconds, processing_seconds)
            return result
        except BaseException as exc:
            error = exc
            raise
        finally:
            self.http.deadline = None
            if owns_session:
                try:
                    session = finish(self, result, error=error)
                    if result is not None:
                        result['session'] = session
                finally:
                    self.session_id = None

    def _execute(self, run_id, max_documents, max_pages, page_size, approve, workers,
                 inventory_seconds, processing_seconds):
        workers = int(os.getenv('OBV_WORKERS', '2')) if workers is None else workers
        if not 1 <= workers <= 4:
            raise IngestError('workers_must_be_between_1_and_4')
        if (max_documents > 10 or max_pages > 10) and not approve:
            raise IngestError('large_run_requires_approve_full_run')
        if (not 1 <= page_size <= 100 or not 1 <= max_documents <= 10000 or not 1 <= max_pages <= 2000
                or not 1 <= inventory_seconds <= 3600 or not 1 <= processing_seconds <= 21600):
            raise IngestError('invalid_execution_bounds')
        process_during_inventory = bounded_setting('OBV_PROCESS_DURING_INVENTORY', 1, 0, 1)
        start = time.perf_counter()
        self.execution_started, self.execution_workers, self.execution_processed = start, workers, 0
        self.execution_peak = 0
        self.execution_stop = None
        self.metrics = {stage: {'calls': 0, 'seconds': 0.0}
                        for stage in ('source', 'detail', 'attachment', 'tika', 'embedding', 'upsert')}
        run = self.run_info(run_id)
        self.validate_collection(run)
        # Previous process died after claiming work: the kernel lock proves it is
        # no longer running; deterministic Qdrant IDs make replay idempotent.
        from catalog import Catalog, scope_key
        if self.catalog is None:
            self.catalog = Catalog(self.state / 'metadata-catalog.sqlite')
        self.catalog.invalidate(scope_key(run['collection'], run_id, run['source']))
        with self.db:
            # Opt-in pagewise deliveries have durable independent page attempts.
            # A crashed delivery is not an actual document failure. Replay of
            # downstream acknowledgements remains deterministic as before.
            self.db.execute("""UPDATE documents SET status='pending',attempts=MAX(0,attempts-1),resumable_claim=0
                WHERE run_id=? AND status='processing' AND resumable_claim=1""", (run_id,))
            self.db.execute("""UPDATE documents SET status='dead_letter',error=?,updated_at=?
                WHERE run_id=? AND status='processing' AND attempts>=?""",
                (json.dumps({'code': 'crash_attempts_exhausted', 'stage': 'worker'}), now(), run_id,
                 bounded_setting('OBV_JOB_MAX_ATTEMPTS', 3, 1, 10)))
            self.db.execute("UPDATE documents SET status='pending' WHERE run_id=? AND status='processing'", (run_id,))
        processed, fetched, submitted, peak = 0, 0, 0, 0
        # Inventory is bounded by max_pages independently of the document work
        # budget. Unchanged records require no detail/download/embedding calls.
        inventory_deadline = time.monotonic() + inventory_seconds
        self.http.deadline = inventory_deadline
        inventory_error = None
        while not run['snapshot_complete'] and fetched < max_pages and time.monotonic() < inventory_deadline:
            try:
                self.page(run, page_size)
            except IngestError as error:
                # page() already recorded last_error/rejected_pages without
                # advancing the cursor. A rejected page (content/pagination
                # validation) must not also block documents admitted earlier:
                # process the bounded queue, then re-raise this error.
                # Transport/rate-limit failures still stop immediately.
                if not process_during_inventory or error.stage != 'pagination':
                    raise
                inventory_error = error
                break
            fetched += 1
            run = self.run_info(run_id)
        if inventory_error:
            self.execution_stop = ('inventory', 'page_error')
        elif not run['snapshot_complete']:
            self.execution_stop = ('inventory', 'page_budget' if fetched >= max_pages else 'time_budget')
        # A full refresh inventory spans several nights. Documents it already
        # admitted (new/changed/deleted_source) and earlier retry work are
        # independent of the remaining pages, so process them now instead of
        # starving the queue until the terminal parent page. Generation
        # completion below still requires the inventory to have finished.
        # OBV_PROCESS_DURING_INVENTORY=0 restores the inventory-only behaviour.
        if run['refresh_phase'] == 'inventory' and not process_during_inventory:
            result = self.status(run_id)
            result.update({'session_pages': fetched, 'session_processed': 0, 'performance': self.performance_snapshot()})
            return result
        outstanding = {}
        processing_deadline = time.monotonic() + processing_seconds
        self.http.deadline = processing_deadline
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers, thread_name_prefix='obv') as pool:
            try:
                while submitted < max_documents or outstanding:
                    if time.monotonic() >= processing_deadline:
                        # Admission deadline: drain the bounded in-flight set.
                        self.execution_stop = ('processing', 'time_budget')
                        submitted = max_documents
                    # Drain acknowledgements before fetching another page. At most
                    # workers jobs are claimed/inflight; no unbounded executor queue.
                    for future in list(outstanding):
                        if future.done():
                            self.persist_task(run_id, outstanding[future], future)
                            if self.execution_stop and self.execution_stop[0] == 'processing':
                                submitted = max_documents
                            del outstanding[future]
                            processed += 1
                    self.flush_contexts()
                    if submitted >= max_documents or len(outstanding) >= workers:
                        if outstanding:
                            concurrent.futures.wait(outstanding, return_when=concurrent.futures.FIRST_COMPLETED)
                        elif submitted >= max_documents:
                            break
                        continue
                    job = self.db.execute("""SELECT * FROM documents WHERE run_id=? AND status IN ('pending','retry')
                        AND next_attempt<=? ORDER BY updated_at,entity_id LIMIT 1""", (run_id, time.time())).fetchone()
                    if job:
                        job = dict(job)
                        with self.db:
                            self.db.execute("UPDATE documents SET status='processing',attempts=attempts+1,resumable_claim=?,updated_at=? WHERE run_id=? AND entity_id=?",
                                            (int(self.pdf is not None), now(), run_id, job['entity_id']))
                            from observation import claim_attempt
                            claim_attempt(self, job)
                        outstanding[pool.submit(self.task, run, job)] = job
                        submitted += 1
                        peak = max(peak, len(outstanding))
                        self.execution_peak = peak
                        continue
                    run = self.run_info(run_id)
                    if outstanding:
                        concurrent.futures.wait(outstanding, return_when=concurrent.futures.FIRST_COMPLETED)
                    else:
                        break
            finally:
                # A page/rate/validation error must not discard successful sibling
                # tasks. Stop scheduling, wait for the bounded set, persist every
                # outcome, then propagate the original coordinator exception.
                pool.shutdown(wait=True)
                for future, job in list(outstanding.items()):
                    self.persist_task(run_id, job, future)
                    del outstanding[future]
                    processed += 1
                self.flush_contexts()
        result = self.status(run_id)
        if submitted >= max_documents and not self.execution_stop and any(result['runs'][0]['counts'].get(s, 0) for s in ('pending', 'processing', 'retry')):
            self.execution_stop = ('processing', 'document_budget')
        run = self.run_info(run_id)
        if (run['generation'] and run['refresh_phase'] == 'apply'
                and not any(result['runs'][0]['counts'].get(s, 0) for s in ('pending', 'processing', 'retry'))):
            with self.db:
                self.db.execute("UPDATE runs SET refresh_phase='complete' WHERE id=?", (run_id,))
            result = self.status(run_id)
        elapsed = time.perf_counter() - start
        result.update({'session_processed': processed, 'session_pages': fetched,
                       'performance': {'workers': workers, 'peak_inflight': peak, 'elapsed_seconds': elapsed,
                                       'documents_per_second': processed / elapsed, 'stages': self.metrics}})
        if inventory_error:
            # Outcomes above are durably persisted; the run still reports the
            # rejected source page instead of a clean session.
            raise inventory_error
        return result

    def retry(self, run_id, entity_id=None):
        self.run_info(run_id)
        with self.db:
            sql = "UPDATE documents SET status='pending',attempts=0,next_attempt=0 WHERE run_id=? AND status IN ('retry','dead_letter')"
            args = [run_id]
            if entity_id:
                sql += ' AND entity_id=?'
                args.append(entity_id)
            count = self.db.execute(sql, args).rowcount
        return {'requeued': count, 'run_id': run_id}

    def status(self, run_id=None):
        runs = [self.run_info(run_id)] if run_id else [dict(r) for r in self.db.execute('SELECT * FROM runs')]
        for run in runs:
            counts = dict(self.db.execute('SELECT status,count(*) FROM documents WHERE run_id=? GROUP BY status', (run['id'],)))
            run['counts'] = counts
            run['retained_vectors'] = self.db.execute('SELECT count(*) FROM documents WHERE run_id=? AND has_vector=1', (run['id'],)).fetchone()[0]
            if run['generation']:
                audit = self.db.execute('SELECT entity_type,disposition,count(*) FROM refresh_seen WHERE run_id=? AND generation=? GROUP BY entity_type,disposition', (run['id'], run['generation'])).fetchall()
                run['audit'] = {kind: {r[1]: r[2] for r in audit if r[0] == kind} for kind in {r[0] for r in audit}}
                run['refresh_outcomes'] = dict(self.db.execute('SELECT status,count(*) FROM documents WHERE run_id=? AND refresh_generation=? GROUP BY status', (run['id'], run['generation'])))
            run['complete'] = bool(run['snapshot_complete'] and not any(counts.get(s, 0) for s in ('pending', 'processing', 'retry', 'dead_letter')))
            if run.get('audit', {}).get('Document', {}).get('missing_retained'):
                run['complete'] = False
            run['coverage'] = 'unknown'
            run['corpus_complete'] = None if run['complete'] else False
            run['failures'] = [dict(r) for r in self.db.execute("SELECT entity_id,status,attempts,error,evidence FROM documents WHERE run_id=? AND status IN ('retry','dead_letter') LIMIT 20", (run['id'],))]
        return {'runs': runs}

    def failures(self, run_id, limit=100, offset=0):
        self.run_info(run_id)
        if not 1 <= limit <= 1000 or offset < 0:
            raise IngestError('invalid_failure_listing_bounds')
        rows = self.db.execute("""SELECT entity_id,status,attempts,error,evidence,next_attempt,updated_at
            FROM documents WHERE run_id=? AND status IN ('retry','dead_letter')
            ORDER BY entity_id LIMIT ? OFFSET ?""", (run_id, limit, offset))
        return {'run_id': run_id, 'limit': limit, 'offset': offset, 'failures': [dict(r) for r in rows]}

    def verify(self, run_id, sample_size=10, query=None):
        """Read-only count and bounded payload/vector verification. Never switches aliases."""
        if not 1 <= sample_size <= 100:
            raise IngestError('invalid_verification_sample_size')
        run = self.run_info(run_id)
        self.validate_collection(run)
        url = self.collection_url(run['collection']) + '/points'
        count = self.http.json(url + '/count', 'POST', {'exact': True,
                              'filter': {'must': [{'key': 'ingest_run_id', 'match': {'value': run_id}}]}})
        actual = count.get('result', {}).get('count')
        indexed = self.db.execute("SELECT count(*) FROM documents WHERE run_id=? AND status='indexed'", (run_id,)).fetchone()[0]
        # Compare with every checkpoint that owns a point (has_vector), not only
        # 'indexed': during a refresh, queued documents retain their previous
        # vector until reprocessed, and deletes clear has_vector on acknowledgement.
        expected = self.db.execute('SELECT count(*) FROM documents WHERE run_id=? AND has_vector=1', (run_id,)).fetchone()[0]
        if actual != expected:
            raise IngestError('qdrant_and_checkpoint_count_mismatch', 'verification')
        jobs = self.db.execute("SELECT entity_id,record FROM documents WHERE run_id=? AND status='indexed' ORDER BY entity_id LIMIT ?",
                               (run_id, sample_size)).fetchall()
        ids = [point_id(j['entity_id']) for j in jobs]
        points = self.http.json(url, 'POST', {'ids': ids, 'with_payload': True, 'with_vector': True}).get('result', []) if ids else []
        if not isinstance(points, list) or len(points) != len(jobs):
            raise IngestError('verification_missing_points', 'verification')
        by_id = {p.get('id'): p for p in points}
        samples = []
        for job in jobs:
            point = by_id.get(point_id(job['entity_id']), {})
            p, v = point.get('payload', {}), point.get('vector', [])
            if (p.get('source_record') != json.loads(job['record']) or p.get('source_id') != job['entity_id']
                    or p.get('source_payload') != json.loads(job['record'])['payload']
                    or p.get('entity_detail', {}).get('entityId') != job['entity_id']
                    or not p.get('full_text') or p.get('document_characters') != len(p['full_text'])
                    or p.get('text_truncated') is not False or not p.get('extraction')
                    or len(v) != DIMENSIONS or any(not math.isfinite(x) for x in v)
                    or abs(sum(x*x for x in v) - 1) > 0.001):
                raise IngestError('verification_payload_or_vector_mismatch', 'verification')
            samples.append({'entity_id': job['entity_id'], 'characters': p['document_characters'],
                            'methods': [e['method'] for e in p['extraction']], 'chunks': p['chunk_count'],
                            'dimensions': len(v), 'metadata_exact': True})
        result = {'run_id': run_id, 'collection': run['collection'], 'qdrant_count': actual,
                  'checkpoint_indexed': indexed, 'checkpoint_vectors': expected, 'samples': samples}
        if query:
            vector, _ = self.embed(query, 'Verification query', run['model'])
            hits = self.http.json(url + '/query', 'POST', {'query': vector, 'limit': 5, 'with_payload': ['source_id', 'title']})
            result['query_hits'] = [{'entity_id': p['payload'].get('source_id'), 'score': p['score']}
                                    for p in hits.get('result', {}).get('points', [])]
            if not result['query_hits'] and expected:
                raise IngestError('verification_query_returned_no_results', 'verification')
        return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--state-dir', default=os.getenv('OBV_STATE_DIR', '/state'))
    sub = parser.add_subparsers(dest='command', required=True)
    fresh = sub.add_parser('fresh', help='create new isolated collection; does NOT ingest')
    fresh.add_argument('--run-id', required=True)
    fresh.add_argument('--collection', required=True)
    run = sub.add_parser('run', help='bounded processing; same command resumes')
    run.add_argument('--run-id', required=True)
    run.add_argument('--max-documents', type=int, default=5)
    run.add_argument('--max-pages', type=int, default=5)
    run.add_argument('--page-size', type=int, default=20)
    run.add_argument('--workers', type=int, help='1..4 document pipelines; default OBV_WORKERS or 2')
    run.add_argument('--inventory-seconds', type=int, default=300)
    run.add_argument('--processing-seconds', type=int, default=1800)
    run.add_argument('--approve-full-run', action='store_true')
    refresh = sub.add_parser('refresh', help='start all-entity inventory generation in existing run; use run to process/resume')
    refresh.add_argument('--run-id', required=True)
    refresh.add_argument('--approve-full-run', action='store_true')
    refresh.add_argument('--retry-size-failures-once', action='store_true')
    status = sub.add_parser('status')
    status.add_argument('--run-id')
    retry = sub.add_parser('retry', help='requeue failures, without processing them')
    retry.add_argument('--run-id', required=True)
    retry.add_argument('--entity-id')
    failures = sub.add_parser('failures', help='read-only paginated retry/dead-letter listing')
    failures.add_argument('--run-id', required=True)
    failures.add_argument('--limit', type=int, default=100)
    failures.add_argument('--offset', type=int, default=0)
    verify = sub.add_parser('verify', help='read-only count and bounded complete metadata/vector check')
    verify.add_argument('--run-id', required=True)
    verify.add_argument('--sample-size', type=int, default=10)
    verify.add_argument('--query', help='optional small embedding + Qdrant retrieval smoke check')
    args = parser.parse_args()
    try:
        # status can run concurrently. Every mutation uses one global kernel lock.
        guard = contextlib.nullcontext() if args.command in ('status', 'failures', 'verify') else lock(Path(args.state_dir))
        with guard:
            w = Worker(args.state_dir)
            completed = False
            try:
                if args.command == 'fresh':
                    result = w.fresh(args.run_id, args.collection)
                elif args.command == 'run':
                    result = w.execute(args.run_id, args.max_documents, args.max_pages, args.page_size, args.approve_full_run, args.workers,
                                       args.inventory_seconds, args.processing_seconds)
                elif args.command == 'refresh':
                    result = w.refresh(args.run_id, args.approve_full_run, args.retry_size_failures_once)
                elif args.command == 'retry':
                    result = w.retry(args.run_id, args.entity_id)
                elif args.command == 'failures':
                    result = w.failures(args.run_id, args.limit, args.offset)
                elif args.command == 'verify':
                    result = w.verify(args.run_id, args.sample_size, args.query)
                else:
                    result = w.status(args.run_id)
                completed = True
                print(json.dumps(result, ensure_ascii=False, indent=2))
            finally:
                if w.catalog is not None:
                    from catalog import scope_key
                    # Publish after the coordinator checkpoint transaction.
                    if completed:
                        for row in w.db.execute('SELECT * FROM runs'):
                            run = dict(row)
                            expected = w.db.execute('SELECT COUNT(*) FROM documents WHERE run_id=? AND has_vector=1', (run['id'],)).fetchone()[0]
                            uncertain = w.db.execute("SELECT COUNT(*) FROM documents WHERE run_id=? AND has_vector=1 AND status NOT IN ('indexed','deleted') AND (error IS NULL OR COALESCE(json_extract(error,'$.stage'),'worker') IN ('qdrant','upsert','worker','catalog'))", (run['id'],)).fetchone()[0]
                            revision = hashlib.sha256(json.dumps(run, sort_keys=True).encode()).hexdigest()
                            if not uncertain:
                                w.catalog.publish(scope_key(run['collection'], run['id'], run['source']), revision, expected)
                    w.catalog.close()
                w.db.close()
    except IngestError as error:
        print(json.dumps({'error': error.code, 'stage': error.stage}), file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
