"""Tests voor services/vector-sync: gevulde vectorcollecties delen tussen omgevingen.

De standaardtests gebruiken een nep-GitHub (echte HTTP-server in dit proces) en
een nep-Qdrant in het geheugen. Met VECTOR_SYNC_TEST_QDRANT_URLS=<prod>,<dev>
(twee lege Qdrant 1.16-instanties) draait ook een test tegen echte Qdrant.
"""

import contextlib
import datetime as dt
import gzip
import hashlib
import http.server
import io
import json
import os
import sqlite3
import sys
import tempfile
import threading
import types
import unittest
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'vector-sync'))
import vector_sync as vs  # noqa: E402

sys.path.insert(0, str(ROOT / 'services' / 'openbesluitvorming-statistics'))
import state as obv_state  # noqa: E402

REPO = 'voorbeeld-org/vectoren'


class FakeGitHub:
    """Minimale GitHub REST-API voor releases en assets."""

    def __init__(self):
        self.releases, self.assets, self.blobs, self.next_id = {}, {}, {}, 1
        self.download_auth_headers = []
        handler = self.handler()
        self.server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
        self.url = f'http://127.0.0.1:{self.server.server_address[1]}'
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self):
        self.server.shutdown()
        self.server.server_close()

    def new_id(self):
        self.next_id += 1
        return self.next_id

    def view(self, release):
        return {**release, 'assets': [self.assets[i] for i in release['asset_ids']]}

    def handler(self):
        fake = self

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *_):
                return

            def send(self, code, payload=None, headers=None):
                body = b'' if payload is None else json.dumps(payload).encode()
                self.send_response(code)
                for key, value in (headers or {}).items():
                    self.send_header(key, value)
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def payload(self):
                length = int(self.headers.get('Content-Length') or 0)
                return self.rfile.read(length)

            def do_GET(self):
                url = urllib.parse.urlparse(self.path)
                if url.path.startswith('/download/'):
                    fake.download_auth_headers.append(self.headers.get('Authorization'))
                    data = fake.blobs[int(url.path.rsplit('/', 1)[1])]
                    self.send_response(200)
                    self.send_header('Content-Length', str(len(data)))
                    self.end_headers()
                    self.wfile.write(data)
                    return
                if not self.headers.get('Authorization', '').startswith('Bearer '):
                    return self.send(401, {'message': 'Bad credentials'})
                if url.path == f'/repos/{REPO}/releases':
                    page = int(urllib.parse.parse_qs(url.query).get('page', ['1'])[0])
                    items = [fake.view(r) for r in fake.releases.values()] if page == 1 else []
                    return self.send(200, items)
                if url.path.startswith(f'/repos/{REPO}/releases/assets/'):
                    asset_id = int(url.path.rsplit('/', 1)[1])
                    return self.send(302, None, {'Location': f'{fake.url}/download/{asset_id}'})
                return self.send(404, {'message': 'Not Found'})

            def do_POST(self):
                url = urllib.parse.urlparse(self.path)
                body = self.payload()
                if url.path == f'/repos/{REPO}/releases':
                    data = json.loads(body)
                    release_id = fake.new_id()
                    fake.releases[release_id] = {'id': release_id, 'tag_name': data['tag_name'], 'name': data['name'],
                                                 'draft': data['draft'], 'prerelease': False, 'asset_ids': []}
                    return self.send(201, fake.view(fake.releases[release_id]))
                if url.path.startswith(f'/repos/{REPO}/releases/') and url.path.endswith('/assets'):
                    release_id = int(url.path.split('/')[-2])
                    name = urllib.parse.parse_qs(url.query)['name'][0]
                    asset_id = fake.new_id()
                    fake.blobs[asset_id] = body
                    fake.assets[asset_id] = {'id': asset_id, 'name': name, 'size': len(body)}
                    fake.releases[release_id]['asset_ids'].append(asset_id)
                    return self.send(201, fake.assets[asset_id])
                return self.send(404, {'message': 'Not Found'})

            def do_PATCH(self):
                release_id = int(self.path.rsplit('/', 1)[1])
                fake.releases[release_id].update(json.loads(self.payload()))
                return self.send(200, fake.view(fake.releases[release_id]))

            def do_DELETE(self):
                if '/git/refs/tags/' in self.path:
                    return self.send(204)
                release_id = int(self.path.rsplit('/', 1)[1])
                fake.releases.pop(release_id, None)
                return self.send(204)

        return Handler


class FakeQdrant:
    """Qdrant in het geheugen; een snapshot is hier JSON met alle punten."""

    def __init__(self, version='1.16.2'):
        self.ver = version
        self.data, self.alias, self.snapshots = {}, {}, {}

    def add(self, name, points, size=4):
        self.data[name] = {'config': {'vectors': {'size': size, 'distance': 'Cosine'}, 'sparse_vectors': None},
                           'points': points}

    def version(self):
        return self.ver

    def collections(self):
        return set(self.data)

    def aliases(self):
        return dict(self.alias)

    def resolve(self, name):
        return self.alias.get(name, name)

    def info(self, name):
        item = self.data[self.resolve(name)]
        return {'status': 'green', 'points_count': len(item['points']), 'config': {'params': item['config']}}

    def count(self, name):
        return len(self.data[self.resolve(name)]['points'])

    def create_snapshot(self, name):
        snapshot = f'{name}-snap'
        self.snapshots[snapshot] = json.dumps(self.data[name]).encode() * 1
        return snapshot

    def delete_snapshot(self, name, snapshot):
        self.snapshots.pop(snapshot, None)

    def download_snapshot(self, name, snapshot):
        return io.BytesIO(self.snapshots[snapshot])

    def upload_snapshot(self, name, path):
        self.data[name] = json.loads(Path(path).read_bytes())

    def delete_collection(self, name):
        self.data.pop(name, None)

    def update_aliases(self, actions):
        for action in actions:
            if 'delete_alias' in action:
                self.alias.pop(action['delete_alias']['alias_name'], None)
            else:
                create = action['create_alias']
                assert create['alias_name'] not in self.data
                self.alias[create['alias_name']] = create['collection_name']


def make_ingest_state(directory, collection='limburg_test', run_id='run-1'):
    directory = Path(directory)
    directory.mkdir(parents=True, exist_ok=True)
    (directory / 'worker.lock').touch()
    with contextlib.closing(sqlite3.connect(directory / 'ingest.sqlite')) as db:
        db.execute('CREATE TABLE runs (id TEXT PRIMARY KEY, collection TEXT, source TEXT, cursor TEXT, pages INTEGER, '
                   'snapshot_complete INTEGER, created_at TEXT, updated_at TEXT, last_error TEXT, model TEXT, '
                   'generation INTEGER, refresh_phase TEXT)')
        db.execute('CREATE TABLE documents (run_id TEXT, entity_id TEXT, record TEXT, status TEXT, attempts INTEGER, '
                   'has_vector INTEGER, evidence TEXT)')
        db.execute('CREATE TABLE refresh_generations (run_id TEXT, generation INTEGER, baseline TEXT, started_at TEXT, retry_size INTEGER)')
        db.execute('CREATE TABLE pages (run_id TEXT, page INTEGER, raw TEXT)')
        db.execute("INSERT INTO runs VALUES (?,?,'voorbeeld_bron','c',3,1,'2026-12-01T00:00:00Z','2026-12-16T03:00:00Z',NULL,'emb',0,'none')",
                   (run_id, collection))
        db.execute("INSERT INTO runs VALUES ('andere-run','andere_collectie','x','c',1,1,'2026-12-01T00:00:00Z','2026-12-01T00:00:00Z',NULL,'emb',0,'none')")
        for index in range(30):
            db.execute('INSERT INTO documents VALUES (?,?,?,?,0,?,?)',
                       (run_id, f'doc-{index}', 'groot verzonnen record ' * 50, 'indexed', 1, 'bewijs'))
        db.execute("INSERT INTO documents VALUES ('andere-run','x','r','indexed',0,1,'e')")
        db.execute("INSERT INTO pages VALUES (?, 1, 'ruwe pagina')", (run_id,))
        db.commit()
    with contextlib.closing(sqlite3.connect(directory / 'metadata-catalog.sqlite')) as db:
        db.execute('CREATE TABLE dataset (scope TEXT PRIMARY KEY, revision TEXT)')
        db.execute("INSERT INTO dataset VALUES ('s', 'r')")
        db.commit()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.github = FakeGitHub()
        self.addCleanup(self.github.close)
        self.addCleanup(self.tmp.cleanup)

    def env(self, mode, name, **extra):
        values = {'VECTOR_SYNC_MODE': mode, 'VECTOR_SYNC_REPO': REPO, 'VECTOR_SYNC_GITHUB_TOKEN': 'verzonnen-token',
                  'VECTOR_SYNC_GITHUB_API_URL': self.github.url, 'VECTOR_SYNC_GITHUB_UPLOADS_URL': self.github.url,
                  'VECTOR_SYNC_WORK_DIR': str(self.root / name / 'work'), 'VECTOR_SYNC_DATA_DIR': str(self.root / name / 'data'),
                  'VECTOR_SYNC_PART_BYTES': '1024', 'VECTOR_SYNC_READY_TIMEOUT_SECONDS': '10'}
        values.update(extra)
        return values

    def syncer(self, mode, name, qdrant, clock=None, **extra):
        config = vs.Config(self.env(mode, name, **extra))
        return vs.Syncer(config, qdrant=qdrant, clock=clock or vs.utc_now)


def points(n, start=0):
    return [{'id': i, 'vector': [0.1, 0.2, 0.3, 0.4], 'payload': {'tekst': 'verzonnen ' * 20}} for i in range(start, start + n)]


def clock_at(text):
    return lambda: dt.datetime.fromisoformat(text)


class PublishAndPullTests(Base):
    def test_full_round_trip_with_parts_state_and_alias(self):
        prod, dev = FakeQdrant(), FakeQdrant()
        prod.add('limburg_test', points(40))
        make_ingest_state(self.root / 'prod-state')
        publisher = self.syncer('publish', 'prod', prod, clock=clock_at('2026-12-17T03:00:00+00:00'),
                                VECTOR_SYNC_COLLECTIONS='limburg_test',
                                VECTOR_SYNC_OBV_STATE_DIR=str(self.root / 'prod-state'))
        result = publisher.run('publish')
        self.assertEqual(result['tag'], 'vectoren-20261217t030000z')
        release = next(iter(self.github.releases.values()))
        self.assertFalse(release['draft'])
        names = [self.github.assets[i]['name'] for i in release['asset_ids']]
        self.assertIn('manifest.json', names)
        self.assertGreater(len([n for n in names if '.part' in n]), 3, 'snapshot hoort in meerdere delen te staan')
        self.assertTrue(all(self.github.assets[i]['size'] <= 1024 for i in release['asset_ids'] if '.part' in self.github.assets[i]['name']))
        manifest = json.loads(self.github.blobs[release['asset_ids'][0]])
        self.assertEqual(manifest['collections'][0]['points_count'], 40)
        self.assertEqual(manifest['state']['runs'], [{'id': 'run-1', 'collection': 'limburg_test', 'source': 'voorbeeld_bron'}])
        self.assertFalse(list((self.root / 'prod' / 'work').iterdir()), 'werkmap hoort leeg te zijn na publiceren')

        dev_state = self.root / 'dev-state'
        puller = self.syncer('pull', 'dev', dev, VECTOR_SYNC_OBV_STATE_DIR=str(dev_state))
        pulled = puller.run('pull')
        self.assertEqual(dev.aliases(), {'limburg_test': 'limburg_test__20261217t030000z'})
        self.assertEqual(dev.count('limburg_test'), 40)
        self.assertEqual(pulled['collections'][0]['points_count'], 40)
        self.assertEqual(set(self.github.download_auth_headers), {None}, 'token mag niet mee naar de downloadlocatie')

        # De verkleinde status bevat alleen de gedeelde run en geen ruwe records of pagina's.
        with contextlib.closing(sqlite3.connect(dev_state / 'ingest.sqlite')) as db:
            tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
            self.assertEqual(tables, {'runs', 'documents', 'refresh_generations'})
            self.assertEqual(db.execute('SELECT id FROM runs').fetchall(), [('run-1',)])
            self.assertEqual(db.execute('SELECT COUNT(*) FROM documents').fetchone()[0], 30)
        self.assertTrue((dev_state / 'metadata-catalog.sqlite').is_file())

        # De statistiekdienst leest de status op dev precies zoals op prod.
        config = types.SimpleNamespace(run_id='run-1', collection='limburg_test', source='voorbeeld_bron')
        on_prod = obv_state.read_status(self.root / 'prod-state', config)
        on_dev = obv_state.read_status(dev_state, config)
        self.assertTrue(on_dev['available'], on_dev)
        self.assertEqual(on_dev['dataset_revision'], on_prod['dataset_revision'])
        self.assertEqual(obv_state.read_revision(dev_state, config)['dataset_revision'],
                         obv_state.read_revision(self.root / 'prod-state', config)['dataset_revision'])

        # Dezelfde release nogmaals ophalen doet niets.
        self.assertEqual(puller.run('pull')['skipped'], 'al actief')

    def test_second_pull_keeps_previous_and_rollback_switches_back(self):
        prod, dev = FakeQdrant(), FakeQdrant()
        prod.add('limburg_test', points(10))
        first = self.syncer('publish', 'prod', prod, clock=clock_at('2026-12-10T03:00:00+00:00'), VECTOR_SYNC_COLLECTIONS='limburg_test')
        first.run('publish')
        puller = self.syncer('pull', 'dev', dev)
        puller.run('pull')
        prod.data['limburg_test']['points'] = points(12)
        second = self.syncer('publish', 'prod', prod, clock=clock_at('2026-12-17T03:00:00+00:00'), VECTOR_SYNC_COLLECTIONS='limburg_test')
        second.run('publish')
        puller.run('pull')
        self.assertEqual(dev.aliases()['limburg_test'], 'limburg_test__20261217t030000z')
        self.assertIn('limburg_test__20261210t030000z', dev.collections(), 'vorige versie blijft bewaard')
        self.assertEqual(dev.count('limburg_test'), 12)
        puller.run('rollback')
        self.assertEqual(dev.aliases()['limburg_test'], 'limburg_test__20261210t030000z')
        self.assertEqual(dev.count('limburg_test'), 10)
        with self.assertRaises(vs.SyncError):
            puller.run('rollback')

    def test_old_releases_and_collections_are_pruned(self):
        prod, dev = FakeQdrant(), FakeQdrant()
        prod.add('limburg_test', points(3))
        puller = self.syncer('pull', 'dev', dev, VECTOR_SYNC_KEEP_COLLECTIONS='1')
        for day in range(10, 15):
            publisher = self.syncer('publish', 'prod', prod, clock=clock_at(f'2026-12-{day}T03:00:00+00:00'),
                                    VECTOR_SYNC_COLLECTIONS='limburg_test', VECTOR_SYNC_KEEP_RELEASES='2')
            publisher.run('publish')
            puller.run('pull')
        self.assertEqual(sorted(r['tag_name'] for r in self.github.releases.values()),
                         ['vectoren-20261213t030000z', 'vectoren-20261214t030000z'])
        self.assertEqual(sorted(c for c in dev.collections()),
                         ['limburg_test__20261213t030000z', 'limburg_test__20261214t030000z'])

    def test_corrupt_part_is_refused_and_nothing_switches(self):
        prod, dev = FakeQdrant(), FakeQdrant()
        prod.add('limburg_test', points(20))
        self.syncer('publish', 'prod', prod, VECTOR_SYNC_COLLECTIONS='limburg_test').run('publish')
        part = next(i for i, a in self.github.assets.items() if a['name'].endswith('.part002'))
        self.github.blobs[part] = b'x' + self.github.blobs[part][1:]
        with self.assertRaisesRegex(vs.SyncError, 'beschadigd'):
            self.syncer('pull', 'dev', dev).run('pull')
        self.assertEqual(dev.aliases(), {})
        self.assertEqual(dev.collections(), set())
        status = json.loads((self.root / 'dev' / 'data' / 'status.json').read_text())
        self.assertEqual(status['last_run']['result'], 'error')

    def test_point_count_mismatch_removes_the_new_collection(self):
        prod, dev = FakeQdrant(), FakeQdrant()
        prod.add('limburg_test', points(5))
        self.syncer('publish', 'prod', prod, VECTOR_SYNC_COLLECTIONS='limburg_test').run('publish')
        release = next(iter(self.github.releases.values()))
        manifest_id = next(i for i in release['asset_ids'] if self.github.assets[i]['name'] == 'manifest.json')
        manifest = json.loads(self.github.blobs[manifest_id])
        manifest['collections'][0]['points_count'] = 6
        self.github.blobs[manifest_id] = json.dumps(manifest).encode()
        with self.assertRaisesRegex(vs.SyncError, 'punten'):
            self.syncer('pull', 'dev', dev).run('pull')
        self.assertEqual(dev.collections(), set())

    def test_existing_real_collection_needs_explicit_replace(self):
        prod, dev = FakeQdrant(), FakeQdrant()
        prod.add('limburg_test', points(4))
        dev.add('limburg_test', points(1))
        self.syncer('publish', 'prod', prod, VECTOR_SYNC_COLLECTIONS='limburg_test').run('publish')
        with self.assertRaisesRegex(vs.SyncError, 'VECTOR_SYNC_REPLACE_EXISTING'):
            self.syncer('pull', 'dev', dev).run('pull')
        self.assertEqual(dev.count('limburg_test'), 1, 'bestaande collectie blijft ongemoeid')
        self.syncer('pull', 'dev', dev, VECTOR_SYNC_REPLACE_EXISTING='true').run('pull')
        self.assertEqual(dev.count('limburg_test'), 4)

    def test_own_ingest_state_on_dev_is_set_aside_only_when_allowed(self):
        prod, dev = FakeQdrant(), FakeQdrant()
        prod.add('limburg_test', points(4))
        make_ingest_state(self.root / 'prod-state')
        self.syncer('publish', 'prod', prod, VECTOR_SYNC_COLLECTIONS='limburg_test',
                    VECTOR_SYNC_OBV_STATE_DIR=str(self.root / 'prod-state')).run('publish')
        make_ingest_state(self.root / 'dev-state', run_id='eigen-run')
        with self.assertRaisesRegex(vs.SyncError, 'eigen ingeststatus'):
            self.syncer('pull', 'dev', dev, VECTOR_SYNC_OBV_STATE_DIR=str(self.root / 'dev-state')).run('pull')
        self.syncer('pull', 'dev', dev, VECTOR_SYNC_OBV_STATE_DIR=str(self.root / 'dev-state'),
                    VECTOR_SYNC_REPLACE_EXISTING='true').run('pull')
        aside = list((self.root / 'dev-state').glob('vector-sync-opzij-*'))
        self.assertEqual(len(aside), 1)
        self.assertTrue((aside[0] / 'ingest.sqlite').is_file())

    def test_other_qdrant_minor_version_is_refused(self):
        prod, dev = FakeQdrant(), FakeQdrant(version='1.17.0')
        prod.add('limburg_test', points(4))
        self.syncer('publish', 'prod', prod, VECTOR_SYNC_COLLECTIONS='limburg_test').run('publish')
        with self.assertRaisesRegex(vs.SyncError, 'Qdrant-versie'):
            self.syncer('pull', 'dev', dev).run('pull')

    def test_wrong_mode_and_missing_settings_are_refused(self):
        with self.assertRaisesRegex(vs.SyncError, 'VECTOR_SYNC_MODE=publish'):
            self.syncer('pull', 'dev', FakeQdrant()).run('publish')
        with self.assertRaisesRegex(vs.SyncError, 'COLLECTIONS'):
            self.syncer('publish', 'prod', FakeQdrant()).run('publish')
        with self.assertRaises(vs.SyncError):
            vs.Config({'VECTOR_SYNC_MODE': 'publish', 'VECTOR_SYNC_REPO': 'geen repo'})
        with self.assertRaises(vs.SyncError):
            vs.Config({'VECTOR_SYNC_MODE': 'publish', 'VECTOR_SYNC_COLLECTIONS': 'a__b'})


class UnitTests(unittest.TestCase):
    def test_split_stream_respects_part_size_and_hashes(self):
        data = os.urandom(5000)
        with tempfile.TemporaryDirectory() as directory:
            parts, total, digest = vs.split_stream(io.BytesIO(data), directory, 'x', 1024)
            self.assertEqual([p['bytes'] for p in parts], [1024, 1024, 1024, 1024, 904])
            self.assertEqual(total, 5000)
            self.assertEqual(digest, hashlib.sha256(data).hexdigest())
            joined = b''.join((Path(directory) / p['name']).read_bytes() for p in parts)
            self.assertEqual(joined, data)
            with self.assertRaises(vs.SyncError):
                vs.split_stream(io.BytesIO(b''), directory, 'leeg', 1024)

    def test_settings_admin_overrides_environment(self):
        with tempfile.TemporaryDirectory() as directory:
            config = vs.Config({'VECTOR_SYNC_DATA_DIR': directory, 'VECTOR_SYNC_SCHEDULE': 'daily', 'VECTOR_SYNC_HOUR': '4'})
            values, sources = config.settings()
            self.assertEqual((values['schedule'], sources['schedule']), ('daily', 'environment'))
            self.assertEqual((values['keep_releases'], sources['keep_releases']), (4, 'default'))
            config.save_settings({'schedule': 'weekly', 'weekday': 3})
            values, sources = config.settings()
            self.assertEqual((values['schedule'], sources['schedule']), ('weekly', 'admin'))
            self.assertEqual(values['hour'], 4)
            with self.assertRaises(vs.SyncError):
                config.save_settings({'hour': 24})
            with self.assertRaises(vs.SyncError):
                config.save_settings({'repo': 'iets/anders'})
            config.reset_settings()
            self.assertEqual(config.settings()[1]['schedule'], 'environment')

    def test_due_follows_daily_and_weekly_schedule(self):
        with tempfile.TemporaryDirectory() as directory:
            env = {'VECTOR_SYNC_MODE': 'pull', 'VECTOR_SYNC_DATA_DIR': directory, 'VECTOR_SYNC_SCHEDULE': 'daily', 'VECTOR_SYNC_HOUR': '5'}
            syncer = vs.Syncer(vs.Config(env), qdrant=FakeQdrant(), github=object())
            at = lambda text: dt.datetime.fromisoformat(text)  # noqa: E731
            self.assertTrue(syncer.due(at('2026-12-17T05:10:00+01:00')))
            syncer.update_status(last_success={'started_at': '2026-12-17T04:05:00Z'})
            self.assertFalse(syncer.due(at('2026-12-17T07:00:00+01:00')))
            self.assertTrue(syncer.due(at('2026-12-18T05:00:00+01:00')))
            syncer.update_status(last_run={'started_at': '2026-12-18T04:00:30Z', 'result': 'error'})
            self.assertFalse(syncer.due(at('2026-12-18T05:30:00+01:00')), 'na een fout pas na een uur opnieuw')
            self.assertTrue(syncer.due(at('2026-12-18T06:01:00+01:00')))
            syncer.config.save_settings({'schedule': 'weekly', 'weekday': 7})
            self.assertFalse(syncer.due(at('2026-12-18T06:01:00+01:00')), 'laatste zondag-slot is al gedaan')
            self.assertTrue(syncer.due(at('2026-12-20T05:00:00+01:00')))
            syncer.config.save_settings({'schedule': 'off'})
            self.assertFalse(syncer.due(at('2026-12-20T05:00:00+01:00')))

    def test_http_api_requires_token(self):
        with tempfile.TemporaryDirectory() as directory:
            config = vs.Config({'VECTOR_SYNC_DATA_DIR': directory, 'VECTOR_SYNC_API_TOKEN': 'verzonnen-api-token'})
            syncer = vs.Syncer(config, qdrant=FakeQdrant(), github=object())
            server = http.server.ThreadingHTTPServer(('127.0.0.1', 0), vs.make_handler(syncer))
            threading.Thread(target=server.serve_forever, daemon=True).start()
            self.addCleanup(server.server_close)
            self.addCleanup(server.shutdown)
            base = f'http://127.0.0.1:{server.server_address[1]}'

            def call(path, method='GET', token=None, body=None):
                request = urllib.request.Request(base + path, method=method, data=body,
                                                 headers={'Authorization': f'Bearer {token}'} if token else {})
                try:
                    with urllib.request.urlopen(request) as response:
                        return response.status, json.loads(response.read())
                except urllib.error.HTTPError as error:
                    return error.code, json.loads(error.read())

            self.assertEqual(call('/healthz')[0], 200)
            self.assertEqual(call('/status')[0], 401)
            self.assertEqual(call('/status', token='fout')[0], 401)
            code, body = call('/status', token='verzonnen-api-token')
            self.assertEqual((code, body['mode'], body['token_configured']), (200, 'off', False))
            self.assertNotIn('verzonnen-api-token', json.dumps(body))
            code, body = call('/settings', 'PUT', 'verzonnen-api-token', json.dumps({'schedule': 'weekly'}).encode())
            self.assertEqual((code, body['settings']['schedule'], body['sources']['schedule']), (200, 'weekly', 'admin'))
            self.assertEqual(call('/run', 'POST', 'verzonnen-api-token')[0], 400)

    def test_manifest_with_unknown_asset_is_refused(self):
        syncer = vs.Syncer(vs.Config({}), qdrant=FakeQdrant(), github=object())
        release = {'tag_name': 'vectoren-20261217t030000z', 'assets': [{'name': 'manifest.json'}]}
        manifest = {'format': vs.FORMAT, 'format_version': 1, 'tag': release['tag_name'],
                    'collections': [{'name': 'a', 'snapshot': {'parts': [{'name': 'a.snapshot.part001', 'sha256': '0' * 64}]}}]}
        with self.assertRaisesRegex(vs.SyncError, 'ontbreekt'):
            syncer.validate_manifest(manifest, release)
        manifest['collections'][0]['name'] = '../a'
        with self.assertRaisesRegex(vs.SyncError, 'collectienaam'):
            syncer.validate_manifest(manifest, release)


@unittest.skipUnless(os.environ.get('VECTOR_SYNC_TEST_QDRANT_URLS'), 'zet VECTOR_SYNC_TEST_QDRANT_URLS=<prod>,<dev> voor echte Qdrant')
class RealQdrantTests(Base):
    def call(self, base, path, method='GET', payload=None):
        request = urllib.request.Request(base + path, method=method, data=None if payload is None else json.dumps(payload).encode(),
                                         headers={'Content-Type': 'application/json'})
        with urllib.request.urlopen(request) as response:
            return json.loads(response.read())

    def test_round_trip_against_real_qdrant(self):
        prod_url, dev_url = os.environ['VECTOR_SYNC_TEST_QDRANT_URLS'].split(',')
        name = 'vs_test_' + os.urandom(3).hex()
        self.call(prod_url, f'/collections/{name}', 'PUT', {'vectors': {'size': 8, 'distance': 'Cosine'}})
        self.call(prod_url, f'/collections/{name}/points?wait=true', 'PUT',
                  {'points': [{'id': i, 'vector': [((i * 7 + j) % 11) / 11 for j in range(8)], 'payload': {'n': i}} for i in range(500)]})
        env = {'VECTOR_SYNC_PART_BYTES': '65536'}
        publisher = vs.Syncer(vs.Config({**self.env('publish', 'prod', **env), 'VECTOR_SYNC_COLLECTIONS': name,
                                         'VECTOR_SYNC_QDRANT_URL': prod_url}))
        publisher.run('publish')
        puller = vs.Syncer(vs.Config({**self.env('pull', 'dev', **env), 'VECTOR_SYNC_QDRANT_URL': dev_url}))
        result = puller.run('pull')
        physical = result['collections'][0]['collection']
        try:
            aliases = {a['alias_name']: a['collection_name'] for a in self.call(dev_url, '/aliases')['result']['aliases']}
            self.assertEqual(aliases[name], physical)
            self.assertEqual(self.call(dev_url, f'/collections/{name}/points/count', 'POST', {'exact': True})['result']['count'], 500)
            info = self.call(dev_url, f'/collections/{name}')['result']
            self.assertEqual(info['config']['params']['vectors'], {'size': 8, 'distance': 'Cosine'})
            hits = self.call(dev_url, f'/collections/{name}/points/query', 'POST', {'query': [0.1] * 8, 'limit': 3})['result']['points']
            self.assertEqual(len(hits), 3)
        finally:
            with contextlib.suppress(Exception):
                self.call(dev_url, '/collections/aliases', 'POST', {'actions': [{'delete_alias': {'alias_name': name}}]})
            for base, collection in ((dev_url, physical), (prod_url, name)):
                with contextlib.suppress(Exception):
                    self.call(base, f'/collections/{collection}', 'DELETE')


if __name__ == '__main__':
    unittest.main()
