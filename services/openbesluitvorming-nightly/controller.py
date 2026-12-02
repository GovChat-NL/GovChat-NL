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
            rows = [dict(row) for row in db.execute('''SELECT source,day,status,started_at,ended_at,
                substr(summary,1,65536) AS summary,observation_id FROM jobs
                ORDER BY started_at DESC,source,day LIMIT ? OFFSET ?''', (limit + 1, offset))]
        return {'jobs': [sanitize(row, observed_session(state, row['observation_id'])
                                  if row['status'] in ('running', 'interrupted', 'error') else None) for row in rows[:limit]],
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
        if source not in ('topdesk', 'openbesluitvorming') or not owner or len(owner) > 128:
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
        result['counts'] = dict(db.execute('SELECT status,count(*) FROM documents WHERE run_id=? GROUP BY status', (RUN_ID,)))
        return result


def run_worker(ledger, claim, state):
    from worker import Worker, lock
    summary = {}
    status = 'error'
    try:
        # Held across refresh AND processing, not just each separate CLI command.
        with lock(Path(state)):
            before = checkpoint(state)
            worker = Worker(state)
            completed_call = False
            result = None
            try:
                from observation import begin
                session_id = str(uuid.uuid4())
                ledger.observe(claim, session_id)
                begin(worker, session_id, RUN_ID, dt.datetime.now(dt.timezone.utc).isoformat())
                settled = not any(before['counts'].get(s, 0) for s in ('pending', 'processing', 'retry'))
                if before['snapshot_complete'] and settled and before['refresh_phase'] not in ('inventory', 'apply'):
                    worker.refresh(RUN_ID, approve=True)
                # Bounded pages/concurrency. One session drains today's inventory;
                # any unfinished retry queue resumes at the next nightly start.
                result = worker.execute(RUN_ID, 1000000, 100000, 100, True,
                                        int(os.getenv('OBV_WORKERS', '2')))
                completed_call = True
                run = result['runs'][0]
                summary = {key: run.get(key) for key in ('id', 'collection', 'generation', 'refresh_phase', 'snapshot_complete', 'counts', 'complete', 'audit')}
                unfinished = not run['snapshot_complete'] or any(run['counts'].get(s, 0) for s in ('pending', 'processing', 'retry'))
                status = 'incomplete' if unfinished else 'success'
                # `success` means session ended, NOT complete corpus coverage.
            finally:
                try:
                    from observation import finish
                    summary['session'] = finish(worker, result)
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
        summary['error_type'] = type(exc).__name__
    ledger.finish('openbesluitvorming', claim['day'], claim['owner'], status, summary)
    print(json.dumps({'event': 'nightly_finished', 'source': 'openbesluitvorming', 'status': status, 'summary': summary}), flush=True)


class Handler(BaseHTTPRequestHandler):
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
        if not self.authorized():
            return self.reply(401, {'error': 'unauthorized'})
        try:
            length = int(self.headers.get('Content-Length', '0'))
            if not 0 < length <= 2048:
                return self.reply(400, {'error': 'invalid_body_size'})
            body = json.loads(self.rfile.read(length))
            if self.path in ('/claim/topdesk', '/start/openbesluitvorming'):
                if set(body) != {'owner'}:
                    raise ValueError('only_owner_is_accepted')
                source = self.path.rsplit('/', 1)[1]
                if source == 'openbesluitvorming':
                    checkpoint(self.server.state)
                claim = self.server.ledger.claim(source, str(body['owner']), dt.datetime.now(dt.timezone.utc))
                if claim['claimed'] and source == 'openbesluitvorming':
                    threading.Thread(target=run_worker, args=(self.server.ledger, claim, self.server.state), daemon=True).start()
                return self.reply(200, claim)
            if self.path == '/finish/topdesk':
                if set(body) != {'day', 'owner', 'status'}:
                    raise ValueError('invalid_finish_body')
                return self.reply(200, self.server.ledger.finish('topdesk', body['day'], body['owner'], body['status']))
            self.reply(404, {'error': 'not_found'})
        except (ValueError, TypeError, KeyError) as exc:
            self.reply(400, {'error': str(exc)})
        except Exception as exc:
            self.reply(500, {'error': type(exc).__name__})


def main():
    token = Path(os.environ['NIGHTLY_TOKEN_FILE']).read_text().strip()
    if len(token) < 32:
        raise ValueError('token_too_short')
    ledger = Ledger('/jobs/nightly.sqlite')
    checkpoint('/state')
    ledger.recover_worker()
    server = ThreadingHTTPServer(('0.0.0.0', 8091), Handler)
    server.token, server.ledger, server.state = token, ledger, '/state'
    history_file = os.getenv('NIGHTLY_HISTORY_TOKEN_FILE')
    server.history_token = Path(history_file).read_text().strip() if history_file else ''
    if history_file and (len(server.history_token) < 32 or hmac.compare_digest(server.history_token, token)):
        raise ValueError('history_token_must_be_distinct_and_at_least_32_characters')
    server.history_lock, server.history_window, server.history_requests = threading.Lock(), time.monotonic(), 0
    server.serve_forever()


if __name__ == '__main__':
    main()
