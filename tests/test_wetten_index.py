"""Tests voor de wettenindex (services/wetten-index, #381).

Gebruikt vastgelegde, openbare antwoorden van KOOP uit
tests/fixtures/utility-tools/wetten/ en een nep-Qdrant in het geheugen.
"""

import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'services' / 'wetten-index'))
import wetten_index as wi  # noqa: E402

FIXTURES = ROOT / 'tests' / 'fixtures' / 'utility-tools' / 'wetten'
WOO = (FIXTURES / 'woo-2026-08-15.xml').read_bytes()
SRU = (FIXTURES / 'sru-titel-woo.xml').read_bytes()
TOESTAND = 'https://repository.officiele-overheidspublicaties.nl/bwb/BWBR0045754/2026-08-15_0/xml/BWBR0045754_2026-08-15_0.xml'


class ParseTests(unittest.TestCase):
    def test_search_keeps_only_records_with_a_repository_location(self):
        total, laws = wi.parse_search(SRU)
        self.assertGreaterEqual(total, len(laws))
        woo = next(law for law in laws if law['bwb_id'] == 'BWBR0045754')
        self.assertEqual(woo['title'], 'Wet open overheid')
        self.assertTrue(woo['toestand'].startswith(wi.REPOSITORY + '/bwb/BWBR0045754/'))
        for law in laws:
            self.assertRegex(law['bwb_id'], r'^BWBR\d{7}$')

    def test_location_must_match_the_id_and_the_repository(self):
        self.assertIsNone(wi.valid_toestand('BWBR0045754', 'https://evil.example/bwb/BWBR0045754/2026-08-15_0/xml/BWBR0045754_2026-08-15_0.xml'))
        self.assertIsNone(wi.valid_toestand('BWBR0000001', TOESTAND))
        self.assertIsNone(wi.valid_toestand('BWBR0045754', TOESTAND + '?x=1'))
        self.assertEqual(wi.valid_toestand('BWBR0045754', TOESTAND), TOESTAND)

    def test_dtd_is_refused(self):
        with self.assertRaises(wi.IndexError_):
            wi.parse_law(b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')

    def test_law_is_cut_per_article_with_the_heading_path(self):
        articles = wi.parse_law(WOO)
        numbers = [article['number'] for article in articles]
        self.assertIn('5.1', numbers)
        self.assertIn('4.4', numbers)
        article = next(a for a in articles if a['number'] == '4.4')
        self.assertTrue(article['path'], 'een artikel hoort onder een hoofdstuk te staan')
        self.assertTrue(article['path'][0].startswith('Hoofdstuk 4'))
        self.assertTrue(article['lines'][0].startswith('1 '), 'het lidnummer staat voor de tekst')
        self.assertIn('vier weken', ' '.join(article['lines']))
        # Metadata (jci-verwijzingen) komt niet in de tekst.
        self.assertNotIn('jci1.3', ' '.join(' '.join(a['lines']) for a in articles))

    def test_points_have_stable_ids_links_and_short_chunks(self):
        law = {'bwb_id': 'BWBR0045754', 'title': 'Wet open overheid', 'type': 'wet', 'valid_from': '2026-08-15', 'toestand': TOESTAND}
        articles = wi.parse_law(WOO)
        first = wi.points_for_law(law, articles, '2026-12-17T03:00:00+00:00')
        second = wi.points_for_law(law, articles, '2026-12-18T03:00:00+00:00')
        self.assertEqual([p['id'] for p in first], [p['id'] for p in second])
        self.assertEqual(len({p['id'] for p in first}), len(first))
        point = next(p for p in first if p['payload']['article'] == '5.1')
        self.assertEqual(point['payload']['juriconnect'], 'jci1.3:c:BWBR0045754&artikel=5.1')
        self.assertEqual(point['payload']['link'], 'https://wetten.overheid.nl/jci1.3:c:BWBR0045754&artikel=5.1&z=2026-08-15&g=2026-08-15')
        self.assertTrue(point['header'].startswith('Wet open overheid\nHoofdstuk 5'))
        self.assertTrue(all(len(p['text']) <= wi.CHUNK_CHARS for p in first))

    def test_long_lines_are_split(self):
        parts = list(wi.chunks(['a' * 3200, 'b' * 10], maximum=1500))
        self.assertTrue(all(len(p) <= 1500 for p in parts))
        self.assertEqual(''.join(parts).replace('\n', ''), 'a' * 3200 + 'b' * 10)


class TokenTests(unittest.TestCase):
    def test_tokens_drop_stopwords_and_short_words(self):
        self.assertEqual(wi.tokens('Hoeveel tijd heeft iemand om bezwaar te maken?'), ['hoeveel', 'tijd', 'iemand', 'bezwaar', 'maken'])
        self.assertEqual(wi.tokens('Artikel 5:31d Awb'), ['artikel', '31d', 'awb'])

    def test_sparse_vector_is_sorted_and_counts_repeats(self):
        vector = wi.sparse_document('bezwaar bezwaar termijn')
        self.assertEqual(vector['indices'], sorted(vector['indices']))
        weights = dict(zip(vector['indices'], vector['values']))
        self.assertGreater(weights[wi.token_id('bezwaar')], weights[wi.token_id('termijn')])

    @unittest.skipUnless(shutil.which('node'), 'node nodig')
    def test_same_tokens_and_ids_as_the_admin_panel(self):
        samples = ['Hoeveel tijd heeft iemand om bezwaar te maken?', 'Artikel 5:31d Awb — last onder dwangsom',
                   'Gemeentewet art. 213a; doelmatigheid', 'café, één, ﬁnanciële (ligatuur) en Ⅻ', 'straße GROẞ Ĳsselmeer']
        script = ("const w=require(process.argv[1]);const s=JSON.parse(process.argv[2]);"
                  "console.log(JSON.stringify(s.map(x=>w.tokens(x).map(t=>[t,w.tokenId(t)]))))")
        result = subprocess.run(['node', '-e', script, str(ROOT / 'services/admin-overlay/admin/lib/wetten-index.js'), json.dumps(samples)],
                                capture_output=True, text=True, check=True)
        expected = [[[t, wi.token_id(t)] for t in wi.tokens(sample)] for sample in samples]
        self.assertEqual(json.loads(result.stdout), expected)

    @unittest.skipUnless(shutil.which('node'), 'node nodig')
    def test_same_stopwords_as_the_admin_panel(self):
        source = (ROOT / 'services/admin-overlay/admin/lib/wetten-index.js').read_text(encoding='utf-8')
        block = source.split('const STOPWORDS = new Set(`', 1)[1].split('`', 1)[0]
        self.assertEqual(set(block.split()), set(wi.STOPWORDS))


class FakeHTTP:
    """KOOP, LiteLLM en Qdrant in het geheugen."""

    def __init__(self, laws, dimensions=4):
        self.laws = laws
        self.dimensions = dimensions
        self.collection = None
        self.points = {}
        self.downloads = []
        self.embedded = 0
        self.deleted_collection = 0

    def sru(self, laws):
        records = ''.join(f'''<record><recordData><gzd><originalData><overheidbwb:meta><owmskern>
          <dcterms:identifier>{law['bwb_id']}</dcterms:identifier><dcterms:title>{law['title']}</dcterms:title>
          <dcterms:type>wet</dcterms:type></owmskern><bwbipm><overheidbwb:geldigheidsperiode_startdatum>{law['start']}</overheidbwb:geldigheidsperiode_startdatum>
          </bwbipm></overheidbwb:meta></originalData><enrichedData><overheidbwb:locatie_toestand>{law['location']}</overheidbwb:locatie_toestand>
          </enrichedData></gzd></recordData></record>''' for law in laws)
        return (f'<searchRetrieveResponse xmlns:dcterms="d" xmlns:overheidbwb="o"><numberOfRecords>{len(laws)}</numberOfRecords>'
                f'<records>{records}</records></searchRetrieveResponse>').encode()

    def request(self, url, method='GET', body=None, headers=None, max_bytes=None):
        if url.startswith(wi.SRU):
            return 200, self.sru(self.laws)
        if url.startswith(wi.REPOSITORY):
            self.downloads.append(url)
            return 200, WOO
        raise AssertionError(url)

    def json(self, url, method='GET', body=None, headers=None):
        if url.endswith('/v1/embeddings'):
            self.embedded += len(body['input'])
            return 200, {'data': [{'index': i, 'embedding': [0.5] * self.dimensions} for i in range(len(body['input']))]}
        path = url.split('/collections/wetten_artikelen', 1)[1]
        if path == '' and method == 'GET':
            return (200, {'result': self.collection}) if self.collection else (404, None)
        if path == '' and method == 'PUT':
            self.collection = body
            return 200, {'result': True}
        if path == '' and method == 'DELETE':
            self.collection, self.points = None, {}
            self.deleted_collection += 1
            return 200, {'result': True}
        if path.startswith('/index'):
            return 200, {'result': True}
        if path.startswith('/points/delete'):
            value = body['filter']['must'][0]['match']['value']
            self.points = {k: v for k, v in self.points.items() if v['payload']['bwb_id'] != value}
            return 200, {'result': True}
        if path.startswith('/points'):
            for point in body['points']:
                self.points[point['id']] = point
            return 200, {'result': True}
        raise AssertionError(url)


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.directory)
        self.logs = []

    def indexer(self, http, **env):
        settings = {'WETTEN_INDEX_STATE_FILE': f'{self.directory}/manifest.json', 'WETTEN_INDEX_QDRANT_URL': 'http://qdrant:6333',
                    'WETTEN_INDEX_PAUSE_SECONDS': '0', **env}
        return wi.Indexer(env=settings, http=http, sleep=lambda _: None, log=self.logs.append,
                          now=lambda: datetime(2026, 12, 17, 3, 0, tzinfo=timezone.utc))

    def law(self, bwb_id='BWBR0045754', day='2026-08-15'):
        return {'bwb_id': bwb_id, 'title': 'Wet open overheid', 'start': day,
                'location': f'{wi.REPOSITORY}/bwb/{bwb_id}/{day}_0/xml/{bwb_id}_{day}_0.xml'}

    def test_first_run_indexes_with_sparse_and_dense_vectors(self):
        http = FakeHTTP([self.law()])
        summary = self.indexer(http, WETTEN_INDEX_EMBEDDING_MODEL='govchat-embedding').sync()
        self.assertEqual((summary['indexed'], summary['failed']), (1, 0))
        self.assertEqual(http.collection['vectors'], {wi.DENSE: {'size': 4, 'distance': 'Cosine'}})
        self.assertEqual(http.collection['sparse_vectors'], {wi.SPARSE: {'modifier': 'idf'}})
        point = next(iter(http.points.values()))
        self.assertEqual(set(point['vector']), {wi.SPARSE, wi.DENSE})
        self.assertEqual(point['payload']['indexed_at'], '2026-12-17T03:00:00+00:00')

    def test_without_model_only_words(self):
        http = FakeHTTP([self.law()])
        self.indexer(http, WETTEN_INDEX_EMBEDDING_MODEL='').sync()
        self.assertEqual(http.collection['vectors'], {})
        self.assertEqual(http.embedded, 0)
        self.assertEqual(set(next(iter(http.points.values()))['vector']), {wi.SPARSE})

    def test_unchanged_laws_are_not_downloaded_again_and_changed_ones_are_replaced(self):
        http = FakeHTTP([self.law()])
        self.indexer(http).sync()
        before = set(http.points)
        summary = self.indexer(http).sync()
        self.assertEqual((summary['indexed'], summary['unchanged']), (0, 1))
        self.assertEqual(len(http.downloads), 1)
        http.laws = [self.law(day='2026-12-01')]
        summary = self.indexer(http).sync()
        self.assertEqual(summary['indexed'], 1)
        self.assertFalse(before & set(http.points), 'oude punten zijn weg')

    def test_laws_that_no_longer_apply_leave_the_index(self):
        http = FakeHTTP([self.law(), self.law('BWBR0000001')])
        self.indexer(http).sync()
        http.laws = [self.law()]
        summary = self.indexer(http).sync()
        self.assertEqual(summary['removed'], 1)
        self.assertEqual({p['payload']['bwb_id'] for p in http.points.values()}, {'BWBR0045754'})

    def test_another_model_rebuilds_the_index(self):
        http = FakeHTTP([self.law()])
        self.indexer(http, WETTEN_INDEX_EMBEDDING_MODEL='').sync()
        summary = self.indexer(http, WETTEN_INDEX_EMBEDDING_MODEL='govchat-embedding').sync()
        self.assertEqual(http.deleted_collection, 1)
        self.assertEqual(summary['indexed'], 1)

    def test_max_per_run_defers_the_rest(self):
        http = FakeHTTP([self.law(), self.law('BWBR0000001'), self.law('BWBR0000002')])
        summary = self.indexer(http, WETTEN_INDEX_MAX_LAWS_PER_RUN='2').sync()
        self.assertEqual((summary['indexed'], summary['deferred']), (2, 1))
        summary = self.indexer(http, WETTEN_INDEX_MAX_LAWS_PER_RUN='2').sync()
        self.assertEqual((summary['indexed'], summary['deferred'], summary['unchanged']), (1, 0, 2))

    def test_log_holds_no_law_text(self):
        http = FakeHTTP([self.law()])
        self.indexer(http).sync()
        self.assertNotIn('openbaar maken', '\n'.join(self.logs))

    def test_unknown_type_is_refused(self):
        with self.assertRaises(SystemExit):
            wi.types_setting('wet,onzin')


if __name__ == '__main__':
    unittest.main()
