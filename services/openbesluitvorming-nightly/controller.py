"""Internal n8n dispatcher. No autonomous scheduler, public ingress or shell API."""
import contextlib
import datetime as dt
import hashlib
import hmac
import json
import os
from pathlib import Path
import sqlite3
import threading
import time
import uuid
from urllib.parse import urlsplit, parse_qs
from history import sanitize, observed_session
import topdesk_journal as topdesk
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from zoneinfo import ZoneInfo

ZONE = ZoneInfo('Europe/Amsterdam')
RUN_ID = 'limburg-full-20261111'
COLLECTION = 'limburg_full_20261111'
SOURCE = 'provincie_limburg'


def due(instant):
    local = instant.astimezone(ZONE)
    if local.hour == 2:
        return True
    # Only the spring-forward date permits 03:00; never a normal-day catch-up.
    two = dt.datetime.combine(local.date(), dt.time(2), ZONE)
    missing_two = two.astimezone(dt.timezone.utc).astimezone(ZONE).hour != 2
    return local.hour == 3 and missing_two


class Ledger:
    def __init__(self, path):
        self.path = str(path)
        with self.connect() as db:
            db.execute('PRAGMA journal_mode=WAL')
            db.execute('''CREATE TABLE IF NOT EXISTS jobs (
                source TEXT NOT NULL, day TEXT NOT NULL, owner TEXT NOT NULL,
                status TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT,
                summary TEXT, PRIMARY KEY(source,day))''')
            if 'observation_id' not in {row[1] for row in db.execute('PRAGMA table_info(jobs)')}:
                db.execute('ALTER TABLE jobs ADD COLUMN observation_id TEXT')
            topdesk.migrate(db)

    def start_topdesk(self, day, owner):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            result = topdesk.start(db, day, owner, dt.datetime.now(dt.timezone.utc).isoformat())
        return result

    def observe_topdesk(self, day, owner, event):
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            result = topdesk.observe(db, day, owner, event)
        return result

    def observe(self, claim, session_id):
        with self.connect() as db:
            changed = db.execute("""UPDATE jobs SET observation_id=? WHERE source='openbesluitvorming'
                AND day=? AND owner=? AND status='running' AND observation_id IS NULL""",
                (session_id, claim['day'], claim['owner'])).rowcount
            if changed != 1:
                raise ValueError('claim_not_owned_or_already_observed')

    def history(self, state, limit=20, offset=0):
        if not 1 <= limit <= 30 or not 0 <= offset <= 10000:
            raise ValueError('invalid_pagination')
        with contextlib.closing(sqlite3.connect(Path(self.path).resolve().as_uri() + '?mode=ro', uri=True, timeout=2)) as db:
            db.row_factory = sqlite3.Row
            db.execute('BEGIN')
            rows = [dict(row) for row in db.execute('''SELECT source,day,status,started_at,ended_at,
                substr(summary,1,65536) AS summary,observation_id FROM jobs
                ORDER BY started_at DESC,source,day LIMIT ? OFFSET ?''', (limit + 1, offset))]
            jobs = []
            for row in rows[:limit]:
                job = sanitize(row, observed_session(state, row['observation_id'])
                               if row['source'] == 'openbesluitvorming' and row['status'] in ('running', 'interrupted', 'error') else None)
                if row['source'] == 'topdesk':
                    session = topdesk.history(db, row['day'])
                    job['session'] = session
                    for key in ('started_at', 'ended_at', 'duration_seconds'):
                        job[key] = session[key] if session else None
                    # TOPdesk never reconciles the corpus, including legacy success.
                    job['corpus'] = {key: None for key in job['corpus']}
                jobs.append(job)
        return {'jobs': jobs,
                'limit': limit, 'offset': offset, 'has_more': len(rows) > limit, 'timezone': 'Europe/Amsterdam'}

    @contextlib.contextmanager
    def connect(self):
        db = sqlite3.connect(self.path, timeout=30)
        db.row_factory = sqlite3.Row
        db.execute('PRAGMA synchronous=FULL')
        try:
            with db:
                yield db
        finally:
            db.close()

    def claim(self, source, owner, instant):
        if source not in ('topdesk', 'openbesluitvorming') or not topdesk.owner_valid(owner):
            raise ValueError('invalid_claim')
        day = instant.astimezone(ZONE).date().isoformat()
        if not due(instant):
            return {'claimed': False, 'reason': 'outside_schedule', 'day': day}
        with self.connect() as db:
            db.execute('BEGIN IMMEDIATE')
            prior = db.execute('SELECT status FROM jobs WHERE source=? AND day=?', (source, day)).fetchone()
            if prior:
                return {'claimed': False, 'reason': 'already_claimed', 'day': day, 'status': prior['status']}
            if db.execute("SELECT 1 FROM jobs WHERE source=? AND status='running'", (source,)).fetchone():
                return {'claimed': False, 'reason': 'previous_run_active', 'day': day}
            db.execute('INSERT INTO jobs(source,day,owner,status,started_at) VALUES(?,?,?,?,?)',
                       (source, day, owner, 'running', instant.isoformat()))
        return {'claimed': True, 'day': day, 'owner': owner, 'source': source}

    def finish(self, source, day, owner, status, summary=None):
        if source == 'topdesk':
            if summary is not None:
                raise ValueError('topdesk_summary_not_accepted')
            with self.connect() as db:
                db.execute('BEGIN IMMEDIATE')
                result = topdesk.finish(db, day, owner, status, dt.datetime.now(dt.timezone.utc).isoformat())
            return result
        if status not in ('success', 'error', 'interrupted', 'incomplete'):
            raise ValueError('invalid_status')
        with self.connect() as db:
            changed = db.execute('''UPDATE jobs SET status=?,ended_at=?,summary=?
                WHERE source=? AND day=? AND owner=? AND status='running' ''',
                (status, dt.datetime.now(dt.timezone.utc).isoformat(), json.dumps(summary), source, day, owner)).rowcount
        if not changed:
            raise ValueError('claim_not_owned_or_already_finished')
        return {'status': status, 'source': source, 'day': day}

    def snapshot(self):
        with self.connect() as db:
            return [dict(row) for row in db.execute('SELECT * FROM jobs ORDER BY started_at DESC LIMIT 30')]

    def fail_dispatch(self, claim):
        """Account only for this unobserved OBV claim; never reclaim or reset."""
        if claim.get('source') != 'openbesluitvorming' or claim.get('claimed') is not True:
            return False
        with self.connect() as db:
            changed = db.execute("""UPDATE jobs SET status='error',ended_at=?,summary=?
                WHERE source='openbesluitvorming' AND day=? AND owner=?
                AND status='running' AND observation_id IS NULL""",
                (dt.datetime.now(dt.timezone.utc).isoformat(),
                 json.dumps({'complete': False, 'error_code': 'worker_dispatch_not_started'}),
                 claim['day'], claim['owner'])).rowcount
        return changed == 1

    def recover_worker(self):
        # This process owns the only OBV background thread. A restart kills it;
        # the worker's kernel lock and SQLite checkpoints make next-day resume safe.
        # TOPdesk stays fail-closed: n8n may still have a live execution.
        with self.connect() as db:
            db.execute("UPDATE jobs SET status='interrupted',ended_at=? WHERE source='openbesluitvorming' AND status='running'",
                       (dt.datetime.now(dt.timezone.utc).isoformat(),))


def checkpoint(state):
    with contextlib.closing(sqlite3.connect(f'file:{state}/ingest.sqlite?mode=ro', uri=True)) as db:
        db.row_factory = sqlite3.Row
        row = db.execute('SELECT * FROM runs WHERE id=?', (RUN_ID,)).fetchone()
        if not row or row['collection'] != COLLECTION or row['source'] != SOURCE or row['model'] != 'govchat-embedding':
            raise ValueError('existing_checkpoint_identity_mismatch')
        result = dict(row)
        # Old checkpoints are read before Worker performs additive migrations.
        result.setdefault('generation', 0)
        result.setdefault('refresh_phase', 'none')
        result['counts'] = dict(db.execute('SELECT status,count(*) FROM documents WHERE run_id=? GROUP BY status', (RUN_ID,)))
        return result


def run_worker(ledger, claim, state, *, before_work=None, host_bounded=False):
    from worker import Worker, lock, bounded_setting

    def setting(name, default, maximum, host_maximum):
        value = bounded_setting(name, default, 1, maximum)
        return min(value, host_maximum) if host_bounded else value

    def execution_settings():
        return (setting('OBV_NIGHTLY_MAX_DOCUMENTS', 500, 10000, 1),
                setting('OBV_NIGHTLY_MAX_PAGES', 500, 2000, 1),
                bounded_setting('OBV_NIGHTLY_PAGE_SIZE', 100, 1, 100),
                setting('OBV_WORKERS', 2, 4, 1),
                bounded_setting('OBV_NIGHTLY_INVENTORY_SECONDS', 300, 1, 3600),
                bounded_setting('OBV_NIGHTLY_PROCESSING_SECONDS', 1800, 1, 21600))

    summary = {}
    status = 'error'
    try:
        # Held across refresh AND processing, not just each separate CLI command.
        with lock(Path(state)):
            if before_work is not None:
                before_work('worker_start')
            # Host limits are validated before any worker/refresh mutation.
            # Standalone retains its existing validation point before execute.
            settings = execution_settings() if host_bounded else None
            before = checkpoint(state)
            worker = Worker(state)
            completed_call = False
            result = None
            session_error = None
            try:
                from observation import begin
                session_id = str(uuid.uuid4())
                ledger.observe(claim, session_id)
                begin(worker, session_id, RUN_ID, dt.datetime.now(dt.timezone.utc).isoformat())
                if before['snapshot_complete'] and before['refresh_phase'] != 'inventory':
                    if before_work is not None:
                        before_work('refresh')
                    worker.refresh(RUN_ID, approve=True)
                # Inventory always has its own budget, before queue processing.
                # Incomplete snapshots resume; complete ones permit fresh discovery
                # even when retry/pending work remains from the previous generation.
                if before_work is not None:
                    before_work('execute')
                documents, pages, page_size, workers, inventory_seconds, processing_seconds = settings or execution_settings()
                result = worker.execute(RUN_ID, documents, pages, page_size, True, workers,
                                        inventory_seconds=inventory_seconds, processing_seconds=processing_seconds)
                completed_call = True
                run = result['runs'][0]
                summary = {key: run.get(key) for key in ('id', 'collection', 'generation', 'refresh_phase', 'snapshot_complete', 'counts', 'complete', 'audit')}
                unfinished = not run['snapshot_complete'] or any(run['counts'].get(s, 0) for s in ('pending', 'processing', 'retry'))
                failed = any(run['counts'].get(s, 0) for s in ('retry', 'dead_letter'))
                # Existing Ledger enum is intentionally unchanged. The durable
                # session carries completed_with_failures for history integration.
                status = 'incomplete' if unfinished or failed or not run.get('complete') else 'success'
            except Exception as exc:
                session_error = exc
                raise
            finally:
                try:
                    from observation import finish
                    summary['session'] = finish(worker, result, error=session_error)
                    if summary['session']:
                        summary['outcome'] = summary['session']['status']
                        summary['complete'] = summary['session']['corpus_complete']
                        if status == 'success' and summary['session']['status'] != 'success':
                            status = 'incomplete'
                finally:
                    try:
                        if worker.catalog is not None:
                            from catalog import scope_key
                            if completed_call:
                                for row in worker.db.execute('SELECT * FROM runs'):
                                    run = dict(row)
                                    expected = worker.db.execute('SELECT COUNT(*) FROM documents WHERE run_id=? AND has_vector=1', (run['id'],)).fetchone()[0]
                                    uncertain = worker.db.execute("SELECT COUNT(*) FROM documents WHERE run_id=? AND has_vector=1 AND status NOT IN ('indexed','deleted') AND (error IS NULL OR COALESCE(json_extract(error,'$.stage'),'worker') IN ('qdrant','upsert','worker','catalog'))", (run['id'],)).fetchone()[0]
                                    revision = hashlib.sha256(json.dumps(run, sort_keys=True).encode()).hexdigest()
                                    if not uncertain:
                                        worker.catalog.publish(scope_key(run['collection'], run['id'], run['source']), revision, expected)
                    finally:
                        try:
                            if worker.catalog is not None:
                                worker.catalog.close()
                        finally:
                            worker.db.close()
    except Exception as exc:
        status = 'error'
        summary['complete'] = False
        summary['error_type'] = type(exc).__name__
    ledger.finish('openbesluitvorming', claim['day'], claim['owner'], status, summary)
    print(json.dumps({'event': 'nightly_finished', 'source': 'openbesluitvorming', 'status': status, 'summary': summary}), flush=True)


def dispatch_worker(ledger, claim, state):
    """Cancel entry on start failure, or preserve an already-entered worker.

    Thread.start failure alone does not prove non-start. This local barrier
    excludes worker execution even when the OS thread enters after cancellation.
    No recovery, historical reconciliation, reset or replay is performed.
    """
    entry_lock = threading.Lock()
    entered = cancelled = False

    def target():
        nonlocal entered
        with entry_lock:
            if cancelled:
                return
            entered = True
        run_worker(ledger, claim, state)

    try:
        threading.Thread(target=target, daemon=True).start()
        return True
    except Exception:
        with entry_lock:
            if entered:
                return False
            cancelled = True
        try:
            ledger.fail_dispatch(claim)
        except Exception:
            # Failed durable accounting preserves the claim conservatively.
            # No private exception text, retry, reset or successful response.
            pass
        return False


class BoundedHTTPServer(ThreadingHTTPServer):
    """Bound accepted sockets/threads; never queue unbounded authenticated work."""
    daemon_threads = True
    request_queue_size = 16

    def __init__(self, *args, **kwargs):
        self.request_slots = threading.BoundedSemaphore(16)
        super().__init__(*args, **kwargs)

    def process_request(self, request, client_address):
        if not self.request_slots.acquire(blocking=False):
            self.shutdown_request(request)
            return
        try:
            super().process_request(request, client_address)
        except BaseException:
            self.request_slots.release()
            raise

    def process_request_thread(self, request, client_address):
        try:
            super().process_request_thread(request, client_address)
        finally:
            self.request_slots.release()


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)

    def log_message(self, *_):
        pass

    def reply(self, code, body):
        data = json.dumps(body).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(data)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(data)

    def authorized(self):
        return hmac.compare_digest(self.headers.get('Authorization', '').encode(), ('Bearer ' + self.server.token).encode())

    def do_GET(self):
        if self.path == '/health':
            return self.reply(200, {'healthy': True})
        if urlsplit(self.path).path == '/history':
            token = getattr(self.server, 'history_token', '')
            if not token or not hmac.compare_digest(self.headers.get('Authorization', '').encode(), ('Bearer ' + token).encode()):
                return self.reply(401, {'error': 'unauthorized'})
            with self.server.history_lock:
                now = time.monotonic()
                if now - self.server.history_window >= 60:
                    self.server.history_window, self.server.history_requests = now, 0
                self.server.history_requests += 1
                if self.server.history_requests > 60:
                    return self.reply(429, {'error': 'rate_limited'})
            try:
                if len(self.path) > 200:
                    raise ValueError('invalid_pagination')
                query = parse_qs(urlsplit(self.path).query, keep_blank_values=True, strict_parsing=True)
                if set(query) - {'limit', 'offset'} or any(len(v) != 1 for v in query.values()):
                    raise ValueError('invalid_pagination')
                limit, offset = int(query.get('limit', ['20'])[0]), int(query.get('offset', ['0'])[0])
                return self.reply(200, self.server.ledger.history(self.server.state, limit, offset))
            except ValueError:
                return self.reply(400, {'error': 'invalid_pagination'})
            except Exception:
                return self.reply(503, {'error': 'history_unavailable'})
        if not self.authorized():
            return self.reply(401, {'error': 'unauthorized'})
        if self.path == '/status':
            return self.reply(200, {'jobs': self.server.ledger.snapshot(), 'checkpoint': checkpoint(self.server.state)})
        if self.path == '/preview':
            now = dt.datetime.now(dt.timezone.utc)
            return self.reply(200, {'due': due(now), 'timezone': 'Europe/Amsterdam',
                                   'local_time': now.astimezone(ZONE).isoformat(),
                                   'checkpoint': checkpoint(self.server.state)})
        self.reply(404, {'error': 'not_found'})

    def do_POST(self):
        self.close_connection = True
        if not self.authorized():
            return self.reply(401, {'error': 'unauthorized'})
        try:
            lengths = self.headers.get_all('Content-Length', [])
            if len(lengths) != 1 or self.headers.get('Transfer-Encoding') is not None or not lengths[0].isascii() or not lengths[0].isdigit():
                raise ValueError('invalid_body')
            length = int(lengths[0])
            if not 0 < length <= 2048:
                return self.reply(400, {'error': 'invalid_body_size'})
            def unique(pairs):
                result = {}
                for key, value in pairs:
                    if key in result:
                        raise ValueError('duplicate_key')
                    result[key] = value
                return result
            def invalid_constant(_):
                raise ValueError('invalid_constant')
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError('invalid_body')
            body = json.loads(raw.decode('utf-8'), object_pairs_hook=unique, parse_constant=invalid_constant)
            if not isinstance(body, dict):
                raise ValueError('invalid_body')
            if self.path in ('/claim/topdesk', '/start/openbesluitvorming'):
                if set(body) != {'owner'}:
                    raise ValueError('only_owner_is_accepted')
                source = self.path.rsplit('/', 1)[1]
                if source == 'openbesluitvorming':
                    checkpoint(self.server.state)
                claim = self.server.ledger.claim(source, body['owner'], dt.datetime.now(dt.timezone.utc))
                if claim['claimed'] and source == 'openbesluitvorming':
                    if not dispatch_worker(self.server.ledger, claim, self.server.state):
                        return self.reply(503, {'error': 'controller_unavailable'})
                return self.reply(200, claim)
            if self.path == '/start/topdesk':
                if set(body) != {'day', 'owner'}:
                    raise ValueError('invalid_start_body')
                return self.reply(200, self.server.ledger.start_topdesk(body['day'], body['owner']))
            if self.path == '/observe/topdesk':
                if set(body) != {'day', 'owner', 'event'}:
                    raise ValueError('invalid_observe_body')
                return self.reply(200, self.server.ledger.observe_topdesk(body['day'], body['owner'], body['event']))
            if self.path == '/finish/topdesk':
                if set(body) != {'day', 'owner', 'status'}:
                    raise ValueError('invalid_finish_body')
                return self.reply(200, self.server.ledger.finish('topdesk', body['day'], body['owner'], body['status']))
            self.reply(404, {'error': 'not_found'})
        except topdesk.Conflict:
            self.reply(409, {'error': 'claim_or_event_conflict'})
        except (ValueError, TypeError, KeyError, RecursionError):
            self.reply(400, {'error': 'invalid_request'})
        except Exception:
            self.reply(503, {'error': 'controller_unavailable'})


def main():
    token = Path(os.environ['NIGHTLY_TOKEN_FILE']).read_text().strip()
    if len(token) < 32:
        raise ValueError('token_too_short')
    ledger = Ledger('/jobs/nightly.sqlite')
    checkpoint('/state')
    ledger.recover_worker()
    server = BoundedHTTPServer(('0.0.0.0', 8091), Handler)
    server.token, server.ledger, server.state = token, ledger, '/state'
    history_file = os.getenv('NIGHTLY_HISTORY_TOKEN_FILE')
    server.history_token = Path(history_file).read_text().strip() if history_file else ''
    if history_file and (len(server.history_token) < 32 or hmac.compare_digest(server.history_token, token)):
        raise ValueError('history_token_must_be_distinct_and_at_least_32_characters')
    server.history_lock, server.history_window, server.history_requests = threading.Lock(), time.monotonic(), 0
    server.serve_forever()


if __name__ == '__main__':
    main()
