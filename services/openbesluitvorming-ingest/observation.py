"""Local session evidence. No records, text, URLs or errors in this journal."""
import json


def initialize(db):
    db.executescript('''CREATE TABLE IF NOT EXISTS ingest_sessions (
        id TEXT PRIMARY KEY, run_id TEXT NOT NULL, started_at TEXT NOT NULL,
        baseline TEXT NOT NULL, details TEXT);
        CREATE TABLE IF NOT EXISTS ingest_outcomes (
        id INTEGER PRIMARY KEY, session_id TEXT NOT NULL, entity_id TEXT NOT NULL,
        outcome TEXT NOT NULL, retried INTEGER NOT NULL, elapsed REAL NOT NULL);
        CREATE INDEX IF NOT EXISTS ingest_outcomes_session ON ingest_outcomes(session_id);''')


def audit(db, run_id):
    run = db.execute('SELECT generation FROM runs WHERE id=?', (run_id,)).fetchone()
    rows = db.execute('''SELECT entity_type,disposition,count(*) FROM refresh_seen
        WHERE run_id=? AND generation=? GROUP BY entity_type,disposition''', (run_id, run[0]))
    return {'generation': run[0], 'counts': {kind + ':' + disposition: count for kind, disposition, count in rows}}


def begin(worker, session_id, run_id, started_at):
    initialize(worker.db)
    with worker.db:
        worker.db.execute('INSERT INTO ingest_sessions VALUES(?,?,?,?,NULL)',
                          (session_id, run_id, started_at, json.dumps(audit(worker.db, run_id))))
    worker.session_id = session_id


def persist(worker, job, outcome, error, elapsed):
    """Called INSIDE the same checkpoint transaction, after successful persistence.

    has_vector is the task's pre-processing evidence, NOT the updated checkpoint.
    A failed upsert with uncertain external acknowledgement is not a success.
    """
    if not getattr(worker, 'session_id', None):
        return
    kind = outcome if error is None else 'failure'
    if kind == 'indexed':
        kind = 'updated' if job['has_vector'] else 'new'
    worker.db.execute('''INSERT INTO ingest_outcomes(session_id,entity_id,outcome,retried,elapsed)
        VALUES(?,?,?,?,?)''', (worker.session_id, job['entity_id'], kind,
                             int(job['attempts'] > 0 or job['status'] == 'retry'), elapsed))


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
    return {**details, 'started_at': row['started_at'], 'new': counts.get('new', 0),
            'updated': counts.get('updated', 0), 'deleted': deleted,
            'processed': totals[0], 'failures': totals[1], 'retries': totals[2],
            'task_seconds': totals[3], 'evidence': 'persisted_session_outcomes'}


def finish(worker, result=None):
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
    details = {'snapshot_delta': {'generation': current['generation'], 'counts': delta},
               'performance': (result or {}).get('performance') or worker.performance_snapshot()}
    with worker.db:
        worker.db.execute('UPDATE ingest_sessions SET details=? WHERE id=?', (json.dumps(details), session_id))
    return read(worker.db, session_id)
