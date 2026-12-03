"""Limburg HTML preview contexts, verified by exact document UUID only.

No HTML parsing, redirects, title-based identity, or download-link fallback.
The portal context is derived metadata; it must never rewrite source records.
"""
import contextlib
import json
import os
from pathlib import Path
import re
import sqlite3
import threading
import time
import urllib.parse
import urllib.request
import uuid

BASE = 'https://limburg.bestuurlijkeinformatie.nl'
SEARCH = BASE + '/search/search'
MAX_BYTES = 16 * 1024 * 1024
DOCUMENT_PREFIX = 'document:ibabs:provincie:provincie_limburg:'


class PortalError(Exception):
    """Deliberately carries no response bodies, queries or credentials."""


def valid_uuid(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-fA-F-]{36}', value):
        return None
    try:
        parsed = uuid.UUID(value)
        return str(parsed) if parsed.int else None
    except ValueError:
        return None


def document_uuid(entity):
    if isinstance(entity, str) and entity.startswith(DOCUMENT_PREFIX):
        return valid_uuid(entity[len(DOCUMENT_PREFIX):])
    return valid_uuid(entity)


def preview_url(context):
    if not isinstance(context, dict) or context.get('source') != 'limburg_portal':
        return None
    doc, parent = valid_uuid(context.get('document_id')), valid_uuid(context.get('context_id'))
    kind = context.get('kind')
    item = context.get('agenda_item_id')
    if not doc or not parent or kind not in ('report', 'agenda') or (item is not None and not valid_uuid(item)):
        return None
    url = f'{BASE}/{"Reports" if kind == "report" else "Agenda"}/Document/{parent}?documentId={doc}'
    return url + ('&agendaItemId=' + valid_uuid(item) if kind == 'agenda' and item else '')


def valid_viewer(url, doc):
    if not isinstance(url, str) or not valid_uuid(doc) or any(ord(c) < 32 for c in url):
        return False
    try:
        u = urllib.parse.urlsplit(url)
        match = re.fullmatch(r'/(Agenda|Reports)/Document/([0-9a-fA-F-]{36})', u.path, re.I)
        query = urllib.parse.parse_qs(u.query, keep_blank_values=True)
        return (u.scheme == 'https' and u.netloc.lower() == 'limburg.bestuurlijkeinformatie.nl'
                and not u.fragment and bool(match) and bool(valid_uuid(match[2]))
                and len(query.get('documentId', [])) == 1
                and valid_uuid(query['documentId'][0]) == doc
                and (not query.get('agendaItemId') or (len(query['agendaItemId']) == 1
                     and bool(valid_uuid(query['agendaItemId'][0])))))
    except ValueError:
        return False


def public_links(entity_id, reference, original, existing=None):
    doc = document_uuid(entity_id)
    if not doc:
        raise ValueError('invalid_limburg_document_id')
    for prior in (existing, original):
        if valid_viewer(prior, doc):
            return {'public_url': prior, 'original_url': prior, 'original_download_url': original,
                    'preview_status': 'resolved'}
    match = re.fullmatch(r'(meeting|motion):ibabs:provincie:provincie_limburg:([0-9a-fA-F-]{36})',
                        reference if isinstance(reference, str) else '', re.I)
    parent = valid_uuid(match[2]) if match else None
    url = None
    if parent:
        url = f'{BASE}/{"Agenda" if match[1].lower() == "meeting" else "Reports"}/Document/{parent}?documentId={doc}'
    return {'public_url': url, 'original_url': url, 'original_download_url': original,
            'preview_status': 'resolved' if url else 'unresolved'}


def relation_context(result):
    """Choose one proven relation deterministically; type 8 is never an item."""
    if not isinstance(result, dict) or type(result.get('ObjectType')) is not int or result['ObjectType'] != 7:
        return None
    doc = valid_uuid(result.get('ObjectId'))
    relations = result.get('Relations')
    if not doc or not isinstance(relations, list):
        return None
    reports, agendas, items = set(), set(), set()
    for relation in relations:
        if not isinstance(relation, dict) or type(relation.get('ObjectType')) is not int:
            continue
        kind, identity = relation['ObjectType'], valid_uuid(relation.get('ObjectId'))
        if kind == 5 and identity:
            reports.add(identity)
        elif kind == 1 and identity:
            agendas.add(identity)
        elif kind == 2 and identity and valid_uuid(relation.get('AgendaId')):
            agenda = valid_uuid(relation['AgendaId'])
            agendas.add(agenda)
            items.add((agenda, identity))
    if not reports and not agendas:
        return None
    context = {'document_id': doc, 'kind': 'report' if reports else 'agenda',
               'context_id': sorted(reports or agendas)[0], 'source': 'limburg_portal'}
    # Multiple parents can all be valid previews for the same exact document.
    # Prefer a report, then a stable UUID; never combine IDs from different agendas.
    selected_items = sorted(item for item in items if item[0] == context['context_id']) if not reports else []
    if selected_items:
        context['agenda_item_id'] = selected_items[0][1]
    return context


def exact_context(results, doc):
    matches = [r for r in results if isinstance(r, dict) and type(r.get('ObjectType')) is int
               and r['ObjectType'] == 7 and valid_uuid(r.get('ObjectId')) == doc]
    return relation_context(matches[0]) if len(matches) == 1 else None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise PortalError('portal_redirect_refused')


def request_json(data, timeout=10):
    if not 1 <= timeout <= 30:
        raise PortalError('invalid_portal_timeout')
    request = urllib.request.Request(SEARCH, data=json.dumps(data, allow_nan=False).encode(),
        headers={'Content-Type': 'application/json', 'Accept': 'application/json',
                 'User-Agent': 'GovChat-NL-Preview-Resolver/1.0'}, method='POST')
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=timeout) as response:
            if response.geturl() != SEARCH or response.headers.get_content_type() != 'application/json':
                raise PortalError('unexpected_portal_response')
            body = response.read(MAX_BYTES + 1)
            if len(body) > MAX_BYTES:
                raise PortalError('portal_size_budget_exceeded')
            return json.loads(body)
    except PortalError:
        raise
    except Exception:
        raise PortalError('portal_lookup_failed') from None


def search_page(request, query, page=1, order=0, list_ids=()):
    if type(page) is not int or page < 1 or type(order) is not int or order not in (0, 1, 2):
        raise PortalError('invalid_search_bounds')
    if any(not valid_uuid(v) for v in list_ids):
        raise PortalError('invalid_category_id')
    data = request({'Page': page, 'NumberOfItemsPerPage': 100, 'Query': query,
                    'AgendaTypeIds': [], 'ListIds': list(list_ids), 'DateFrom': None, 'DateTo': None,
                    'OrderBy': order, 'ShowDocumentsOnly': True})
    if not isinstance(data, dict) or not isinstance(data.get('Results'), list) or not isinstance(data.get('Pager'), dict):
        raise PortalError('unexpected_search_schema')
    pager = data['Pager']
    fields = ('CurrentPage', 'TotalNumberOfItems', 'TotalNumberOfPages', 'NumberOfItemsPerPage')
    if any(type(pager.get(k)) is not int for k in fields):
        raise PortalError('invalid_search_pager')
    current, total, pages, size = (pager[k] for k in fields)
    rows = data['Results']
    if (current != page or total < 0 or not 1 <= size <= 100 or pages < 0
            or (pages not in (0, 1) if not total else pages != (total + size - 1) // size) or len(rows) > size
            or (total and (page > pages or len(rows) != min(size, total - (page - 1) * size)))
            or (not total and rows)):
        raise PortalError('inconsistent_search_pager')
    return rows, pager


def private_database(path):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    if path.is_symlink():
        raise PortalError('unsafe_database_path')
    fd = os.open(path, os.O_CREAT | os.O_RDWR, 0o600)
    os.close(fd)
    db = sqlite3.connect(path, timeout=30)
    db.execute('PRAGMA synchronous=FULL')
    return db


class PortalResolver:
    def __init__(self, cache_path, request=None, ttl=30 * 86400, max_pages=3):
        if not 1 <= max_pages <= 3 or not 0 <= ttl <= 30 * 86400:
            raise PortalError('invalid_resolver_bounds')
        self.path, self.request = Path(cache_path), request or request_json
        self.ttl, self.max_pages = ttl, max_pages
        self.lock = threading.Lock()
        self.not_before = 0
        self.last_request = 0
        with contextlib.closing(private_database(self.path)) as db:
            db.execute('CREATE TABLE IF NOT EXISTS previews (document_id TEXT PRIMARY KEY, context TEXT, fetched REAL)')
            db.commit()

    def resolve(self, entity_id, title):
        # Includes cache/transport failures: preview enrichment cannot kill ingestion.
        try:
            doc = document_uuid(entity_id)
            if not doc:
                return None, 'unresolved'
            with self.lock, contextlib.closing(private_database(self.path)) as db:
                row = db.execute('SELECT context,fetched FROM previews WHERE document_id=?', (doc,)).fetchone()
                if row and time.time() - row[1] < self.ttl:
                    try:
                        context = json.loads(row[0])
                    except (ValueError, TypeError):
                        context = None
                    if preview_url(context) and context['document_id'] == doc:
                        return context, 'resolved'
                    with db:
                        db.execute('DELETE FROM previews WHERE document_id=?', (doc,))
                if time.monotonic() < self.not_before:
                    return None, 'lookup_failed'
                if not isinstance(title, str) or not title.strip():
                    return None, 'unresolved'
                query = re.sub(r'\.pdf$', '', title.strip(), flags=re.I).replace('_', ' ')[:500]
                matches = []
                baseline = None
                for page in range(1, self.max_pages + 1):
                    time.sleep(max(0, self.last_request + 0.2 - time.monotonic()))
                    self.last_request = time.monotonic()
                    rows, pager = search_page(self.request, query, page)
                    signature = tuple(pager[k] for k in ('TotalNumberOfItems', 'TotalNumberOfPages', 'NumberOfItemsPerPage'))
                    if baseline is not None and baseline != signature:
                        raise PortalError('search_changed_during_lookup')
                    baseline = signature
                    matches.extend(r for r in rows if isinstance(r, dict) and valid_uuid(r.get('ObjectId')) == doc)
                    if page >= pager['TotalNumberOfPages']:
                        break
                    if page == self.max_pages:
                        # Cannot prove unique identity in a truncated candidate list.
                        return None, 'unresolved'
                context = exact_context(matches, doc)
                if context:
                    db.execute('INSERT OR REPLACE INTO previews VALUES(?,?,?)', (doc, json.dumps(context), time.time()))
                    db.commit()
                return context, 'resolved' if context else 'unresolved'
        except Exception:
            self.not_before = time.monotonic() + 30
            return None, 'lookup_failed'


def build_index(path, request=None, list_ids=(), max_pages=1000):
    """Fresh local exact-ID index. Interrupted/changing scans are never consumable.

    Optional category UUIDs are operator supplied, not hardcoded library knowledge.
    Duplicate document IDs across ANY pages are permanently ambiguous in this scan.
    """
    request = request or (lambda data: request_json(data, timeout=30))
    if not 1 <= max_pages <= 10000:
        raise PortalError('invalid_index_page_budget')
    with contextlib.closing(private_database(path)) as db:
        db.executescript('''CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY,value TEXT);
            CREATE TABLE IF NOT EXISTS documents (document_id TEXT PRIMARY KEY,context TEXT,ambiguous INTEGER);
            DELETE FROM metadata; DELETE FROM documents;''')
        db.execute('INSERT INTO metadata VALUES(?,?)', ('complete', 'false'))
        db.commit()
        baseline, seen = None, 0
        for page in range(1, max_pages + 1):
            for attempt in range(2):
                try:
                    rows, pager = search_page(request, '*', page, 2, list_ids)
                    break
                except PortalError as error:
                    if str(error) != 'portal_lookup_failed' or attempt:
                        raise
                    time.sleep(1)
            signature = tuple(pager[k] for k in ('TotalNumberOfItems', 'TotalNumberOfPages', 'NumberOfItemsPerPage'))
            if baseline is not None and signature != baseline:
                raise PortalError('index_changed_during_scan')
            baseline = signature
            with db:
                for row in rows:
                    if (not isinstance(row, dict) or type(row.get('ObjectType')) is not int
                            or row['ObjectType'] != 7 or not valid_uuid(row.get('ObjectId'))):
                        raise PortalError('unexpected_index_document')
                    doc, context = valid_uuid(row['ObjectId']), relation_context(row)
                    db.execute('''INSERT INTO documents VALUES(?,?,0) ON CONFLICT(document_id)
                        DO UPDATE SET context=NULL,ambiguous=1''', (doc, json.dumps(context) if context else None))
                seen += len(rows)
            if page >= pager['TotalNumberOfPages']:
                if seen != pager['TotalNumberOfItems']:
                    raise PortalError('incomplete_portal_index')
                with db:
                    db.executemany('INSERT OR REPLACE INTO metadata VALUES(?,?)',
                        [('complete', 'true'), ('rows', str(seen)), ('pages', str(page)),
                         ('created_at', str(time.time())), ('list_ids', json.dumps(list(list_ids)))])
                return {'portal_rows': seen, 'portal_pages': page,
                        'unique_resolved': db.execute('SELECT count(*) FROM documents WHERE context IS NOT NULL AND ambiguous=0').fetchone()[0]}
            time.sleep(0.2)
        raise PortalError('portal_index_page_budget_exceeded')


class PortalIndex:
    def __init__(self, path):
        self.db = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True)
        if self.db.execute("SELECT value FROM metadata WHERE key='complete'").fetchone() != ('true',):
            self.db.close()
            raise PortalError('incomplete_portal_index')

    def get(self, doc):
        doc = document_uuid(doc)
        row = self.db.execute('SELECT context FROM documents WHERE document_id=? AND ambiguous=0', (doc,)).fetchone()
        context = json.loads(row[0]) if row and row[0] else None
        return context if preview_url(context) and context.get('document_id') == doc else None

    def close(self):
        self.db.close()
