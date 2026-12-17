#!/usr/bin/env python3
"""Gevulde Qdrant-collecties delen tussen omgevingen via een private GitHub-repo.

Twee rollen, gekozen met VECTOR_SYNC_MODE:

* ``publish`` (prod): maakt per collectie een native Qdrant-snapshot, knipt die
  in delen onder de 2 GiB-grens van GitHub, voegt een verkleinde kopie van de
  OpenBesluitvorming-ingeststatus en de metadatacatalogus toe en zet alles met
  een manifest als release in de repo. Oude releases worden opgeruimd.
* ``pull`` (dev): haalt de nieuwste release op, controleert elk deel, zet de
  snapshot terug als nieuwe collectie, vergelijkt telling en schema met het
  manifest en zet pas daarna in een keer de alias om. De alias heeft de naam
  van de oorspronkelijke collectie, zodat zoektool en statistieken niets
  hoeven te weten. De vorige versie blijft bewaard als terugvaloptie.

Alleen de standaardbibliotheek. Zie docs/vectordatabases-synchroniseren.md.
"""

import contextlib
import datetime as dt
import gzip
import hashlib
import http.server
import json
import os
import re
import shutil
import sqlite3
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from zoneinfo import ZoneInfo

FORMAT = 'govchat-vector-sync'
FORMAT_VERSION = 1
MANIFEST = 'manifest.json'
NAME = re.compile(r'^[A-Za-z0-9_-]{1,100}$')
REPO = re.compile(r'^[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}$')
TAG = re.compile(r'^[a-z0-9-]{1,40}-\d{8}t\d{6}z$')
STAMP = re.compile(r'^\d{8}t\d{6}z$')
CHUNK = 1024 * 1024
DEFAULT_PART_BYTES = 1900 * 1024 * 1024
GITHUB_ASSET_LIMIT = 2 * 1024 * 1024 * 1024 - 1
STATE_FILES = ('ingest.sqlite', 'metadata-catalog.sqlite')
MARKER = '.vector-sync.json'
SCHEDULES = ('off', 'daily', 'weekly')
SETTING_KEYS = ('schedule', 'hour', 'weekday', 'keep_releases', 'keep_collections', 'pin_tag')
RETRY_SECONDS = 3600


class SyncError(Exception):
    """Een fout met een Nederlandse melding die veilig getoond kan worden."""


def utc_now():
    return dt.datetime.now(dt.timezone.utc)


def iso(moment):
    return moment.astimezone(dt.timezone.utc).replace(microsecond=0).isoformat().replace('+00:00', 'Z')


def log(event, **fields):
    print(json.dumps({'event': event, **fields}, ensure_ascii=False, sort_keys=True), flush=True)


def sha256_file(path):
    digest, size = hashlib.sha256(), 0
    with open(path, 'rb') as handle:
        while block := handle.read(CHUNK):
            digest.update(block)
            size += len(block)
    return size, digest.hexdigest()


def write_json(path, value, mode=0o600):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(f'.{path.name}.{uuid.uuid4().hex}.tmp')
    try:
        with open(temporary, 'w', encoding='utf-8') as handle:
            json.dump(value, handle, ensure_ascii=False, sort_keys=True, indent=1)
        os.chmod(temporary, mode)
        os.replace(temporary, path)
    finally:
        with contextlib.suppress(FileNotFoundError):
            temporary.unlink()


def read_json(path, default):
    try:
        with open(path, encoding='utf-8') as handle:
            value = json.load(handle)
        return value if isinstance(value, type(default)) else default
    except (OSError, ValueError):
        return default


def integer(value, name, minimum, maximum):
    try:
        number = int(str(value).strip())
    except (TypeError, ValueError):
        raise SyncError(f'{name} moet een geheel getal zijn') from None
    if not minimum <= number <= maximum:
        raise SyncError(f'{name} moet tussen {minimum} en {maximum} liggen')
    return number


def validate_setting(key, value):
    if key == 'schedule':
        value = str(value).strip().lower()
        if value not in SCHEDULES:
            raise SyncError('Schema moet off, daily of weekly zijn')
        return value
    if key == 'hour':
        return integer(value, 'Uur', 0, 23)
    if key == 'weekday':
        return integer(value, 'Weekdag', 1, 7)
    if key == 'keep_releases':
        return integer(value, 'Aantal te bewaren releases', 1, 52)
    if key == 'keep_collections':
        return integer(value, 'Aantal te bewaren vorige collecties', 0, 5)
    if key == 'pin_tag':
        value = str(value or '').strip()
        if value and not TAG.match(value):
            raise SyncError('Vastgezette tag heeft een onbekende vorm')
        return value
    raise SyncError('Onbekende instelling')


ENV_NAMES = {'schedule': 'VECTOR_SYNC_SCHEDULE', 'hour': 'VECTOR_SYNC_HOUR', 'weekday': 'VECTOR_SYNC_WEEKDAY',
             'keep_releases': 'VECTOR_SYNC_KEEP_RELEASES', 'keep_collections': 'VECTOR_SYNC_KEEP_COLLECTIONS',
             'pin_tag': 'VECTOR_SYNC_PIN_TAG'}
DEFAULTS = {'schedule': 'off', 'hour': 5, 'weekday': 7, 'keep_releases': 4, 'keep_collections': 1, 'pin_tag': ''}


class Config:
    """Vaste instellingen uit de omgeving; het schema kan het beheerpaneel overschrijven."""

    def __init__(self, env=None):
        env = os.environ if env is None else env
        self.env = env
        self.mode = (env.get('VECTOR_SYNC_MODE') or 'off').strip().lower()
        if self.mode not in ('off', 'publish', 'pull'):
            raise SyncError('VECTOR_SYNC_MODE moet off, publish of pull zijn')
        self.repo = (env.get('VECTOR_SYNC_REPO') or '').strip()
        if self.repo and not REPO.match(self.repo):
            raise SyncError('VECTOR_SYNC_REPO moet de vorm eigenaar/repository hebben')
        self.token = (env.get('VECTOR_SYNC_GITHUB_TOKEN') or '').strip()
        token_file = (env.get('VECTOR_SYNC_GITHUB_TOKEN_FILE') or '').strip()
        if not self.token and token_file:
            with contextlib.suppress(OSError):
                self.token = Path(token_file).read_text(encoding='utf-8').strip()
        self.collections = [c.strip() for c in (env.get('VECTOR_SYNC_COLLECTIONS') or '').split(',') if c.strip()]
        for name in self.collections:
            if not NAME.match(name) or '__' in name:
                raise SyncError('VECTOR_SYNC_COLLECTIONS bevat een ongeldige collectienaam')
        self.prefix = (env.get('VECTOR_SYNC_TAG_PREFIX') or 'vectoren').strip().lower()
        if not re.fullmatch(r'[a-z0-9-]{1,24}', self.prefix):
            raise SyncError('VECTOR_SYNC_TAG_PREFIX mag alleen kleine letters, cijfers en - bevatten')
        self.qdrant = (env.get('VECTOR_SYNC_QDRANT_URL') or 'http://qdrant:6333').rstrip('/')
        self.qdrant_key = (env.get('VECTOR_SYNC_QDRANT_API_KEY') or '').strip()
        self.api = (env.get('VECTOR_SYNC_GITHUB_API_URL') or 'https://api.github.com').rstrip('/')
        self.uploads = (env.get('VECTOR_SYNC_GITHUB_UPLOADS_URL') or 'https://uploads.github.com').rstrip('/')
        self.state_dir = (env.get('VECTOR_SYNC_OBV_STATE_DIR') or '').strip()
        self.work_dir = Path(env.get('VECTOR_SYNC_WORK_DIR') or '/work')
        self.data_dir = Path(env.get('VECTOR_SYNC_DATA_DIR') or '/data')
        self.part_bytes = integer(env.get('VECTOR_SYNC_PART_BYTES') or DEFAULT_PART_BYTES, 'VECTOR_SYNC_PART_BYTES',
                                  1024, GITHUB_ASSET_LIMIT)
        self.replace_existing = (env.get('VECTOR_SYNC_REPLACE_EXISTING') or '').strip().lower() == 'true'
        self.timezone = ZoneInfo((env.get('VECTOR_SYNC_TIMEZONE') or 'Europe/Amsterdam').strip())
        self.api_token = (env.get('VECTOR_SYNC_API_TOKEN') or '').strip()
        self.port = integer(env.get('VECTOR_SYNC_PORT') or 8093, 'VECTOR_SYNC_PORT', 1, 65535)
        self.ready_timeout = integer(env.get('VECTOR_SYNC_READY_TIMEOUT_SECONDS') or 3600, 'wachttijd', 10, 86400)
        self.env_settings = {}
        for key, name in ENV_NAMES.items():
            raw = env.get(name)
            if raw is not None and str(raw).strip() != '':
                self.env_settings[key] = validate_setting(key, raw)

    def settings(self):
        """Effectieve schema-instellingen met per sleutel de herkomst."""
        overrides = read_json(self.data_dir / 'settings.json', {})
        values, sources = {}, {}
        for key in SETTING_KEYS:
            if key in overrides:
                try:
                    values[key], sources[key] = validate_setting(key, overrides[key]), 'admin'
                    continue
                except SyncError:
                    pass
            if key in self.env_settings:
                values[key], sources[key] = self.env_settings[key], 'environment'
            else:
                values[key], sources[key] = DEFAULTS[key], 'default'
        return values, sources

    def save_settings(self, changes):
        if not isinstance(changes, dict) or not changes or set(changes) - set(SETTING_KEYS):
            raise SyncError('Alleen ' + ', '.join(SETTING_KEYS) + ' kunnen worden aangepast')
        current = read_json(self.data_dir / 'settings.json', {})
        for key, value in changes.items():
            if value is None:
                current.pop(key, None)
            else:
                current[key] = validate_setting(key, value)
        write_json(self.data_dir / 'settings.json', {k: current[k] for k in SETTING_KEYS if k in current})

    def reset_settings(self):
        with contextlib.suppress(FileNotFoundError):
            (self.data_dir / 'settings.json').unlink()

    def require(self, mode):
        if self.mode != mode:
            raise SyncError(f'Deze server staat niet op VECTOR_SYNC_MODE={mode}')
        if not self.repo or not self.token:
            raise SyncError('VECTOR_SYNC_REPO en VECTOR_SYNC_GITHUB_TOKEN zijn nodig')
        if mode == 'publish' and not self.collections:
            raise SyncError('VECTOR_SYNC_COLLECTIONS is leeg')


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class HTTP:
    def __init__(self, opener=None):
        self.opener = opener or urllib.request.build_opener(NoRedirect)
        self.plain = urllib.request.build_opener()

    def open(self, url, method='GET', body=None, headers=None, timeout=300, length=None):
        request = urllib.request.Request(url, data=body, method=method, headers=dict(headers or {}))
        if length is not None:
            request.add_header('Content-Length', str(length))
        return self.opener.open(request, timeout=timeout)

    def json(self, url, method='GET', payload=None, headers=None, timeout=300):
        body = None if payload is None else json.dumps(payload).encode('utf-8')
        headers = dict(headers or {})
        if body is not None:
            headers['Content-Type'] = 'application/json'
        try:
            with self.open(url, method, body, headers, timeout) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else {}
        except urllib.error.HTTPError as error:
            raw = error.read(4096)
            try:
                detail = json.loads(raw)
            except ValueError:
                detail = {}
            return error.code, detail


class MultipartFile:
    """Leesbaar object dat een bestand als multipart/form-data streamt."""

    def __init__(self, path, field, filename):
        self.boundary = uuid.uuid4().hex
        self.head = (f'--{self.boundary}\r\nContent-Disposition: form-data; name="{field}"; filename="{filename}"\r\n'
                     'Content-Type: application/octet-stream\r\n\r\n').encode()
        self.tail = f'\r\n--{self.boundary}--\r\n'.encode()
        self.handle = open(path, 'rb')
        self.length = len(self.head) + os.path.getsize(path) + len(self.tail)
        self.stage = 0

    def read(self, size=-1):
        size = CHUNK if size is None or size < 0 else size
        if self.stage == 0:
            self.stage = 1
            return self.head
        if self.stage == 1:
            block = self.handle.read(size)
            if block:
                return block
            self.stage = 2
            return self.tail
        return b''

    def close(self):
        self.handle.close()


class Qdrant:
    def __init__(self, config, http=None):
        self.base = config.qdrant
        self.headers = {'api-key': config.qdrant_key} if config.qdrant_key else {}
        self.http = http or HTTP()

    def url(self, path):
        return self.base + path

    def call(self, path, method='GET', payload=None, timeout=300, allow=(200,)):
        status, body = self.http.json(self.url(path), method, payload, self.headers, timeout)
        if status not in allow:
            raise SyncError(f'Qdrant gaf status {status} op {method} {path.split("?")[0]}')
        return body.get('result') if isinstance(body, dict) else None

    def version(self):
        status, body = self.http.json(self.url('/'), headers=self.headers, timeout=30)
        if status != 200 or not isinstance(body, dict) or not body.get('version'):
            raise SyncError('Qdrant-versie niet leesbaar')
        return str(body['version'])

    def collections(self):
        return {item['name'] for item in (self.call('/collections') or {}).get('collections', [])}

    def aliases(self):
        return {item['alias_name']: item['collection_name'] for item in (self.call('/aliases') or {}).get('aliases', [])}

    def info(self, name):
        return self.call('/collections/' + urllib.parse.quote(name, safe=''))

    def count(self, name):
        return int(self.call('/collections/' + urllib.parse.quote(name, safe='') + '/points/count', 'POST',
                             {'exact': True}, timeout=600)['count'])

    def create_snapshot(self, name):
        result = self.call('/collections/' + urllib.parse.quote(name, safe='') + '/snapshots?wait=true', 'POST',
                           timeout=6 * 3600)
        if not isinstance(result, dict) or not result.get('name'):
            raise SyncError('Qdrant gaf geen snapshotnaam terug')
        return result['name']

    def delete_snapshot(self, name, snapshot):
        self.call('/collections/' + urllib.parse.quote(name, safe='') + '/snapshots/' +
                  urllib.parse.quote(snapshot, safe='') + '?wait=true', 'DELETE', allow=(200, 404))

    def download_snapshot(self, name, snapshot):
        url = self.url('/collections/' + urllib.parse.quote(name, safe='') + '/snapshots/' +
                       urllib.parse.quote(snapshot, safe=''))
        try:
            return self.http.open(url, headers=self.headers, timeout=6 * 3600)
        except urllib.error.HTTPError as error:
            raise SyncError(f'Snapshot downloaden uit Qdrant gaf status {error.code}') from None

    def upload_snapshot(self, name, path):
        body = MultipartFile(path, 'snapshot', 'snapshot.snapshot')
        url = self.url('/collections/' + urllib.parse.quote(name, safe='') + '/snapshots/upload?wait=true&priority=snapshot')
        headers = {**self.headers, 'Content-Type': f'multipart/form-data; boundary={body.boundary}'}
        try:
            with self.http.open(url, 'POST', body, headers, timeout=6 * 3600, length=body.length) as response:
                response.read()
        except urllib.error.HTTPError as error:
            raise SyncError(f'Snapshot terugzetten in Qdrant gaf status {error.code}') from None
        finally:
            body.close()

    def delete_collection(self, name):
        self.call('/collections/' + urllib.parse.quote(name, safe=''), 'DELETE', timeout=600, allow=(200, 404))

    def update_aliases(self, actions):
        self.call('/collections/aliases', 'POST', {'actions': actions}, timeout=120)


class GitHub:
    def __init__(self, config, http=None):
        self.repo = config.repo
        self.api = config.api
        self.uploads = config.uploads
        self.headers = {'Authorization': f'Bearer {config.token}', 'Accept': 'application/vnd.github+json',
                        'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'govchat-vector-sync'}
        self.http = http or HTTP()

    def call(self, path, method='GET', payload=None, allow=(200,)):
        status, body = self.http.json(self.api + path, method, payload, self.headers, 120)
        if status not in allow:
            hint = ' (controleer token en rechten op de repository)' if status in (401, 403, 404) else ''
            raise SyncError(f'GitHub gaf status {status} op {method} {path.split("?")[0].replace(self.repo, "<repo>")}{hint}')
        return body

    def releases(self):
        result, page = [], 1
        while True:
            batch = self.call(f'/repos/{self.repo}/releases?per_page=100&page={page}')
            if not isinstance(batch, list):
                raise SyncError('GitHub gaf een onverwacht antwoord op de lijst met releases')
            result.extend(batch)
            if len(batch) < 100 or page >= 20:
                return result
            page += 1

    def create_release(self, tag, name, body):
        return self.call(f'/repos/{self.repo}/releases', 'POST',
                         {'tag_name': tag, 'name': name, 'body': body, 'draft': True}, allow=(201,))

    def publish_release(self, release_id):
        return self.call(f'/repos/{self.repo}/releases/{release_id}', 'PATCH', {'draft': False})

    def delete_release(self, release):
        self.call(f'/repos/{self.repo}/releases/{release["id"]}', 'DELETE', allow=(204, 404))
        tag = release.get('tag_name')
        if tag and TAG.match(tag):
            self.call(f'/repos/{self.repo}/git/refs/tags/{tag}', 'DELETE', allow=(204, 404, 422))

    def upload_asset(self, release_id, path, name):
        size = os.path.getsize(path)
        if size > GITHUB_ASSET_LIMIT:
            raise SyncError('Een deel is groter dan GitHub toestaat')
        url = f'{self.uploads}/repos/{self.repo}/releases/{release_id}/assets?name={urllib.parse.quote(name)}'
        headers = {**self.headers, 'Content-Type': 'application/octet-stream'}
        for attempt in range(3):
            try:
                with open(path, 'rb') as handle, \
                        self.http.open(url, 'POST', handle, headers, timeout=6 * 3600, length=size) as response:
                    if response.status == 201:
                        return json.loads(response.read())
            except (urllib.error.URLError, OSError) as error:
                if isinstance(error, urllib.error.HTTPError) and error.code < 500:
                    raise SyncError(f'Uploaden van {name} naar GitHub gaf status {error.code}') from None
                log('vector_sync_upload_retry', asset=name, attempt=attempt + 1)
                time.sleep(10 * (attempt + 1))
        raise SyncError(f'Uploaden van {name} naar GitHub is na drie pogingen mislukt')

    def download_asset(self, asset, target):
        """Download via de API; volgt de doorverwijzing zonder het token mee te sturen."""
        url = f'{self.api}/repos/{self.repo}/releases/assets/{int(asset["id"])}'
        headers = {**self.headers, 'Accept': 'application/octet-stream'}
        for attempt in range(3):
            try:
                try:
                    response = self.http.open(url, headers=headers, timeout=600)
                except urllib.error.HTTPError as error:
                    if error.code not in (301, 302, 303, 307, 308) or not error.headers.get('Location'):
                        raise
                    location = error.headers['Location']
                    if not location.startswith('https://') and not location.startswith(self.api):
                        raise SyncError('GitHub verwees naar een onveilige downloadlocatie') from None
                    response = self.http.plain.open(urllib.request.Request(location, headers={'User-Agent': 'govchat-vector-sync'}),
                                                    timeout=600)
                digest, size = hashlib.sha256(), 0
                with response, open(target, 'wb') as handle:
                    while block := response.read(CHUNK):
                        handle.write(block)
                        digest.update(block)
                        size += len(block)
                return size, digest.hexdigest()
            except urllib.error.HTTPError as error:
                if error.code < 500:
                    raise SyncError(f'Downloaden van {asset.get("name")} gaf status {error.code}') from None
            except (urllib.error.URLError, OSError):
                pass
            log('vector_sync_download_retry', asset=asset.get('name'), attempt=attempt + 1)
            time.sleep(10 * (attempt + 1))
        raise SyncError(f'Downloaden van {asset.get("name")} is na drie pogingen mislukt')

    def download_json(self, asset, work):
        path = Path(work) / f'.{uuid.uuid4().hex}.json'
        try:
            size, _ = self.download_asset(asset, path)
            if size > 4 * 1024 * 1024:
                raise SyncError('Manifest is te groot')
            return json.loads(path.read_text(encoding='utf-8'))
        except ValueError:
            raise SyncError('Manifest is geen geldige JSON') from None
        finally:
            with contextlib.suppress(FileNotFoundError):
                path.unlink()


@contextlib.contextmanager
def state_lock(directory, exclusive, wait_seconds=0):
    """Neemt dezelfde kernel-lock als de OBV-worker. Maakt het lockbestand nooit opnieuw aan."""
    import fcntl
    path = Path(directory) / 'worker.lock'
    if path.is_symlink():
        raise SyncError('worker.lock mag geen symlink zijn')
    if exclusive and not path.exists():
        path.touch(mode=0o644)
    if not path.exists():
        yield False
        return
    with open(path, 'rb') as handle:
        deadline = time.monotonic() + wait_seconds
        while True:
            try:
                fcntl.flock(handle, (fcntl.LOCK_EX if exclusive else fcntl.LOCK_SH) | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise SyncError('De OBV-ingest is bezig; probeer het later opnieuw') from None
                time.sleep(2)
        try:
            yield True
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def open_readonly(path):
    path = Path(path)
    wal = path.with_name(path.name + '-wal')
    immutable = not wal.exists() or wal.stat().st_size == 0
    uri = path.resolve().as_uri() + '?mode=ro' + ('&immutable=1' if immutable else '')
    db = sqlite3.connect(uri, uri=True, timeout=5)
    db.execute('PRAGMA query_only=ON')
    return db


def reduced_ingest_state(source, target, collections):
    """Kopieert alleen wat de statistiekdienst leest: runs, verversgeneraties en documentstatus."""
    with contextlib.closing(open_readonly(source)) as db, contextlib.closing(sqlite3.connect(target)) as out:
        tables = dict(db.execute("SELECT name, sql FROM sqlite_master WHERE type='table'").fetchall())
        if 'runs' not in tables or 'documents' not in tables:
            raise SyncError('De ingeststatus mist de tabellen runs of documents')
        placeholders = ','.join('?' * len(collections))
        runs = db.execute(f'SELECT * FROM runs WHERE collection IN ({placeholders})', collections)
        columns = [c[0] for c in runs.description]
        rows = runs.fetchall()
        out.execute(tables['runs'])
        out.executemany(f'INSERT INTO runs ({",".join(columns)}) VALUES ({",".join("?" * len(columns))})', rows)
        run_ids = [row[columns.index('id')] for row in rows]
        summary = [{'id': row[columns.index('id')], 'collection': row[columns.index('collection')],
                    'source': row[columns.index('source')]} for row in rows]
        out.execute('CREATE TABLE documents (run_id TEXT NOT NULL, entity_id TEXT NOT NULL, status TEXT, has_vector INTEGER)')
        if 'refresh_generations' in tables:
            out.execute(tables['refresh_generations'])
        if run_ids:
            marks = ','.join('?' * len(run_ids))
            cursor = db.execute(f'SELECT run_id, entity_id, status, has_vector FROM documents WHERE run_id IN ({marks})', run_ids)
            while batch := cursor.fetchmany(10000):
                out.executemany('INSERT INTO documents VALUES (?,?,?,?)', batch)
            if 'refresh_generations' in tables:
                cursor = db.execute(f'SELECT * FROM refresh_generations WHERE run_id IN ({marks})', run_ids)
                names = [c[0] for c in cursor.description]
                out.executemany(f'INSERT INTO refresh_generations ({",".join(names)}) VALUES ({",".join("?" * len(names))})',
                                cursor.fetchall())
        out.execute('CREATE INDEX documents_run_status ON documents(run_id, status)')
        out.commit()
        out.execute('VACUUM')
    return summary


def backup_sqlite(source, target):
    with contextlib.closing(open_readonly(source)) as db, contextlib.closing(sqlite3.connect(target)) as out:
        db.backup(out)


def gzip_file(source, target):
    with open(source, 'rb') as handle, gzip.open(target, 'wb', compresslevel=6) as out:
        shutil.copyfileobj(handle, out, CHUNK)


def gunzip_file(source, target):
    digest, size = hashlib.sha256(), 0
    with gzip.open(source, 'rb') as handle, open(target, 'wb') as out:
        while block := handle.read(CHUNK):
            out.write(block)
            digest.update(block)
            size += len(block)
    return size, digest.hexdigest()


def split_stream(stream, directory, prefix, part_bytes):
    """Schrijft een stroom in delen weg en geeft per deel grootte en hash terug."""
    parts, whole, total, index = [], hashlib.sha256(), 0, 0
    block = stream.read(CHUNK)
    while block:
        index += 1
        name = f'{prefix}.part{index:03d}'
        digest, size = hashlib.sha256(), 0
        with open(Path(directory) / name, 'wb') as handle:
            while block and size < part_bytes:
                piece = block[:part_bytes - size]
                rest = block[len(piece):]
                handle.write(piece)
                digest.update(piece)
                whole.update(piece)
                size += len(piece)
                block = rest or stream.read(CHUNK)
        parts.append({'name': name, 'bytes': size, 'sha256': digest.hexdigest()})
        total += size
    if not parts:
        raise SyncError('Qdrant gaf een lege snapshot terug')
    return parts, total, whole.hexdigest()


def vectors_config(info):
    params = ((info or {}).get('config') or {}).get('params') or {}
    return {'vectors': params.get('vectors'), 'sparse_vectors': params.get('sparse_vectors')}


def major_minor(version):
    return '.'.join(str(version).split('.')[:2])


def stamp_of(tag):
    return tag.rsplit('-', 1)[-1]


class Syncer:
    def __init__(self, config, qdrant=None, github=None, clock=utc_now):
        self.config = config
        self.qdrant = qdrant or Qdrant(config)
        self.github = github or GitHub(config)
        self.clock = clock
        self.lock = threading.Lock()

    # ------------------------------------------------------------------ status
    @property
    def status_file(self):
        return self.config.data_dir / 'status.json'

    def status(self):
        return read_json(self.status_file, {})

    def update_status(self, **changes):
        status = self.status()
        status.update(changes)
        write_json(self.status_file, status, 0o644)
        return status

    @contextlib.contextmanager
    def process_lock(self):
        """Eén ronde tegelijk, ook als iemand naast de dienst een los commando start."""
        import fcntl
        self.config.data_dir.mkdir(parents=True, exist_ok=True)
        with open(self.config.data_dir / 'run.lock', 'a+b') as handle:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise SyncError('Er loopt al een synchronisatie') from None
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

    def run(self, action):
        if not self.lock.acquire(blocking=False):
            raise SyncError('Er loopt al een synchronisatie')
        try:
            with self.process_lock():
                return self._run(action)
        finally:
            self.lock.release()

    def _run(self, action):
        started = self.clock()
        try:
            self.update_status(current={'action': action, 'started_at': iso(started)})
            log('vector_sync_start', action=action)
            if action == 'publish':
                result = self.publish()
            elif action == 'pull':
                result = self.pull()
            elif action == 'rollback':
                result = self.rollback()
            else:
                raise SyncError('Onbekende actie')
            entry = {'action': action, 'result': 'ok', 'started_at': iso(started), 'ended_at': iso(self.clock()), **result}
            self.update_status(current=None, last_run=entry, last_success=entry)
            log('vector_sync_done', **entry)
            return entry
        except Exception as error:  # noqa: BLE001 - elke fout moet in de status komen
            message = str(error) if isinstance(error, SyncError) else f'Onverwachte fout: {type(error).__name__}'
            entry = {'action': action, 'result': 'error', 'message': message[:500],
                     'started_at': iso(started), 'ended_at': iso(self.clock())}
            self.update_status(current=None, last_run=entry)
            log('vector_sync_error', **entry)
            raise SyncError(message) from error

    # ----------------------------------------------------------------- publish
    def publish(self):
        config = self.config
        config.require('publish')
        settings, _ = config.settings()
        now = self.clock()
        tag = f'{config.prefix}-{now.strftime("%Y%m%dt%H%M%Sz").lower()}'
        work = config.work_dir / f'publish-{uuid.uuid4().hex}'
        work.mkdir(parents=True)
        try:
            qdrant_version = self.qdrant.version()
            aliases = self.qdrant.aliases()
            existing = self.qdrant.collections()
            entries, assets = [], []
            lock_dir = config.state_dir if config.state_dir and Path(config.state_dir).is_dir() else None
            with (state_lock(lock_dir, exclusive=False) if lock_dir else contextlib.nullcontext()):
                for name in config.collections:
                    physical = aliases.get(name, name)
                    if physical not in existing:
                        raise SyncError(f'Collectie {name} bestaat niet in Qdrant')
                    info = self.qdrant.info(physical)
                    snapshot = self.qdrant.create_snapshot(physical)
                    try:
                        with self.qdrant.download_snapshot(physical, snapshot) as stream:
                            parts, total, digest = split_stream(stream, work, f'{name}.snapshot', config.part_bytes)
                    finally:
                        self.qdrant.delete_snapshot(physical, snapshot)
                    points = self.qdrant.count(physical)
                    entries.append({'name': name, 'points_count': points, 'config': vectors_config(info),
                                    'snapshot': {'bytes': total, 'sha256': digest, 'parts': parts}})
                    assets.extend(part['name'] for part in parts)
                state = self.collect_state(work, assets) if lock_dir else None
            manifest = {'format': FORMAT, 'format_version': FORMAT_VERSION, 'tag': tag, 'created_at': iso(now),
                        'qdrant_version': qdrant_version, 'collections': entries, 'state': state,
                        'embedding_model': (config.env.get('VECTOR_SYNC_EMBEDDING_LABEL') or '').strip()[:100]}
            write_json(work / MANIFEST, manifest, 0o644)
            total = sum(entry['snapshot']['bytes'] for entry in entries)
            body = ('Gemaakt door GovChat-NL vector-sync. Niet met de hand aanpassen.\n\n' +
                    '\n'.join(f'- {e["name"]}: {e["points_count"]} punten, {len(e["snapshot"]["parts"])} delen'
                              for e in entries))
            release = self.github.create_release(tag, tag, body)
            try:
                for name in [MANIFEST, *assets]:
                    self.github.upload_asset(release['id'], work / name, name)
                    (work / name).unlink()
                self.github.publish_release(release['id'])
            except Exception:
                with contextlib.suppress(Exception):
                    self.github.delete_release(release)
                raise
            removed = self.prune_releases(settings['keep_releases'], keep=tag)
            return {'tag': tag, 'collections': [{'name': e['name'], 'points_count': e['points_count']} for e in entries],
                    'bytes': total, 'removed_releases': removed}
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def collect_state(self, work, assets):
        root = Path(self.config.state_dir)
        database = root / 'ingest.sqlite'
        if not database.is_file() or database.is_symlink():
            return None
        files, runs = [], []
        for name in STATE_FILES:
            source = root / name
            if not source.is_file() or source.is_symlink():
                continue
            plain = work / name
            if name == 'ingest.sqlite':
                runs = reduced_ingest_state(source, plain, self.config.collections)
            else:
                backup_sqlite(source, plain)
            size, digest = sha256_file(plain)
            asset = f'obv-{name}.gz'
            gzip_file(plain, work / asset)
            plain.unlink()
            asset_size, asset_digest = sha256_file(work / asset)
            files.append({'name': name, 'asset': asset, 'bytes': size, 'sha256': digest,
                          'asset_bytes': asset_size, 'asset_sha256': asset_digest})
            assets.append(asset)
        return {'files': files, 'runs': runs}

    def prune_releases(self, keep_count, keep):
        ours = [r for r in self.github.releases()
                if not r.get('draft') and TAG.match(str(r.get('tag_name', ''))) and r['tag_name'].startswith(self.config.prefix + '-')]
        ours.sort(key=lambda r: stamp_of(r['tag_name']), reverse=True)
        removed = []
        for release in ours[keep_count:]:
            if release['tag_name'] == keep:
                continue
            self.github.delete_release(release)
            removed.append(release['tag_name'])
        return removed

    # -------------------------------------------------------------------- pull
    def choose_release(self, pin):
        releases = [r for r in self.github.releases()
                    if not r.get('draft') and not r.get('prerelease') and TAG.match(str(r.get('tag_name', '')))
                    and r['tag_name'].startswith(self.config.prefix + '-')]
        if pin:
            releases = [r for r in releases if r['tag_name'] == pin]
            if not releases:
                raise SyncError('De vastgezette release bestaat niet (meer)')
        if not releases:
            raise SyncError('Er staat nog geen release in de repository')
        return max(releases, key=lambda r: stamp_of(r['tag_name']))

    def validate_manifest(self, manifest, release):
        if not isinstance(manifest, dict) or manifest.get('format') != FORMAT or manifest.get('format_version') != FORMAT_VERSION:
            raise SyncError('Het manifest heeft een onbekend formaat')
        if manifest.get('tag') != release['tag_name']:
            raise SyncError('Het manifest hoort bij een andere release')
        names = {a['name'] for a in release.get('assets', [])}
        collections = manifest.get('collections')
        if not isinstance(collections, list) or not collections:
            raise SyncError('Het manifest bevat geen collecties')
        for entry in collections:
            if not isinstance(entry, dict) or not NAME.match(str(entry.get('name', ''))) or '__' in entry['name']:
                raise SyncError('Het manifest bevat een ongeldige collectienaam')
            parts = (entry.get('snapshot') or {}).get('parts')
            if not isinstance(parts, list) or not parts:
                raise SyncError('Het manifest mist snapshotdelen')
            for part in parts:
                if part.get('name') not in names or not re.fullmatch(r'[0-9a-f]{64}', str(part.get('sha256', ''))):
                    raise SyncError('Een snapshotdeel uit het manifest ontbreekt in de release')
        state = manifest.get('state')
        if state:
            for item in state.get('files', []):
                if item.get('name') not in STATE_FILES or item.get('asset') not in names:
                    raise SyncError('Het manifest noemt een onbekend statusbestand')
        return collections

    def pull(self):
        config = self.config
        config.require('pull')
        settings, _ = config.settings()
        release = self.choose_release(settings['pin_tag'])
        tag = release['tag_name']
        status = self.status()
        if status.get('active_tag') == tag:
            return {'tag': tag, 'skipped': 'al actief'}
        config.work_dir.mkdir(parents=True, exist_ok=True)
        assets = {a['name']: a for a in release.get('assets', [])}
        if MANIFEST not in assets:
            raise SyncError('De release mist manifest.json')
        manifest = self.github.download_json(assets[MANIFEST], config.work_dir)
        collections = self.validate_manifest(manifest, release)
        local_version = self.qdrant.version()
        if major_minor(local_version) != major_minor(manifest.get('qdrant_version')):
            raise SyncError(f'Qdrant-versie verschilt: release {manifest.get("qdrant_version")}, hier {local_version}')
        needed = sum(int(e['snapshot']['bytes']) for e in collections)
        largest = max(int(e['snapshot']['bytes']) for e in collections)
        free = shutil.disk_usage(config.work_dir).free
        if free < largest * 1.1 + 256 * 1024 * 1024:
            raise SyncError(f'Te weinig vrije ruimte in de werkmap: {free // 2**30} GiB vrij, ongeveer {largest // 2**30 + 1} GiB nodig')
        self.preflight(collections, manifest)
        stamp = stamp_of(tag)
        activated = []
        for entry in collections:
            activated.append(self.restore_collection(entry, assets, stamp))
        if manifest.get('state') and config.state_dir:
            self.install_state(manifest['state'], assets, tag)
        previous = status.get('active', {})
        for item in activated:
            self.switch_alias(item['alias'], item['collection'])
        removed = []
        for item in activated:
            removed.extend(self.prune_collections(item['alias'], item['collection'], settings['keep_collections']))
        active = {item['alias']: item['collection'] for item in activated}
        self.update_status(active_tag=tag, active=active,
                           previous={k: v for k, v in previous.items() if k in active and v != active[k]})
        return {'tag': tag, 'collections': activated, 'bytes': needed, 'removed_collections': removed}

    def preflight(self, collections, manifest):
        """Weigert vóór het downloaden wat later toch zou stranden."""
        if self.config.replace_existing:
            return
        existing = self.qdrant.collections()
        for entry in collections:
            if entry['name'] in existing:
                raise SyncError(f'{entry["name"]} bestaat hier als gewone collectie. Zet VECTOR_SYNC_REPLACE_EXISTING=true '
                                'om die eenmalig te vervangen door de gedeelde versie')
        if manifest.get('state') and self.config.state_dir:
            root = Path(self.config.state_dir)
            if (root / 'ingest.sqlite').exists() and not (root / MARKER).is_file():
                raise SyncError('De OBV-statusmap bevat een eigen ingeststatus. Zet VECTOR_SYNC_REPLACE_EXISTING=true '
                                'om die eenmalig opzij te zetten')

    def restore_collection(self, entry, assets, stamp):
        name = entry['name']
        target = f'{name}__{stamp}'
        if target in self.qdrant.collections():
            if target in self.qdrant.aliases().values():
                raise SyncError(f'Collectie {target} is al in gebruik')
            # Overblijfsel van een eerdere, afgebroken poging met dezelfde release.
            self.qdrant.delete_collection(target)
        work = self.config.work_dir / f'pull-{uuid.uuid4().hex}'
        work.mkdir(parents=True)
        snapshot = work / 'snapshot.snapshot'
        try:
            whole, total = hashlib.sha256(), 0
            with open(snapshot, 'wb') as out:
                for part in entry['snapshot']['parts']:
                    piece = work / 'part'
                    size, digest = self.github.download_asset(assets[part['name']], piece)
                    if size != int(part['bytes']) or digest != part['sha256']:
                        raise SyncError(f'Deel {part["name"]} is beschadigd (grootte of SHA-256 klopt niet)')
                    with open(piece, 'rb') as handle:
                        while block := handle.read(CHUNK):
                            out.write(block)
                            whole.update(block)
                    total += size
                    piece.unlink()
            if total != int(entry['snapshot']['bytes']) or whole.hexdigest() != entry['snapshot']['sha256']:
                raise SyncError(f'Snapshot van {name} klopt na samenvoegen niet met het manifest')
            try:
                self.qdrant.upload_snapshot(target, snapshot)
                self.wait_ready(target)
                info = self.qdrant.info(target)
                if vectors_config(info) != entry.get('config'):
                    raise SyncError(f'Vectorconfiguratie van {target} wijkt af van het manifest')
                points = self.qdrant.count(target)
                if points != int(entry['points_count']):
                    raise SyncError(f'{target} heeft {points} punten, het manifest {entry["points_count"]}')
            except Exception:
                with contextlib.suppress(Exception):
                    self.qdrant.delete_collection(target)
                raise
            return {'alias': name, 'collection': target, 'points_count': points}
        finally:
            shutil.rmtree(work, ignore_errors=True)

    def wait_ready(self, name):
        deadline = time.monotonic() + self.config.ready_timeout
        while True:
            info = self.qdrant.info(name) or {}
            if info.get('status') == 'green':
                return
            if time.monotonic() >= deadline:
                raise SyncError(f'{name} werd niet op tijd gereed')
            time.sleep(5)

    def switch_alias(self, alias, collection):
        aliases = self.qdrant.aliases()
        if alias in self.qdrant.collections():
            if not self.config.replace_existing:
                raise SyncError(f'{alias} bestaat hier als gewone collectie. Zet VECTOR_SYNC_REPLACE_EXISTING=true '
                                'om die eenmalig te vervangen door de gedeelde versie')
            log('vector_sync_replace_collection', collection=alias)
            self.qdrant.delete_collection(alias)
        actions = [{'delete_alias': {'alias_name': alias}}] if alias in aliases else []
        actions.append({'create_alias': {'collection_name': collection, 'alias_name': alias}})
        self.qdrant.update_aliases(actions)

    def prune_collections(self, alias, current, keep):
        pattern = re.compile(re.escape(alias) + r'__(\d{8}t\d{6}z)$')
        ours = sorted((c for c in self.qdrant.collections() if pattern.match(c) and c != current), reverse=True)
        in_use = set(self.qdrant.aliases().values())
        removed = []
        for name in ours[keep:]:
            if name in in_use:
                continue
            self.qdrant.delete_collection(name)
            removed.append(name)
        return removed

    def install_state(self, state, assets, tag):
        root = Path(self.config.state_dir)
        root.mkdir(parents=True, exist_ok=True)
        staging = root / f'.vector-sync-staging-{uuid.uuid4().hex}'
        staging.mkdir()
        try:
            for item in state.get('files', []):
                packed = staging / item['asset']
                size, digest = self.github.download_asset(assets[item['asset']], packed)
                if size != int(item['asset_bytes']) or digest != item['asset_sha256']:
                    raise SyncError(f'{item["asset"]} is beschadigd')
                size, digest = gunzip_file(packed, staging / item['name'])
                packed.unlink()
                if size != int(item['bytes']) or digest != item['sha256']:
                    raise SyncError(f'{item["name"]} klopt na uitpakken niet met het manifest')
                with contextlib.closing(sqlite3.connect(staging / item['name'])) as db:
                    if db.execute('PRAGMA integrity_check').fetchone()[0] != 'ok':
                        raise SyncError(f'{item["name"]} is geen geldige database')
            with state_lock(root, exclusive=True, wait_seconds=60):
                marker = root / MARKER
                ours = marker.is_file()
                if (root / 'ingest.sqlite').exists() and not ours:
                    if not self.config.replace_existing:
                        raise SyncError('De OBV-statusmap bevat een eigen ingeststatus. Zet VECTOR_SYNC_REPLACE_EXISTING=true '
                                        'om die eenmalig opzij te zetten')
                    aside = root / f'vector-sync-opzij-{stamp_of(tag)}'
                    aside.mkdir()
                    for path in root.iterdir():
                        if path.name.startswith(('ingest.sqlite', 'metadata-catalog.sqlite')):
                            path.rename(aside / path.name)
                previous = root / 'vector-sync-vorige'
                if ours:
                    shutil.rmtree(previous, ignore_errors=True)
                    previous.mkdir()
                    for name in STATE_FILES:
                        if (root / name).is_file():
                            shutil.copy2(root / name, previous / name)
                for item in state.get('files', []):
                    for suffix in ('-wal', '-shm'):
                        with contextlib.suppress(FileNotFoundError):
                            (root / (item['name'] + suffix)).unlink()
                    os.chmod(staging / item['name'], 0o644)
                    os.replace(staging / item['name'], root / item['name'])
                write_json(marker, {'tag': tag, 'installed_at': iso(self.clock())}, 0o644)
        finally:
            shutil.rmtree(staging, ignore_errors=True)

    # ---------------------------------------------------------------- rollback
    def rollback(self):
        self.config.require('pull')
        status = self.status()
        previous = status.get('previous') or {}
        if not previous:
            raise SyncError('Er is geen vorige versie om naar terug te gaan')
        existing = self.qdrant.collections()
        for alias, collection in previous.items():
            if collection not in existing:
                raise SyncError(f'De vorige collectie {collection} bestaat niet meer')
        for alias, collection in previous.items():
            self.switch_alias(alias, collection)
        if self.config.state_dir:
            root = Path(self.config.state_dir)
            stored = root / 'vector-sync-vorige'
            if stored.is_dir():
                with state_lock(root, exclusive=True, wait_seconds=60):
                    for name in STATE_FILES:
                        if (stored / name).is_file():
                            os.replace(stored / name, root / name)
                    shutil.rmtree(stored, ignore_errors=True)
        active = {**status.get('active', {}), **previous}
        self.update_status(active=active, previous={}, active_tag=None, rolled_back_from=status.get('active_tag'))
        return {'collections': [{'alias': a, 'collection': c} for a, c in previous.items()]}

    # ---------------------------------------------------------------- schedule
    def due(self, now=None):
        settings, _ = self.config.settings()
        if self.config.mode == 'off' or settings['schedule'] == 'off':
            return False
        now = (now or self.clock()).astimezone(self.config.timezone)
        slot = now.replace(hour=settings['hour'], minute=0, second=0, microsecond=0)
        if settings['schedule'] == 'weekly':
            slot -= dt.timedelta(days=(now.isoweekday() - settings['weekday']) % 7)
        if slot > now:
            slot -= dt.timedelta(days=7 if settings['schedule'] == 'weekly' else 1)
        status = self.status()
        success = (status.get('last_success') or {}).get('started_at')
        if success and dt.datetime.fromisoformat(success.replace('Z', '+00:00')) >= slot:
            return False
        last = (status.get('last_run') or {}).get('started_at')
        if last and dt.datetime.fromisoformat(last.replace('Z', '+00:00')) >= slot and \
                (now - dt.datetime.fromisoformat(last.replace('Z', '+00:00'))).total_seconds() < RETRY_SECONDS:
            return False
        return True

    def scheduler(self, stop):
        while not stop.wait(60):
            try:
                if self.due():
                    self.run(self.config.mode)
            except SyncError:
                pass

    def describe(self):
        values, sources = self.config.settings()
        status = self.status()
        return {'mode': self.config.mode, 'repo': self.config.repo, 'token_configured': bool(self.config.token),
                'collections': self.config.collections if self.config.mode == 'publish' else sorted(status.get('active', {})),
                'state_dir_configured': bool(self.config.state_dir), 'settings': values, 'sources': sources,
                'running': self.lock.locked(), 'status': status}


def make_handler(syncer):
    config = syncer.config

    class Handler(http.server.BaseHTTPRequestHandler):
        server_version = 'vector-sync'
        sys_version = ''

        def log_message(self, *_args):
            return

        def reply(self, code, payload):
            body = json.dumps(payload, ensure_ascii=False).encode('utf-8')
            self.send_response(code)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.send_header('Cache-Control', 'no-store')
            self.end_headers()
            self.wfile.write(body)

        def authorized(self):
            import hmac
            supplied = self.headers.get('Authorization', '')
            return bool(config.api_token) and hmac.compare_digest(supplied.encode(), f'Bearer {config.api_token}'.encode())

        def body(self):
            length = int(self.headers.get('Content-Length') or 0)
            if length > 4096:
                raise SyncError('Verzoek te groot')
            raw = self.rfile.read(length) if length else b'{}'
            try:
                value = json.loads(raw or b'{}')
            except ValueError:
                raise SyncError('Geen geldige JSON') from None
            if not isinstance(value, dict):
                raise SyncError('Verwacht een JSON-object')
            return value

        def handle_request(self, method):
            path = urllib.parse.urlparse(self.path).path
            if path == '/healthz' and method == 'GET':
                return self.reply(200, {'ok': True})
            if not self.authorized():
                return self.reply(401, {'error': 'Niet geautoriseerd'})
            try:
                if path == '/status' and method == 'GET':
                    return self.reply(200, syncer.describe())
                if path == '/settings' and method == 'PUT':
                    config.save_settings(self.body())
                    return self.reply(200, syncer.describe())
                if path == '/settings' and method == 'DELETE':
                    config.reset_settings()
                    return self.reply(200, syncer.describe())
                if path in ('/run', '/rollback') and method == 'POST':
                    action = config.mode if path == '/run' else 'rollback'
                    if action == 'off':
                        raise SyncError('Synchronisatie staat uit (VECTOR_SYNC_MODE=off)')
                    if syncer.lock.locked():
                        raise SyncError('Er loopt al een synchronisatie')
                    threading.Thread(target=_safe_run, args=(syncer, action), daemon=True).start()
                    return self.reply(202, {'started': action})
                return self.reply(404, {'error': 'Onbekende route'})
            except SyncError as error:
                return self.reply(409 if 'loopt al' in str(error) else 400, {'error': str(error)})

        def do_GET(self):
            self.handle_request('GET')

        def do_POST(self):
            self.handle_request('POST')

        def do_PUT(self):
            self.handle_request('PUT')

        def do_DELETE(self):
            self.handle_request('DELETE')

    return Handler


def _safe_run(syncer, action):
    with contextlib.suppress(SyncError):
        syncer.run(action)


def serve(syncer):
    stop = threading.Event()
    threading.Thread(target=syncer.scheduler, args=(stop,), daemon=True).start()
    server = http.server.ThreadingHTTPServer(('0.0.0.0', syncer.config.port), make_handler(syncer))
    log('vector_sync_serving', mode=syncer.config.mode, port=syncer.config.port)
    try:
        server.serve_forever()
    finally:
        stop.set()


def main(argv):
    command = argv[1] if len(argv) > 1 else 'serve'
    if command not in ('serve', 'publish', 'pull', 'rollback', 'status'):
        print('Gebruik: vector_sync.py [serve|publish|pull|rollback|status]', file=sys.stderr)
        return 2
    try:
        syncer = Syncer(Config())
        if command == 'serve':
            serve(syncer)
            return 0
        if command == 'status':
            print(json.dumps(syncer.describe(), ensure_ascii=False, indent=1))
            return 0
        syncer.run(command)
        return 0
    except SyncError as error:
        print(f'vector-sync: {error}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main(sys.argv))
