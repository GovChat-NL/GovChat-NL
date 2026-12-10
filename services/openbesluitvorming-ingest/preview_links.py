"""Opt-in iBabs public portal previews, verified by exact document UUID only.

No HTML parsing, redirects, title-based identity, or download-link fallback.
The portal context is derived metadata; it must never rewrite source records.
"""
import contextlib
from dataclasses import dataclass
import hashlib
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

MAX_BYTES = 16 * 1024 * 1024


class PortalError(Exception):
    """Deliberately carries no response bodies, queries or credentials."""


class PreviewConfigError(PortalError, ValueError):
    """Invalid server-owned preview configuration; fatal at startup."""


@dataclass(frozen=True)
class PreviewConfig:
    adapter: str = 'none'
    source_key: str = None
    portal_url: str = None

    def __post_init__(self):
        adapter = self.adapter or 'none'
        if adapter not in ('none', 'ibabs_public_portal'):
            raise PreviewConfigError('OBV_PREVIEW_ADAPTER must be none or ibabs_public_portal')
        object.__setattr__(self, 'adapter', adapter)
        if adapter == 'none':
            object.__setattr__(self, 'source_key', None)
            object.__setattr__(self, 'portal_url', None)
            return
        if not isinstance(self.source_key, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', self.source_key):
            raise PreviewConfigError('OBV_PREVIEW_SOURCE_KEY requires 1-100 ASCII letters, digits, underscores or hyphens')
        if not isinstance(self.portal_url, str) or not re.fullmatch(
                r'https://[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.bestuurlijkeinformatie\.nl/?',
                self.portal_url, re.I) or not self.portal_url.startswith('https://'):
            raise PreviewConfigError('OBV_PREVIEW_PORTAL_URL requires https://<single-label>.bestuurlijkeinformatie.nl without credentials, port, path, query or fragment')
        object.__setattr__(self, 'portal_url', self.portal_url.rstrip('/').lower())

    @property
    def enabled(self):
        return self.adapter != 'none'


def resolve_config(config=None):
    """Resolve only server configuration, never entity/model input."""
    if config is not None:
        if not isinstance(config, PreviewConfig):
            raise PreviewConfigError('preview config must be PreviewConfig')
        return config
    return PreviewConfig(os.getenv('OBV_PREVIEW_ADAPTER', 'none'),
                         os.getenv('OBV_PREVIEW_SOURCE_KEY'), os.getenv('OBV_PREVIEW_PORTAL_URL'))


def require_enabled(config):
    config = resolve_config(config)
    if not config.enabled:
        raise PreviewConfigError('Preview adapter disabled; set OBV_PREVIEW_ADAPTER=ibabs_public_portal, OBV_PREVIEW_SOURCE_KEY and OBV_PREVIEW_PORTAL_URL')
    return config


def entity_parts(entity, kinds='document'):
    if not isinstance(entity, str):
        return None
    match = re.fullmatch(r'(' + kinds + r'):ibabs:(provincie|gemeente|waterschap):([A-Za-z0-9_-]{1,100}):([0-9a-fA-F-]{36})', entity)
    return (match[1], match[2], match[3], valid_uuid(match[4])) if match and valid_uuid(match[4]) else None


def matches_source(entity, config):
    parts = entity_parts(entity)
    return bool(config.enabled and parts and parts[2] == config.source_key)


def bind_context(context, config):
    """Bind pure protocol evidence only at the trusted configured transport boundary."""
    return {**context, 'portal_url': config.portal_url, 'source_key': config.source_key} if context else None


def valid_uuid(value):
    if not isinstance(value, str) or not re.fullmatch(r'[0-9a-fA-F-]{36}', value):
        return None
    try:
        parsed = uuid.UUID(value)
        return str(parsed) if parsed.int else None
    except ValueError:
        return None


def document_uuid(entity):
    parts = entity_parts(entity)
    if parts:
        return parts[3]
    return valid_uuid(entity)


def preview_url(context, config=None):
    config = resolve_config(config)
    if (not config.enabled or not isinstance(context, dict) or context.get('source') != config.adapter
            or context.get('portal_url') != config.portal_url or context.get('source_key') != config.source_key):
        return None
    doc, parent = valid_uuid(context.get('document_id')), valid_uuid(context.get('context_id'))
    kind = context.get('kind')
    item = context.get('agenda_item_id')
    viewer = context.get('viewer_document_id')
    if not doc or not parent or kind not in ('report', 'agenda') or (item is not None and not valid_uuid(item)):
        return None
    if viewer is not None and (kind != 'report' or not valid_uuid(viewer)):
        return None
    # iBabs gives the report copy of an agenda document its own document ID.
    shown = valid_uuid(viewer) if viewer is not None else doc
    url = f'{config.portal_url}/{"Reports" if kind == "report" else "Agenda"}/Document/{parent}?documentId={shown}'
    return url + ('&agendaItemId=' + valid_uuid(item) if kind == 'agenda' and item else '')


def valid_viewer(url, doc, config=None):
    config = resolve_config(config)
    if not config.enabled or not isinstance(url, str) or not valid_uuid(doc) or any(ord(c) < 32 or ord(c) == 127 for c in url):
        return False
    try:
        u = urllib.parse.urlsplit(url)
        match = re.fullmatch(r'/(Agenda|Reports)/Document/([0-9a-fA-F-]{36})', u.path, re.I)
        query = urllib.parse.parse_qs(u.query, keep_blank_values=True)
        return (u.scheme == 'https' and u.netloc.lower() == urllib.parse.urlsplit(config.portal_url).netloc
                and not u.fragment and bool(match) and bool(valid_uuid(match[2]))
                and len(query.get('documentId', [])) == 1
                and valid_uuid(query['documentId'][0]) == doc
                and (not query.get('agendaItemId') or (len(query['agendaItemId']) == 1
                     and bool(valid_uuid(query['agendaItemId'][0])))))
    except ValueError:
        return False


def public_links(entity_id, reference, original, existing=None, config=None):
    config = resolve_config(config)
    doc = document_uuid(entity_id)
    if not doc:
        raise ValueError('invalid_ibabs_document_id')
    if not matches_source(entity_id, config):
        return {'public_url': None, 'original_url': None, 'original_download_url': original,
                'preview_status': 'disabled' if not config.enabled else 'unresolved'}
    for prior in (existing, original):
        if valid_viewer(prior, doc, config):
            return {'public_url': prior, 'original_url': prior, 'original_download_url': original,
                    'preview_status': 'resolved'}
    match = entity_parts(reference, 'meeting|motion')
    document = entity_parts(entity_id)
    parent = match[3] if match and match[1:3] == document[1:3] else None
    url = None
    if parent:
        url = f'{config.portal_url}/{"Agenda" if match[0] == "meeting" else "Reports"}/Document/{parent}?documentId={doc}'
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
               'context_id': sorted(reports or agendas)[0], 'source': 'ibabs_public_portal'}
    # Multiple parents can all be valid previews for the same exact document.
    # Prefer a report, then a stable UUID; never combine IDs from different agendas.
    selected_items = sorted(item for item in items if item[0] == context['context_id']) if not reports else []
    if selected_items:
        context['agenda_item_id'] = selected_items[0][1]
    return context


def _title_key(value):
    return ' '.join(value.split()).casefold() if isinstance(value, str) else ''


def report_twin_context(exact, results):
    """Prefer the report copy of an agenda-only document when it is unambiguous.

    iBabs stores a file on an agenda item and the same file in a report list
    (e.g. "Ingekomen stukken") as two document objects with different IDs. The
    exact document still anchors identity; the report copy must be the only other
    result with the same title and extension that has a report relation.
    """
    context = relation_context(exact)
    if not context or context['kind'] != 'agenda' or not _title_key(exact.get('Title')):
        return context
    twins = {}
    for row in results:
        if not isinstance(row, dict) or type(row.get('ObjectType')) is not int or row['ObjectType'] != 7:
            continue
        identity = valid_uuid(row.get('ObjectId'))
        if (not identity or identity == context['document_id']
                or _title_key(row.get('Title')) != _title_key(exact.get('Title'))
                or _title_key(row.get('Extension')) != _title_key(exact.get('Extension'))):
            continue
        twin = relation_context(row)
        if twin and twin['kind'] == 'report':
            twins[identity] = twin
    return with_report_twin(context, list(twins.values()))


def with_report_twin(context, twins):
    """Use the report viewer of exactly one report copy; otherwise keep the agenda context."""
    twins = [t for t in twins if t and t.get('kind') == 'report' and t.get('document_id') != context.get('document_id')]
    if not context or context.get('kind') != 'agenda' or len({t['document_id'] for t in twins}) != 1:
        return context
    twin = twins[0]
    kept = {k: v for k, v in context.items() if k != 'agenda_item_id'}
    return {**kept, 'kind': 'report', 'context_id': twin['context_id'], 'viewer_document_id': twin['document_id']}


def exact_context(results, doc):
    matches = [r for r in results if isinstance(r, dict) and type(r.get('ObjectType')) is int
               and r['ObjectType'] == 7 and valid_uuid(r.get('ObjectId')) == doc]
    return report_twin_context(matches[0], results) if len(matches) == 1 else None


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise PortalError('portal_redirect_refused')


def request_json(data, timeout=10, config=None):
    config = require_enabled(config)
    search = config.portal_url + '/search/search'
    if not 1 <= timeout <= 30:
        raise PortalError('invalid_portal_timeout')
    request = urllib.request.Request(search, data=json.dumps(data, allow_nan=False).encode(),
        headers={'Content-Type': 'application/json', 'Accept': 'application/json',
                 'User-Agent': 'GovChat-NL-Preview-Resolver/1.0'}, method='POST')
    try:
        with urllib.request.build_opener(NoRedirect()).open(request, timeout=timeout) as response:
            if response.geturl() != search or response.headers.get_content_type() != 'application/json':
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
    def __init__(self, cache_path, request=None, ttl=30 * 86400, max_pages=3, config=None):
        self.config = resolve_config(config)
        if not 1 <= max_pages <= 3 or not 0 <= ttl <= 30 * 86400:
            raise PortalError('invalid_resolver_bounds')
        scope = hashlib.sha256(json.dumps([self.config.adapter, self.config.source_key, self.config.portal_url]).encode()).hexdigest()
        path = Path(cache_path)
        self.path = path.with_name(path.stem + '-' + scope + path.suffix)
        self.request = request or (lambda data: request_json(data, config=self.config))
        self.ttl, self.max_pages = ttl, max_pages
        self.lock = threading.Lock()
        self.not_before = 0
        self.last_request = 0
        if not self.config.enabled:
            return
        with contextlib.closing(private_database(self.path)) as db:
            db.execute('CREATE TABLE IF NOT EXISTS previews (document_id TEXT PRIMARY KEY, context TEXT, fetched REAL)')
            db.commit()

    def resolve(self, entity_id, title):
        if not self.config.enabled:
            return None, 'disabled'
        if not matches_source(entity_id, self.config):
            return None, 'unresolved'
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
                    # Agenda contexts are re-checked: an older lookup did not search for a report copy.
                    if (preview_url(context, self.config) and context['document_id'] == doc
                            and context.get('kind') == 'report'):
                        return context, 'resolved'
                    with db:
                        db.execute('DELETE FROM previews WHERE document_id=?', (doc,))
                if time.monotonic() < self.not_before:
                    return None, 'lookup_failed'
                if not isinstance(title, str) or not title.strip():
                    return None, 'unresolved'
                query = re.sub(r'\.pdf$', '', title.strip(), flags=re.I).replace('_', ' ')[:500]
                rows_seen = []
                baseline = None
                for page in range(1, self.max_pages + 1):
                    time.sleep(max(0, self.last_request + 0.2 - time.monotonic()))
                    self.last_request = time.monotonic()
                    rows, pager = search_page(self.request, query, page)
                    signature = tuple(pager[k] for k in ('TotalNumberOfItems', 'TotalNumberOfPages', 'NumberOfItemsPerPage'))
                    if baseline is not None and baseline != signature:
                        raise PortalError('search_changed_during_lookup')
                    baseline = signature
                    rows_seen.extend(rows)
                    if page >= pager['TotalNumberOfPages']:
                        break
                    if page == self.max_pages:
                        # Cannot prove unique identity in a truncated candidate list.
                        return None, 'unresolved'
                context = bind_context(exact_context(rows_seen, doc), self.config)
                if context:
                    db.execute('INSERT OR REPLACE INTO previews VALUES(?,?,?)', (doc, json.dumps(context), time.time()))
                    db.commit()
                return context, 'resolved' if context else 'unresolved'
        except Exception:
            self.not_before = time.monotonic() + 30
            return None, 'lookup_failed'


def build_index(path, request=None, list_ids=(), max_pages=1000, config=None):
    """Fresh local exact-ID index. Interrupted/changing scans are never consumable.

    Optional category UUIDs are operator supplied, not hardcoded library knowledge.
    Duplicate document IDs across ANY pages are permanently ambiguous in this scan.
    """
    config = require_enabled(config)
    request = request or (lambda data: request_json(data, timeout=30, config=config))
    if not 1 <= max_pages <= 10000:
        raise PortalError('invalid_index_page_budget')
    with contextlib.closing(private_database(path)) as db:
        db.executescript('''CREATE TABLE IF NOT EXISTS metadata (key TEXT PRIMARY KEY,value TEXT);
            CREATE TABLE IF NOT EXISTS documents (document_id TEXT PRIMARY KEY,context TEXT,ambiguous INTEGER);
            CREATE TABLE IF NOT EXISTS titles (document_id TEXT PRIMARY KEY,title_key TEXT,extension TEXT);
            DELETE FROM metadata; DELETE FROM documents; DELETE FROM titles;''')
        db.execute('INSERT INTO metadata VALUES(?,?)', ('complete', 'false'))
        db.executemany('INSERT INTO metadata VALUES(?,?)',
                       [('adapter', config.adapter), ('source_key', config.source_key), ('portal_url', config.portal_url)])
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
                    doc, context = valid_uuid(row['ObjectId']), bind_context(relation_context(row), config)
                    db.execute('''INSERT INTO documents VALUES(?,?,0) ON CONFLICT(document_id)
                        DO UPDATE SET context=NULL,ambiguous=1''', (doc, json.dumps(context) if context else None))
                    db.execute('INSERT OR REPLACE INTO titles VALUES(?,?,?)',
                               (doc, _title_key(row.get('Title')), _title_key(row.get('Extension'))))
                seen += len(rows)
            if page >= pager['TotalNumberOfPages']:
                if seen != pager['TotalNumberOfItems']:
                    raise PortalError('incomplete_portal_index')
                with db:
                    _apply_report_twins(db)
                    db.executemany('INSERT OR REPLACE INTO metadata VALUES(?,?)',
                        [('complete', 'true'), ('rows', str(seen)), ('pages', str(page)),
                         ('created_at', str(time.time())), ('list_ids', json.dumps(list(list_ids)))])
                return {'portal_rows': seen, 'portal_pages': page,
                        'unique_resolved': db.execute('SELECT count(*) FROM documents WHERE context IS NOT NULL AND ambiguous=0').fetchone()[0]}
            time.sleep(0.2)
        raise PortalError('portal_index_page_budget_exceeded')


def _apply_report_twins(db):
    """Point agenda-only documents at the unique report copy with the same title/extension."""
    rows = db.execute('''SELECT d.document_id,d.context,t.title_key,t.extension FROM documents d
        JOIN titles t USING(document_id) WHERE d.ambiguous=0 AND d.context IS NOT NULL AND t.title_key<>?''', ('',)).fetchall()
    reports = {}
    for doc, context, title, extension in rows:
        context = json.loads(context)
        if context.get('kind') == 'report':
            reports.setdefault((title, extension), []).append(context)
    for doc, context, title, extension in rows:
        context = json.loads(context)
        upgraded = with_report_twin(context, reports.get((title, extension), []))
        if upgraded is not context:
            db.execute('UPDATE documents SET context=? WHERE document_id=?', (json.dumps(upgraded), doc))


class PortalIndex:
    def __init__(self, path, config=None):
        self.config = require_enabled(config)
        self.db = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True)
        try:
            metadata = dict(self.db.execute('SELECT key,value FROM metadata'))
            if metadata.get('complete') != 'true':
                raise PortalError('incomplete_portal_index')
            if any(metadata.get(k) != getattr(self.config, k) for k in ('adapter', 'source_key', 'portal_url')):
                raise PortalError('portal_index_config_mismatch')
        except Exception:
            self.db.close()
            raise

    def get(self, doc):
        if entity_parts(doc) and not matches_source(doc, self.config):
            return None
        doc = document_uuid(doc)
        row = self.db.execute('SELECT context FROM documents WHERE document_id=? AND ambiguous=0', (doc,)).fetchone()
        context = json.loads(row[0]) if row and row[0] else None
        return context if preview_url(context, self.config) and context.get('document_id') == doc else None

    def close(self):
        self.db.close()
