"""Explicit metadata-only configured iBabs preview enrichment; dry-run is default.

Requires OBV_PREVIEW_ADAPTER, OBV_PREVIEW_SOURCE_KEY and OBV_PREVIEW_PORTAL_URL.

Uses OBV_QDRANT_URL / OBV_QDRANT_API_KEY. No embeddings, vectors, full payloads,
source records, aliases or service changes. Backup values AND absent-field names
are committed synchronously before each acknowledged set-payload batch.
On interruption rerun with a FRESH backup path; identical patches are skipped.
Retain every prior backup (including interrupted runs) for rollback. Coordinate
with operators to pause concurrent metadata writers before apply. This command
does not lock a remote ingestion service or claim a transactional corpus snapshot.
Index paging restarts from scratch after failure; incomplete indexes are rejected.
"""
import argparse
import contextlib
import json
import os
from pathlib import Path
import re
import sqlite3
import sys
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services/openbesluitvorming-ingest'))
from preview_links import (MAX_BYTES, NoRedirect, PortalError, PortalIndex, require_enabled,
                           build_index, document_uuid, preview_url, public_links, matches_source)

PATCH_FIELDS = ('public_url', 'original_url', 'original_download_url', 'preview_status', 'preview_context', 'report_id')
READ_FIELDS = ['source_id', 'source_key', 'entity_type', 'meeting_id', 'referenced_by',
               'download_url', 'pdf_url', 'source_payload.original_url', *PATCH_FIELDS]


def private_path(value):
    original = Path(value).absolute()
    path = original.resolve()
    if path == ROOT or ROOT in path.parents or any(p.is_symlink() for p in (original, *original.parents)):
        raise PortalError('local_files_must_be_outside_repository')
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    return path


class Qdrant:
    def __init__(self, collection, config=None):
        self.config = require_enabled(config)
        if not re.fullmatch(r'[a-zA-Z0-9_-]{1,100}', collection or ''):
            raise PortalError('explicit_collection_required')
        base = os.getenv('OBV_QDRANT_URL', 'http://qdrant:6333').rstrip('/')
        u = urllib.parse.urlsplit(base)
        if u.scheme not in ('http', 'https') or not u.hostname or u.username or u.password or u.query or u.fragment:
            raise PortalError('invalid_qdrant_configuration')
        self.url = base + '/collections/' + collection + '/points'
        self.key = os.getenv('OBV_QDRANT_API_KEY', '')

    def call(self, suffix, data):
        headers = {'Content-Type': 'application/json'}
        if self.key:
            headers['api-key'] = self.key
        request = urllib.request.Request(self.url + suffix, data=json.dumps(data, allow_nan=False).encode(),
                                         headers=headers, method='POST')
        try:
            with urllib.request.build_opener(NoRedirect()).open(request, timeout=30) as response:
                body = response.read(MAX_BYTES + 1)
                if len(body) > MAX_BYTES:
                    raise PortalError('qdrant_size_budget_exceeded')
                result = json.loads(body)
            if not isinstance(result, dict) or result.get('status') != 'ok':
                raise PortalError('qdrant_operation_failed')
            return result['result']
        except PortalError:
            raise
        except Exception:
            raise PortalError('qdrant_operation_failed') from None

    def scroll(self, offset, size):
        data = {'limit': size, 'with_payload': READ_FIELDS, 'with_vector': False,
                'filter': {'must': [{'key': 'source_key', 'match': {'value': self.config.source_key}},
                                    {'key': 'entity_type', 'match': {'value': 'Document'}}]}}
        if offset is not None:
            data['offset'] = offset
        return self.call('/scroll', data)

    def set_batch(self, patches):
        operations = [{'set_payload': {'points': [identity], 'payload': patch}} for identity, patch in patches]
        result = self.call('/batch?wait=true', {'operations': operations})
        if not isinstance(result, list) or len(result) != len(patches) or any(r.get('status') != 'completed' for r in result):
            raise PortalError('qdrant_set_payload_not_completed')


def patch_for(payload, index):
    config = index.config
    entity = payload.get('source_id')
    if (payload.get('source_key') != config.source_key or payload.get('entity_type') != 'Document'
            or not matches_source(entity, config)):
        return None, 'out_of_scope'
    existing = public_links(entity, payload.get('referenced_by') or payload.get('meeting_id'),
                            payload.get('original_url'), payload.get('public_url'), config=config)
    context = index.get(entity)
    if existing['public_url']:
        # A stored agenda viewer is replaced only by a proven report viewer.
        if '/agenda/document/' not in existing['public_url'].lower() or not context or context['kind'] != 'report':
            return None, 'existing_context'
    if context is None:
        return None, 'unresolved'
    url = preview_url(context, config)
    if not url or context.get('document_id') != document_uuid(entity):
        return None, 'unresolved'
    original_download = (payload['original_download_url'] if 'original_download_url' in payload else
                         (payload.get('source_payload') or {}).get('original_url') or
                         payload.get('original_url') or payload.get('download_url') or payload.get('pdf_url'))
    patch = {'public_url': url, 'original_url': url, 'preview_status': 'resolved',
             'preview_context': context, 'original_download_url': original_download,
             'report_id': context['context_id'] if context['kind'] == 'report' else None}
    if all(k in payload and payload[k] == v for k, v in patch.items()):
        return None, 'already_enriched'
    return patch, 'exact_join'


def open_backup(path, collection, index_path):
    # Exclusive creation prevents replacing the original pre-change evidence.
    fd = os.open(path, os.O_CREAT | os.O_EXCL | os.O_RDWR, 0o600)
    os.close(fd)
    db = sqlite3.connect(path)
    db.execute('PRAGMA synchronous=FULL')
    db.executescript('''CREATE TABLE scope(collection TEXT,index_path TEXT);
        CREATE TABLE changes(point_id TEXT PRIMARY KEY, old_values TEXT, absent_fields TEXT,
                             new_values TEXT, applied INTEGER NOT NULL DEFAULT 0);''')
    db.execute('INSERT INTO scope VALUES(?,?)', (collection, str(index_path)))
    db.commit()
    return db


def enrich(client, index, collection, apply=False, backup=None, batch_size=100, max_pages=10000):
    if not collection or (apply and backup is None) or not 1 <= batch_size <= 100 or not 1 <= max_pages <= 100000:
        raise PortalError('invalid_enrichment_safety_options')
    counts = {'scanned': 0, 'existing_context': 0, 'unresolved': 0, 'exact_join': 0,
              'out_of_scope': 0, 'already_enriched': 0, 'applied': 0}
    offset, offsets, identities = None, set(), set()
    for _ in range(max_pages):
        page = client.scroll(offset, batch_size)
        if not isinstance(page, dict) or not isinstance(page.get('points'), list) or len(page['points']) > batch_size:
            raise PortalError('unexpected_qdrant_scroll')
        patches, backups = [], []
        for point in page['points']:
            if not isinstance(point, dict) or not isinstance(point.get('payload'), dict):
                raise PortalError('unexpected_qdrant_point')
            identity = point.get('id')
            if type(identity) not in (str, int) or identity in identities or 'vector' in point:
                raise PortalError('duplicate_or_unexpected_qdrant_point')
            identities.add(identity)
            payload = point['payload']
            patch, status = patch_for(payload, index)
            counts['scanned'] += 1
            counts[status] += 1
            if patch:
                patches.append((identity, patch))
                backups.append((json.dumps(identity), json.dumps({k: payload[k] for k in PATCH_FIELDS if k in payload}),
                                json.dumps([k for k in PATCH_FIELDS if k not in payload]), json.dumps(patch)))
        if apply and patches:
            # A FULL synchronous SQLite commit precedes ANY remote mutation.
            with backup:
                backup.executemany('INSERT INTO changes(point_id,old_values,absent_fields,new_values) VALUES(?,?,?,?)', backups)
            client.set_batch(patches)
            with backup:
                backup.executemany('UPDATE changes SET applied=1 WHERE point_id=?', [(json.dumps(p[0]),) for p in patches])
            counts['applied'] += len(patches)
        nxt = page.get('next_page_offset')
        if nxt is None:
            return {'collection': collection, 'dry_run': not apply, 'complete': True, **counts}
        if not page['points'] or type(nxt) not in (str, int) or nxt == offset or nxt in offsets:
            raise PortalError('nonadvancing_qdrant_scroll')
        offsets.add(nxt)
        offset = nxt
    raise PortalError('enrichment_page_budget_exceeded')


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    scan = sub.add_parser('index', help='read-only public portal scan into fresh/rebuilt local SQLite index')
    scan.add_argument('--index', required=True)
    scan.add_argument('--list-id', action='append', default=[], help='optional portal category UUID; repeat to restrict scope')
    scan.add_argument('--max-pages', type=int, default=1000)
    update = sub.add_parser('enrich', help='exact-ID metadata join; dry-run unless --apply')
    update.add_argument('--index', required=True)
    update.add_argument('--collection', required=True)
    update.add_argument('--apply', action='store_true')
    update.add_argument('--backup', help='new private SQLite path, REQUIRED for apply')
    update.add_argument('--batch-size', type=int, default=100)
    update.add_argument('--max-pages', type=int, default=10000)
    args = parser.parse_args(argv)
    try:
        config = require_enabled(None)
        path = private_path(args.index)
        if args.command == 'index':
            result = build_index(path, list_ids=args.list_id, max_pages=args.max_pages, config=config)
        else:
            if args.apply and not args.backup:
                raise PortalError('apply_requires_fresh_backup')
            with contextlib.closing(PortalIndex(path, config=config)) as index:
                backup = open_backup(private_path(args.backup), args.collection, path) if args.apply else None
                with contextlib.closing(backup) if backup else contextlib.nullcontext():
                    result = enrich(Qdrant(args.collection, config=config), index, args.collection, args.apply, backup,
                                    args.batch_size, args.max_pages)
        print(json.dumps(result, sort_keys=True))
        return 0
    except PortalError as error:
        print(json.dumps({'error': str(error), 'further_writes': False}), file=sys.stderr)
        return 1
    except (OSError, sqlite3.Error):
        # Do not echo secrets, paths, URLs, raw bodies or whole point payloads.
        print(json.dumps({'error': 'preview_enrichment_failed_no_further_writes'}), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
