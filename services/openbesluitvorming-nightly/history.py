"""Strict allowlist for the authenticated read-only history API."""
import datetime as dt
import contextlib
import json
import math
import re
import sqlite3
import time
from pathlib import Path

STATES = ('pending', 'processing', 'indexed', 'deleted', 'retry', 'dead_letter')
KINDS = ('Document', 'Meeting', 'Motion')
DISPOSITIONS = ('new', 'changed', 'unchanged', 'deleted_source', 'failed_retained',
                'missing_retained', 'parent_changed', 'retry_size_once')


def obj(value):
    return value if isinstance(value, dict) else {}


def number(value, signed=False):
    if type(value) in (int, float) and math.isfinite(value) and abs(value) <= 1e12 and (signed or value >= 0):
        return value
    return None


def timestamp(value):
    if not isinstance(value, str) or len(value) > 40:
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
        return parsed.astimezone(dt.timezone.utc).isoformat() if parsed.tzinfo else None
    except ValueError:
        return None


def performance(value):
    if not isinstance(value, dict):
        return None
    result = {key: number(value.get(key)) for key in
              ('workers', 'peak_inflight', 'elapsed_seconds', 'documents_per_second')}
    stages = obj(value.get('stages'))
    result['stages'] = {stage: {key: number(obj(stages.get(stage)).get(key)) for key in ('calls', 'seconds')}
                        for stage in ('source', 'detail', 'attachment', 'tika', 'embedding', 'upsert')}
    return result


def audit(value):
    if not isinstance(value, dict):
        return None
    return {kind: {key: number(obj(value.get(kind)).get(key)) for key in DISPOSITIONS}
            for kind in KINDS}


def session(value):
    if not isinstance(value, dict) or value.get('evidence') != 'persisted_session_outcomes':
        return None
    delta = value.get('snapshot_delta')
    return {**{key: number(value.get(key)) for key in
               ('new', 'updated', 'deleted', 'processed', 'failures', 'retries', 'task_seconds')},
            'evidence': 'persisted_session_outcomes', 'performance': performance(value.get('performance')),
            'snapshot_delta': None if not isinstance(delta, dict) or not isinstance(delta.get('counts'), dict) else {
                'generation': number(delta.get('generation')),
                'counts': {kind + ':' + key: number(obj(delta.get('counts')).get(kind + ':' + key, 0), signed=True)
                           for kind in KINDS for key in DISPOSITIONS}}}


def sanitize(row, observed=None):
    try:
        summary = json.loads(row.get('summary') or '{}')
        if not isinstance(summary, dict):
            summary = {}
    except (ValueError, TypeError):
        summary = {}
    evidence = observed or summary.get('session')
    start = timestamp(evidence.get('started_at')) if isinstance(evidence, dict) else None
    recovered_at = timestamp(row.get('ended_at')) if row.get('status') == 'interrupted' else None
    end = None if row.get('status') == 'interrupted' else timestamp(row.get('ended_at'))
    duration = None
    if start and end:
        duration = number((dt.datetime.fromisoformat(end) - dt.datetime.fromisoformat(start)).total_seconds())
    counts = summary.get('counts')
    counts = {key: number(counts.get(key, 0)) for key in STATES} if isinstance(counts, dict) else None
    complete = summary.get('complete') if type(summary.get('complete')) is bool else None
    snapshot = summary.get('snapshot_complete')
    snapshot = bool(snapshot) if type(snapshot) in (bool, int) and snapshot in (0, 1) else None
    coverage = audit(summary.get('audit'))
    # A historical complete flag cannot override contrary checkpoint evidence.
    if snapshot is False or counts and any(counts.get(key) for key in ('pending', 'processing', 'retry', 'dead_letter')):
        complete = False
    if coverage and coverage['Document'].get('missing_retained'):
        complete = False
    return {'source': row['source'] if row.get('source') in ('topdesk', 'openbesluitvorming') else 'unknown',
            'day': row['day'] if re.fullmatch(r'\d{4}-\d{2}-\d{2}', row.get('day', '')) else None,
            'claimed_at': timestamp(row.get('started_at')), 'started_at': start, 'ended_at': end,
            'duration_seconds': duration, 'recovered_at': recovered_at,
            'session_status': row['status'] if row.get('status') in ('running', 'success', 'incomplete', 'error', 'interrupted') else 'unknown',
            'session': session(evidence), 'corpus': {'complete': complete, 'snapshot_complete': snapshot,
                'generation': number(summary.get('generation')), 'phase': summary.get('refresh_phase') if
                summary.get('refresh_phase') in ('inventory', 'apply', 'complete', 'idle') else None,
                'checkpoint_counts': counts, 'generation_audit': coverage}}


def observed_session(state, session_id):
    if not session_id:
        return None
    try:
        from observation import read
        with contextlib.closing(sqlite3.connect(Path(state, 'ingest.sqlite').resolve().as_uri() + '?mode=ro', uri=True, timeout=1)) as db:
            db.row_factory = sqlite3.Row
            deadline = time.monotonic() + 1
            db.set_progress_handler(lambda: int(time.monotonic() > deadline), 1000)
            db.execute('BEGIN')
            return read(db, session_id)
    except (sqlite3.Error, ValueError, TypeError):
        return None
