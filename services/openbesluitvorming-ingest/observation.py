"""Local session evidence. No records, text, URLs or errors in this journal."""
import json
import datetime
import time
from pdf_pages import PROGRESS

STAGES = {'validation', 'pagination', 'http', 'download', 'attachment', 'tika',
          'extraction', 'embedding', 'qdrant', 'entity_detail', 'metadata',
          'worker', 'catalog', 'locking', 'inventory', 'processing'}
REASONS = {'none', 'transport', 'rate_limited', 'source_unavailable', 'invalid_page',
           'budget_exceeded', 'invalid_response', 'task_failed', 'unexpected',
           'pending_work', 'dead_letter', 'missing_retained', 'bounded', 'interrupted',
           'page_budget', 'document_budget', 'time_budget'}
ENTITY_TYPES = {'Document', 'Meeting', 'Motion', 'Organization'}
DISPOSITIONS = {'new', 'unchanged', 'changed', 'failed_retained', 'deleted_source',
                'retry_size_once', 'missing_retained', 'parent_changed'}


def safe_error(error):
    stage = getattr(error, 'stage', 'worker')
    stage = stage if stage in STAGES else 'worker'
    code = getattr(error, 'code', '')
    reason = ('invalid_page' if stage == 'pagination' else
              'budget_exceeded' if 'budget_exceeded' in code else
              'rate_limited' if code == 'http_429' else
              'source_unavailable' if code in ('http_503', 'http_502', 'http_504') else
              'transport' if code == 'http_transport_failure' else
              'unexpected' if stage == 'worker' else 'task_failed')
    return stage, reason


def initialize(db):
    db.executescript('''CREATE TABLE IF NOT EXISTS ingest_sessions (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, started_at TEXT NOT NULL,
        baseline TEXT NOT NULL, details TEXT);
        CREATE TABLE IF NOT EXISTS ingest_outcomes (
        id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, entity_id TEXT NOT NULL,
        outcome TEXT NOT NULL, retried INTEGER NOT NULL, elapsed REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS ingest_outcomes_session ON ingest_outcomes(session_id);
        CREATE TABLE IF NOT EXISTS ingest_claims (
        id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, entity_id TEXT NOT NULL,
        retried INTEGER NOT NULL, claimed_at TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS ingest_claims_session ON ingest_claims(session_id);''')
    existing = {r[1] for r in db.execute('PRAGMA table_info(ingest_outcomes)')}
    for column in ('stage', 'reason', 'progress'):
        if column not in existing:
            db.execute(f'ALTER TABLE ingest_outcomes ADD COLUMN {column} TEXT')


def audit(db, run_id):
    run = db.execute('SELECT generation FROM runs WHERE id=?', (run_id,)).fetchone()
    rows = db.execute('''SELECT entity_type,disposition,count(*) FROM refresh_seen
        WHERE run_id=? AND generation=? GROUP BY entity_type,disposition''', (run_id, run[0]))
    counts = {}
    for kind, disposition, count in rows:
        key = (kind if kind in ENTITY_TYPES else 'Other') + ':' + (disposition if disposition in DISPOSITIONS else 'other')
        counts[key] = counts.get(key, 0) + count
    return {'generation': run[0], 'counts': counts}


def begin(worker, session_id, run_id, started_at):
    initialize(worker.db)
    # Persist measurement capability at start, including sessions with zero claims.
    # An empty migrated claims table cannot prove that legacy claims were measured.
    details = {'schema_version': 2, 'status': 'running',
               'claim_evidence': 'persisted_session_claims'}
    with worker.db:
        worker.db.execute('INSERT INTO ingest_sessions(id,run_id,started_at,baseline,details) VALUES(?,?,?,?,?)',
                          (session_id, run_id, started_at, json.dumps(audit(worker.db, run_id)), json.dumps(details)))
    worker.session_id = session_id
    worker.session_started = time.monotonic()


def claim_attempt(worker, job):
    if getattr(worker, 'session_id', None):
        worker.db.execute('INSERT INTO ingest_claims(session_id,entity_id,retried,claimed_at) VALUES(?,?,?,?)',
                          (worker.session_id, job['entity_id'], int(job['attempts'] > 0 or job['status'] == 'retry'),
                           datetime.datetime.now(datetime.timezone.utc).isoformat()))


def persist(worker, job, outcome, error, elapsed, progress=None):
    """Called INSIDE the same checkpoint transaction, after successful persistence.

    has_vector is the task's pre-processing evidence, NOT the updated checkpoint.
    A failed upsert with uncertain external acknowledgement is not a success.
    """
    if not getattr(worker, 'session_id', None):
        return
    kind = 'incomplete' if outcome == 'incomplete' else outcome if error is None else 'failure'
    if kind == 'indexed':
        kind = 'updated' if job['has_vector'] else 'new'
    stage, reason = safe_error(error) if error else ('processing', 'none')
    safe = {k: v for k, v in (progress or {}).items() if k in PROGRESS and type(v) is int and 0 <= v <= 1000000}
    worker.db.execute('''INSERT INTO ingest_outcomes(session_id,entity_id,outcome,retried,elapsed,stage,reason,progress)
        VALUES(?,?,?,?,?,?,?,?)''', (worker.session_id, job['entity_id'], kind,
                             int(job['attempts'] > 0 or job['status'] == 'retry'), elapsed, stage, reason, json.dumps(safe)))


def read(db, session_id):
    row = db.execute('SELECT started_at,details FROM ingest_sessions WHERE id=?', (session_id,)).fetchone()
    if not row:
        return None
    details = json.loads(row['details'] or '{}')
    totals = db.execute('''SELECT count(*),COALESCE(sum(outcome='failure'),0),
        COALESCE(sum(retried),0),COALESCE(sum(elapsed),0) FROM ingest_outcomes WHERE session_id=?''', (session_id,)).fetchone()
    # A document may succeed more than once in a session. Its FIRST successful
    # indexing classification wins; a later update must not double-count it.
    counts = dict(db.execute('''SELECT outcome,count(*) FROM ingest_outcomes WHERE id IN
        (SELECT min(id) FROM ingest_outcomes WHERE session_id=? AND outcome IN ('new','updated')
         GROUP BY entity_id) GROUP BY outcome''', (session_id,)))
    deleted = db.execute("SELECT count(DISTINCT entity_id) FROM ingest_outcomes WHERE session_id=? AND outcome='deleted'", (session_id,)).fetchone()[0]
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    claims = db.execute('SELECT count(*),COALESCE(sum(retried),0) FROM ingest_claims WHERE session_id=?', (session_id,)).fetchone() if 'ingest_claims' in tables else (0, 0)
    claims_measured = (details.get('schema_version') == 2
                       and details.get('claim_evidence') == 'persisted_session_claims'
                       and 'ingest_claims' in tables)
    columns = {r[1] for r in db.execute('PRAGMA table_info(ingest_outcomes)')}
    errors = []
    progress = {}
    if 'progress' in columns:
        observed_pages = {}
        for entity, value in db.execute('SELECT entity_id,progress FROM ingest_outcomes WHERE session_id=?', (session_id,)):
            for key, count in json.loads(value or '{}').items():
                if key in PROGRESS and type(count) is int and 0 <= count <= 1000000:
                    if key in ('pdf_pages_total', 'pdf_non_text_pages'):
                        # Repeated deliveries inspect the same manifest. Do not
                        # multiply its page count by the number of resumptions.
                        identity = (key, entity)
                        observed_pages[identity] = max(observed_pages.get(identity, 0), count)
                    else:
                        progress[key] = progress.get(key, 0) + count
        if observed_pages:
            for key in ('pdf_pages_total', 'pdf_non_text_pages'):
                values = [value for (kind, _), value in observed_pages.items() if kind == key]
                if values:
                    progress[key] = sum(values)
    if {'stage', 'reason'} <= columns:
        errors = [{'stage': s if s in STAGES else 'worker', 'reason': r if r in REASONS else 'unexpected', 'count': n}
                  for s, r, n in db.execute("SELECT stage,reason,count(*) FROM ingest_outcomes WHERE session_id=? AND outcome='failure' GROUP BY stage,reason", (session_id,))]
    return {**details, 'schema_version': details.get('schema_version', 1),
            'started_at': row['started_at'], 'new': counts.get('new', 0),
            'updated': counts.get('updated', 0), 'deleted': deleted,
            'processed': totals[0], 'attempts': claims[0] if claims_measured else None,
            'failures': totals[1], 'retries': claims[1] if claims_measured else None,
            'claim_evidence': 'persisted_session_claims' if claims_measured else 'unknown',
            'errors': errors, 'pdf_progress': progress, 'status': details.get('status'),
            'corpus_complete': details.get('corpus_complete'),
            'coverage': details.get('coverage', 'unknown'),
            'task_seconds': totals[3], 'evidence': 'persisted_session_outcomes'}


def finish(worker, result=None, error=None):
    session_id = getattr(worker, 'session_id', None)
    if not session_id:
        return None
    row = worker.db.execute('SELECT run_id,baseline FROM ingest_sessions WHERE id=?', (session_id,)).fetchone()
    baseline, current = json.loads(row['baseline']), audit(worker.db, row['run_id'])
    prior = baseline['counts'] if baseline['generation'] == current['generation'] else {}
    # Actual additions/transitions to this generation's audit, not a corpus total.
    delta = {key: value - prior.get(key, 0) for key, value in current['counts'].items()
             if value != prior.get(key, 0)}
    for key, value in prior.items():
        if key not in current['counts']:
            delta[key] = -value
    run = worker.status(row['run_id'])['runs'][0]
    observed = read(worker.db, session_id)
    failed = observed['failures'] or run['counts'].get('dead_letter', 0) or run['counts'].get('retry', 0)
    missing = any(k.endswith(':missing_retained') and v for k, v in current['counts'].items())
    unfinished = not run['snapshot_complete'] or any(run['counts'].get(s, 0) for s in ('pending', 'processing', 'retry'))
    status = 'error' if error else 'completed_with_failures' if failed else 'incomplete' if unfinished or missing else 'success'
    stage, reason = safe_error(error) if error else ('inventory', 'missing_retained') if missing else ('processing', 'dead_letter') if failed else ('processing', 'pending_work') if unfinished else ('processing', 'none')
    if not error and not missing and not failed and unfinished and getattr(worker, 'execution_stop', None):
        stage, reason = worker.execution_stop
    details = {'schema_version': 2, 'status': status, 'stage': stage, 'reason': reason,
               'claim_evidence': observed['claim_evidence'],
               'dead_letters': run['counts'].get('dead_letter', 0),
               'ended_at': datetime.datetime.now(datetime.timezone.utc).isoformat(),
               'elapsed_seconds': max(0, time.monotonic() - worker.session_started) if hasattr(worker, 'session_started') else None,
               'snapshot_complete': bool(run['snapshot_complete']),
               'corpus_complete': False if failed or missing or unfinished or error else None,
               'coverage': 'unknown',
               'snapshot_delta': {'generation': current['generation'], 'counts': delta},
               'performance': (result or {}).get('performance') or worker.performance_snapshot()}
    with worker.db:
        worker.db.execute('UPDATE ingest_sessions SET details=? WHERE id=?', (json.dumps(details), session_id))
    return read(worker.db, session_id)
