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
STAGES = ('validation', 'pagination', 'http', 'download', 'attachment', 'tika',
          'extraction', 'embedding', 'qdrant', 'entity_detail', 'metadata',
          'worker', 'catalog', 'locking', 'inventory', 'processing')
REASONS = ('none', 'transport', 'rate_limited', 'source_unavailable', 'invalid_page',
           'budget_exceeded', 'invalid_response', 'task_failed', 'unexpected',
           'pending_work', 'dead_letter', 'missing_retained', 'bounded', 'interrupted',
           'page_budget', 'document_budget', 'time_budget')
TOPDESK_STAGES = ('article_inventory', 'attachment_inventory', 'collection',
                  'article_embedding', 'article_write', 'attachment_download',
                  'attachment_extract', 'attachment_embedding', 'attachment_write')
TOPDESK_REASONS = ('stage_failed', 'transport', 'rate_limited', 'http_client', 'http_server',
                  'invalid_response', 'missing_identity', 'pagination_bound', 'linkage_unknown',
                  'collection_failed', 'inventory_failed', 'embedding_failed', 'download_failed',
                  'extraction_failed', 'write_failed', 'write_unconfirmed')
SESSION_STATUSES = ('running', 'success', 'incomplete', 'completed_with_failures', 'error')


def choice(value, choices):
    return value if isinstance(value, str) and value in choices else None


def count(value, signed=False, maximum=1_000_000_000_000):
    return value if type(value) is int and abs(value) <= maximum and (signed or value >= 0) else None


def obj(value):
    return value if isinstance(value, dict) else {}


def number(value, signed=False):
    if type(value) in (int, float) and abs(value) <= 1e12 and math.isfinite(value) and (signed or value >= 0):
        return value
    return None


def timestamp(value):
    if not isinstance(value, str) or len(value) > 40 or not re.fullmatch(r'\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-]\d\d:\d\d)', value):
        return None
    try:
        parsed = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
        return parsed.astimezone(dt.timezone.utc).isoformat() if parsed.tzinfo else None
    except (ValueError, OverflowError):
        return None


def day(value):
    if not isinstance(value, str) or not re.fullmatch(r'\d{4}-\d\d-\d\d', value):
        return None
    try:
        return dt.date.fromisoformat(value).isoformat()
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
    return {kind: {key: count(obj(value.get(kind)).get(key)) for key in DISPOSITIONS}
            for kind in KINDS}


def topdesk_session(value):
    # Independent boundary: never trust producer validation or export journal keys.
    if type(value.get('schema_version')) is not int or value['schema_version'] not in (1, 2):
        return None
    measured = value.get('evidence') == 'persisted_topdesk_events'
    if not measured and value.get('evidence') != 'unknown':
        return None
    status = choice(value.get('status'), ('running', 'success', 'incomplete', 'error'))
    coverage = obj(value.get('coverage'))
    successful = measured and status == 'success' and count(value.get('failures')) == 0
    if value['schema_version'] == 2:
        successful = successful and count(value.get('failed_attempts')) == 0 and count(value.get('unfinished_attempts')) == 0
    result = {key: None for key in ('new', 'updated', 'deleted', 'snapshot_delta',
                                  'performance', 'attempts', 'failed_attempts', 'retries')}
    result.update(schema_version=value['schema_version'], evidence='persisted_topdesk_events' if measured else 'unknown', status=status)
    for key in ('attempts', 'failed_attempts', 'retries', 'failed_tasks', 'completed_attempts', 'unfinished_attempts'):
        result[key] = count(value.get(key)) if measured and value['schema_version'] == 2 else None
    for key in ('processed', 'article_writes', 'attachment_writes', 'failures', 'events'):
        result[key] = count(value.get(key)) if measured else None
    result['started_at'] = timestamp(value.get('started_at')) if measured else None
    result['ended_at'] = timestamp(value.get('ended_at')) if measured and status != 'running' else None
    for key in ('duration_seconds', 'task_seconds'):
        result[key] = number(value.get(key)) if result['started_at'] and result['ended_at'] else None
    result['failure_counts'] = {key: count(obj(value.get('failure_counts')).get(key)) if measured else None for key in TOPDESK_STAGES}
    result['reason_counts'] = {key: count(obj(value.get('reason_counts')).get(key)) if measured else None for key in TOPDESK_REASONS}
    result['coverage'] = {
        'articles': 'complete' if successful and coverage.get('articles') == 'complete' else 'unknown',
        'attachments': 'disabled' if measured and coverage.get('attachments') == 'disabled' else
                       'complete' if successful and coverage.get('attachments') == 'complete' else 'unknown',
        'scoped_complete': True if successful and coverage.get('scoped_complete') is True else None,
        'corpus_complete': None}
    result['inventory'] = {kind: {key: count(obj(obj(value.get('inventory')).get(kind)).get(key)) if measured else None
                                  for key in ('inventories', 'complete', 'enumerated', 'pages')}
                           for kind in ('article', 'attachment')}
    return result


def session(value):
    if not isinstance(value, dict):
        return None
    if value.get('evidence') in ('persisted_topdesk_events', 'unknown'):
        return topdesk_session(value)
    if value.get('evidence') != 'persisted_session_outcomes':
        return None
    delta = value.get('snapshot_delta')
    errors = value.get('errors')
    claims_measured = (type(value.get('schema_version')) is int and value['schema_version'] == 2
                       and value.get('claim_evidence') == 'persisted_session_claims')
    return {**{key: count(value.get(key)) for key in
               ('new', 'updated', 'deleted', 'processed', 'failures', 'dead_letters')},
            **{key: count(value.get(key)) if claims_measured else None for key in ('attempts', 'retries')},
            'pdf_progress': {key: count(value['pdf_progress'].get(key), maximum=1000000) for key in
                ('pdf_pages_total', 'pdf_pages_completed', 'pdf_pages_reused', 'pdf_page_attempts', 'pdf_page_failures', 'pdf_incomplete', 'pdf_non_text_pages')}
                if claims_measured and isinstance(value.get('pdf_progress'), dict) and value['pdf_progress'] else None,
            'claim_evidence': 'persisted_session_claims' if claims_measured else 'unknown',
            'task_seconds': number(value.get('task_seconds')),
            'schema_version': count(value.get('schema_version'), maximum=2) if value.get('schema_version') in (1, 2) else None,
            'status': choice(value.get('status'), SESSION_STATUSES),
            'started_at': timestamp(value.get('started_at')), 'ended_at': timestamp(value.get('ended_at')),
            'elapsed_seconds': number(value.get('elapsed_seconds')),
            'stage': choice(value.get('stage'), STAGES), 'reason': choice(value.get('reason'), REASONS),
            'snapshot_complete': value.get('snapshot_complete') if type(value.get('snapshot_complete')) is bool else None,
            'corpus_complete': False if value.get('corpus_complete') is False else None,
            'coverage': 'unknown',
            'errors': [{'stage': item['stage'], 'reason': item['reason'], 'count': count(item.get('count'))}
                       for item in errors if isinstance(item, dict) and choice(item.get('stage'), STAGES)
                       and choice(item.get('reason'), REASONS) and count(item.get('count')) is not None]
                      if isinstance(errors, list) and len(errors) <= 512 else None,
            'evidence': 'persisted_session_outcomes', 'performance': performance(value.get('performance')),
            'snapshot_delta': None if not isinstance(delta, dict) or not isinstance(delta.get('counts'), dict) else {
                'generation': count(delta.get('generation')),
                'counts': {kind + ':' + key: count(obj(delta.get('counts')).get(kind + ':' + key), signed=True)
                           for kind in KINDS for key in DISPOSITIONS}}}


def sanitize(row, observed=None):
    try:
        summary = json.loads(row.get('summary') or '{}')
        if not isinstance(summary, dict):
            summary = {}
    except (ValueError, TypeError):
        summary = {}
    evidence = session(observed if observed is not None else summary.get('session'))
    if evidence and ((row.get('source') == 'topdesk' and evidence['evidence'] == 'persisted_session_outcomes') or
                     (row.get('source') == 'openbesluitvorming' and evidence['evidence'] != 'persisted_session_outcomes')):
        evidence = None
    unfinished = row.get('status') in ('running', 'interrupted') or evidence and evidence.get('status') == 'running'
    if evidence and unfinished:
        evidence['ended_at'] = None
        if evidence['evidence'] == 'persisted_session_outcomes':
            evidence['elapsed_seconds'] = None
        else:
            evidence['duration_seconds'] = evidence['task_seconds'] = None
    start = evidence.get('started_at') if evidence else None
    recovered_at = timestamp(row.get('ended_at')) if row.get('status') == 'interrupted' else None
    end = None if unfinished else (
        evidence.get('ended_at') or timestamp(row.get('ended_at')) if evidence else None)
    duration = None
    if start and end:
        duration = number((dt.datetime.fromisoformat(end) - dt.datetime.fromisoformat(start)).total_seconds())
    counts = summary.get('counts')
    counts = {key: count(counts.get(key)) for key in STATES} if isinstance(counts, dict) else None
    # Legacy complete meant queue completion, never source/corpus coverage proof.
    # No supported summary supplies that proof; retain only contrary evidence.
    complete = False if summary.get('complete') is False else None
    snapshot = summary.get('snapshot_complete')
    snapshot = bool(snapshot) if type(snapshot) in (bool, int) and snapshot in (0, 1) else None
    coverage = audit(summary.get('audit'))
    # A historical complete flag cannot override contrary checkpoint evidence.
    if snapshot is False or counts and any(counts.get(key) for key in ('pending', 'processing', 'retry', 'dead_letter')):
        complete = False
    if coverage and coverage['Document'].get('missing_retained'):
        complete = False
    if evidence and (evidence.get('snapshot_complete') is False or evidence.get('corpus_complete') is False or evidence.get('failures') or evidence.get('dead_letters')):
        complete = False
    corpus = {'complete': complete, 'snapshot_complete': snapshot,
              'generation': count(summary.get('generation')), 'phase': choice(summary.get('refresh_phase'),
              ('inventory', 'apply', 'complete', 'idle')), 'checkpoint_counts': counts, 'generation_audit': coverage}
    if row.get('source') == 'topdesk':
        corpus = {key: None for key in corpus}
        start = evidence.get('started_at') if evidence else None
        end = evidence.get('ended_at') if evidence and not unfinished else None
        duration = evidence.get('duration_seconds') if end else None
    return {'source': row['source'] if row.get('source') in ('topdesk', 'openbesluitvorming') else 'unknown',
            'day': day(row.get('day')),
            'claimed_at': timestamp(row.get('started_at')), 'started_at': start, 'ended_at': end,
            'duration_seconds': duration, 'recovered_at': recovered_at,
            'session_status': row['status'] if row.get('status') in ('running', 'success', 'incomplete', 'error', 'interrupted') else 'unknown',
            'session': evidence, 'corpus': corpus}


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
