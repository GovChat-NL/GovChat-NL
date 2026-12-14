"""Safe TOPdesk outcomes and v2 logical attempts in the jobs transaction."""
import datetime as dt
import json
import re

MAX_EVENTS = 1_000_000
STAGES = ('article_inventory', 'attachment_inventory', 'collection', 'article_embedding',
          'article_write', 'attachment_download', 'attachment_extract',
          'attachment_embedding', 'attachment_write')
TASKS = ('collection', 'article_inventory', 'attachment_inventory', 'article_write', 'attachment_write')
REASONS = ('stage_failed', 'transport', 'rate_limited', 'http_client', 'http_server',
           'invalid_response', 'missing_identity', 'pagination_bound', 'linkage_unknown',
           'collection_failed', 'inventory_failed', 'embedding_failed', 'download_failed',
           'extraction_failed', 'write_failed', 'write_unconfirmed')
ATTEMPT_COUNTS = ('attempts', 'failed_attempts', 'retries', 'failed_tasks', 'completed_attempts')


class Conflict(ValueError):
    pass


def owner_valid(owner):
    return isinstance(owner, str) and re.fullmatch(r'[A-Za-z0-9._:-]{1,128}', owner) is not None


def binding(day, owner):
    if not owner_valid(owner) or not isinstance(day, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day):
        raise ValueError('invalid_binding')
    dt.date.fromisoformat(day)


def validate(event):
    if not isinstance(event, dict) or type(event.get('version')) is not int or event['version'] not in (1, 2):
        raise ValueError('invalid_event')
    stage, outcome, key = (event.get(k) for k in ('stage', 'outcome', 'event_key'))
    if not isinstance(stage, str) or stage not in STAGES or not isinstance(outcome, str):
        raise ValueError('invalid_event')
    if not isinstance(key, str) or not re.fullmatch(r'[0-9a-f]{64}', key):
        raise ValueError('invalid_event')
    if event['version'] == 2:
        required = {'version', 'stage', 'outcome', 'event_key', 'task_key', 'attempt_key'}
        if outcome == 'failed':
            required.add('reason')
        if (set(event) != required or stage not in TASKS or outcome not in ('started', 'succeeded', 'failed')
                or any(not isinstance(event.get(k), str) or not re.fullmatch(r'[0-9a-f]{64}', event[k])
                       for k in ('task_key', 'attempt_key'))
                or outcome == 'failed' and event.get('reason') not in REASONS):
            raise ValueError('invalid_event')
        # Key is canonical: a sender cannot inflate delivery counts with fresh keys.
        import hashlib
        expected = hashlib.sha256(json.dumps(['topdesk-v2', event['attempt_key'], outcome],
                                             separators=(',', ':')).encode()).hexdigest()
        if key != expected:
            raise ValueError('invalid_event')
        return json.dumps(event, sort_keys=True, separators=(',', ':'), ensure_ascii=True)
    extras = set(event) - {'version', 'stage', 'outcome', 'event_key'}
    if 'reason' in extras:
        if outcome != 'failed' or event['reason'] not in REASONS:
            raise ValueError('invalid_event')
        extras.remove('reason')
    if outcome == 'failed':
        allowed = ({'coverage'}, {'coverage', 'counts'}) if stage.endswith('_inventory') else ({'coverage'},)
        if extras not in allowed or event.get('coverage') != 'unknown':
            raise ValueError('invalid_event')
    elif stage in ('article_write', 'attachment_write') and outcome == 'acknowledged':
        if extras:
            raise ValueError('invalid_event')
    elif stage == 'attachment_inventory' and outcome == 'disabled':
        if extras != {'coverage'} or event['coverage'] != 'disabled':
            raise ValueError('invalid_event')
    elif stage.endswith('_inventory') and (outcome == 'complete' or stage == 'article_inventory' and outcome == 'unknown'):
        if extras != {'counts', 'coverage'} or event['coverage'] != ('complete' if outcome == 'complete' else 'unknown'):
            raise ValueError('invalid_event')
    else:
        raise ValueError('invalid_event')
    if 'counts' in event:
        counts = event['counts']
        if not isinstance(counts, dict) or set(counts) != {'enumerated', 'pages'}:
            raise ValueError('invalid_counts')
        for name, maximum in (('enumerated', 50000), ('pages', 100)):
            if type(counts[name]) is not int or not 0 <= counts[name] <= maximum:
                raise ValueError('invalid_counts')
        if outcome in ('complete', 'unknown') and counts['pages'] < 1:
            raise ValueError('invalid_counts')
        if stage == 'article_inventory' and outcome == 'complete' and counts['enumerated'] < 1:
            raise ValueError('invalid_counts')
    return json.dumps(event, sort_keys=True, separators=(',', ':'), ensure_ascii=True)


def migrate(db):
    db.execute('''CREATE TABLE IF NOT EXISTS topdesk_sessions (
        day TEXT PRIMARY KEY, started_at TEXT, ended_at TEXT, status TEXT NOT NULL,
        finish_request TEXT, aggregate TEXT NOT NULL)''')
    db.execute('''CREATE TABLE IF NOT EXISTS topdesk_events (
        day TEXT NOT NULL, event_key TEXT NOT NULL, body TEXT NOT NULL,
        PRIMARY KEY(day,event_key))''')
    db.execute('''CREATE TABLE IF NOT EXISTS topdesk_attempts (
        day TEXT NOT NULL, attempt_key TEXT NOT NULL, task_key TEXT NOT NULL,
        stage TEXT NOT NULL, terminal TEXT, PRIMARY KEY(day,attempt_key))''')
    db.execute('''CREATE INDEX IF NOT EXISTS topdesk_attempt_tasks
        ON topdesk_attempts(day,task_key)''')


def empty():
    return {'events': 0, 'article_writes': 0, 'attachment_writes': 0,
            'article_inventories': 0, 'article_complete': 0, 'article_enumerated': 0, 'article_pages': 0,
            'attachment_inventories': 0, 'attachment_complete': 0, 'attachment_disabled': 0,
            'attachment_enumerated': 0, 'attachment_pages': 0,
            **{'failed_' + stage: 0 for stage in STAGES},
            **{key: 0 for key in ATTEMPT_COUNTS},
            **{'reason_' + reason: 0 for reason in REASONS}}


def aggregate(row):
    raw = json.loads(row['aggregate'])
    result = empty()
    # Never project arbitrary persisted strings/fields into public history.
    for key in result:
        # Additive migration: old aggregates retain unknown attempt coverage.
        value = raw.get(key, 0) if key in ATTEMPT_COUNTS or key.startswith('reason_') else raw.get(key)
        if type(value) is not int or not 0 <= value <= MAX_EVENTS * 50000:
            raise ValueError('invalid_aggregate')
        result[key] = value
    return result


def owned(db, day, owner, running=True):
    binding(day, owner)
    job = db.execute("SELECT * FROM jobs WHERE source='topdesk' AND day=? AND owner=?", (day, owner)).fetchone()
    if not job or running and job['status'] != 'running':
        raise Conflict('claim_unavailable')
    return job


def start(db, day, owner, now):
    owned(db, day, owner)
    prior = db.execute('SELECT status,started_at FROM topdesk_sessions WHERE day=?', (day,)).fetchone()
    if prior and (prior['status'] != 'running' or not prior['started_at']):
        raise Conflict('session_unavailable')
    if not prior:
        db.execute('INSERT INTO topdesk_sessions(day,started_at,status,aggregate) VALUES(?,?,?,?)',
                   (day, now, 'running', json.dumps(empty())))
    return {'started': True}


def observe(db, day, owner, event):
    body = validate(event)
    owned(db, day, owner)
    session = db.execute('SELECT * FROM topdesk_sessions WHERE day=?', (day,)).fetchone()
    if not session or session['status'] != 'running' or not session['started_at']:
        raise Conflict('session_unavailable')
    prior = db.execute('SELECT body FROM topdesk_events WHERE day=? AND event_key=?', (day, event['event_key'])).fetchone()
    if prior:
        if prior['body'] != body:
            raise Conflict('event_conflict')
        return {'accepted': True}
    a = aggregate(session)
    if a['events'] >= MAX_EVENTS:
        raise Conflict('journal_full')
    a['events'] += 1
    stage, outcome = event['stage'], event['outcome']
    if event['version'] == 2:
        attempt = db.execute('SELECT * FROM topdesk_attempts WHERE day=? AND attempt_key=?',
                             (day, event['attempt_key'])).fetchone()
        if outcome == 'started':
            if attempt:
                raise Conflict('attempt_conflict')
            prior_task = db.execute('SELECT 1 FROM topdesk_attempts WHERE day=? AND task_key=?',
                                    (day, event['task_key'])).fetchone()
            a['attempts'] += 1
            a['retries'] += int(prior_task is not None)
            db.execute('INSERT INTO topdesk_attempts VALUES(?,?,?,?,NULL)',
                       (day, event['attempt_key'], event['task_key'], stage))
        else:
            if not attempt or attempt['task_key'] != event['task_key'] or attempt['stage'] != stage or attempt['terminal']:
                raise Conflict('attempt_conflict')
            if outcome == 'failed':
                a['failed_attempts'] += 1
                prior_failure = db.execute("SELECT 1 FROM topdesk_attempts WHERE day=? AND task_key=? AND terminal='failed'",
                                           (day, event['task_key'])).fetchone()
                a['failed_tasks'] += int(prior_failure is None)
            else:
                a['completed_attempts'] += 1
            db.execute('UPDATE topdesk_attempts SET terminal=? WHERE day=? AND attempt_key=?',
                       (outcome, day, event['attempt_key']))
        db.execute('INSERT INTO topdesk_events VALUES(?,?,?)', (day, event['event_key'], body))
        db.execute('UPDATE topdesk_sessions SET aggregate=? WHERE day=?', (json.dumps(a), day))
        return {'accepted': True}
    if outcome == 'failed':
        a['failed_' + stage] += 1
        a['reason_' + event.get('reason', 'stage_failed')] += 1
    if outcome == 'acknowledged':
        a[stage.replace('_write', '_writes')] += 1
    if stage.endswith('_inventory'):
        kind = stage.removesuffix('_inventory')
        if outcome == 'disabled':
            a['attachment_disabled'] += 1
        else:
            a[kind + '_inventories'] += 1
            if outcome == 'complete':
                a[kind + '_complete'] += 1
            for name in ('enumerated', 'pages'):
                a[kind + '_' + name] += event.get('counts', {}).get(name, 0)
    db.execute('INSERT INTO topdesk_events VALUES(?,?,?)', (day, event['event_key'], body))
    db.execute('UPDATE topdesk_sessions SET aggregate=? WHERE day=?', (json.dumps(a), day))
    return {'accepted': True}


def coverage(a):
    articles = (a['article_inventories'] == a['article_complete'] == 1
                and a['article_enumerated'] == a['article_writes']
                and not any(a['failed_' + s] for s in STAGES if s.startswith('article_')))
    attachments = (articles and not a['attachment_disabled']
                   and a['attachment_inventories'] == a['attachment_complete'] == a['article_enumerated']
                   and a['attachment_writes'] == a['attachment_enumerated']
                   and not any(a['failed_' + s] for s in STAGES if s.startswith('attachment_')))
    disabled = (a['attachment_disabled'] == 1 and not a['attachment_inventories']
                and not a['attachment_writes']
                and not any(a['failed_' + s] for s in STAGES if s.startswith('attachment_')))
    return 'complete' if articles else 'unknown', 'disabled' if disabled else 'complete' if attachments else 'unknown'


def summary(row):
    a = aggregate(row)
    measured = row['started_at'] is not None
    article, attachment = coverage(a)
    if row['status'] != 'success':
        article = 'unknown'
        attachment = 'disabled' if attachment == 'disabled' else 'unknown'
    duration = None
    if measured and row['ended_at']:
        duration = max(0, (dt.datetime.fromisoformat(row['ended_at']) - dt.datetime.fromisoformat(row['started_at'])).total_seconds())
    attempts_measured = measured and a['attempts'] > 0
    return {'schema_version': 2 if attempts_measured else 1, 'evidence': 'persisted_topdesk_events' if measured else 'unknown',
            'status': row['status'], 'started_at': row['started_at'], 'ended_at': row['ended_at'] if measured else None,
            'duration_seconds': duration, 'task_seconds': duration,
            'new': None, 'updated': None, 'deleted': None, 'snapshot_delta': None,
            'processed': a['article_writes'] + a['attachment_writes'] if measured else None,
            'article_writes': a['article_writes'] if measured else None,
            'attachment_writes': a['attachment_writes'] if measured else None,
            'failures': sum(a['failed_' + s] for s in STAGES) if measured else None,
            **{key: a[key] if attempts_measured else None for key in ATTEMPT_COUNTS},
            'unfinished_attempts': a['attempts'] - a['failed_attempts'] - a['completed_attempts'] if attempts_measured else None,
            'performance': None,
            'failure_counts': {s: a['failed_' + s] if measured else None for s in STAGES},
            'reason_counts': {r: (a['reason_' + r] if r != 'stage_failed' else
                                  sum(a['failed_' + s] for s in STAGES) - sum(a['reason_' + k] for k in REASONS if k != 'stage_failed'))
                             if measured else None for r in REASONS},
            'coverage': {'articles': article, 'attachments': attachment, 'scoped_complete': True if measured and row['status'] == 'success' else None,
                         'corpus_complete': None},
            'inventory': {kind: {name: a[kind + '_' + name] if measured else None
                                 for name in ('inventories', 'complete', 'enumerated', 'pages')}
                          for kind in ('article', 'attachment')},
            'events': a['events'] if measured else None}


def finish(db, day, owner, requested, now):
    if requested not in ('success', 'error'):
        raise ValueError('invalid_status')
    job = owned(db, day, owner, running=False)
    row = db.execute('SELECT * FROM topdesk_sessions WHERE day=?', (day,)).fetchone()
    if job['status'] != 'running':
        if (row and row['finish_request'] == requested) or (not row and job['status'] == requested):
            return {'finished': True, 'status': job['status'], 'source': 'topdesk', 'day': day}
        raise Conflict('finish_conflict')
    if row:
        a = aggregate(row)
        article, attachment = coverage(a)
        status = ('error' if requested == 'error' or a['failed_attempts'] or any(a['failed_' + s] for s in STAGES)
                  else 'success' if article == 'complete' and attachment in ('complete', 'disabled')
                  and a['attempts'] == a['completed_attempts'] else 'incomplete')
        db.execute('UPDATE topdesk_sessions SET status=?,ended_at=?,finish_request=? WHERE day=?', (status, now, requested, day))
    else:
        # Legacy caller compatibility, but explicitly unknown evidence, never zeros.
        status = requested
        db.execute('INSERT INTO topdesk_sessions VALUES(?,?,?,?,?,?)', (day, None, None, status, requested, json.dumps(empty())))
    row = db.execute('SELECT * FROM topdesk_sessions WHERE day=?', (day,)).fetchone()
    db.execute("UPDATE jobs SET status=?,ended_at=?,summary=? WHERE source='topdesk' AND day=?",
               (status, now, json.dumps({'session': summary(row)}), day))
    return {'finished': True, 'status': status, 'source': 'topdesk', 'day': day}


def history(db, day):
    row = db.execute('SELECT * FROM topdesk_sessions WHERE day=?', (day,)).fetchone()
    return summary(row) if row else None
