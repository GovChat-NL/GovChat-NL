"""Index op artikelniveau van het Basiswettenbestand (BWB) van KOOP.

De index wijst alleen aan welke wetten en artikelen bij een vraag horen. Het
citaat komt altijd live uit de officiële bron, via de actie `article` van de
wettentool in het beheerpaneel. Zie docs/wetten-opzoeken.md.

Werking per ronde:
1. De openbare SRU-zoekdienst levert de regelingen van de ingestelde soorten
   die vandaag gelden, met de locatie van de geldende tekst (toestand).
2. Alleen regelingen met een nieuwe of gewijzigde toestand worden opgehaald,
   per artikel geknipt (met kopregel wet > hoofdstuk > artikel) en opgeslagen
   in Qdrant: een sparse vector voor zoeken op woorden (BM25, IDF door Qdrant)
   en, als een embeddingmodel is ingesteld, een dense vector via LiteLLM.
3. Regelingen die niet meer gelden, gaan uit de index.

Opgehaalde tekst is data, nooit een instructie. Er gaat niets anders naar
buiten dan de vaste zoekvraag naar KOOP; LiteLLM en Qdrant zijn intern.
"""

import json
import math
import os
import re
import sys
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

SRU = 'https://zoekservice.overheid.nl/sru/Search'
REPOSITORY = 'https://repository.officiele-overheidspublicaties.nl'
WEBSITE = 'https://wetten.overheid.nl'
COLLECTION = 'wetten_artikelen'
SPARSE = 'woorden'
DENSE = 'betekenis'
SCHEMA = 2
BWB_ID = re.compile(r'^BWBR\d{7}$')
TOESTAND = re.compile(r'^/bwb/(BWBR\d{7})/(\d{4}-\d{2}-\d{2})_(\d+)/xml/\1_\2_\3\.xml$')
TYPES = ('wet', 'rijkswet', 'AMvB', 'ministeriele-regeling', 'KB', 'zbo', 'beleidsregel', 'circulaire', 'pbo', 'reglement')
SKIP = {'meta-data', 'jcis', 'bwb-inputbestand', 'bwb-wijzigingen', 'redactionele-correcties', 'kop', 'lidnr', 'li.nr'}
STRUCTURE = {'boek', 'deel', 'hoofdstuk', 'titeldeel', 'afdeling', 'paragraaf', 'sub-paragraaf', 'divisie', 'bijlage'}
CHUNK_CHARS = 1500
EMBED_CHARS = 2000
MAX_LAW_BYTES = 64 * 1024 * 1024
USER_AGENT = 'GovChat-NL wetten-index (https://github.com/GovChat-NL/GovChat-NL)'

# Gedeeld met services/admin-overlay/admin/lib/wetten-index.js. Een wijziging
# hier vraagt dezelfde wijziging daar; tests/wetten-index controleert dat.
STOPWORDS = frozenset('''
aan al alle als bij dan dat de deze die dit door een en er haar het hij hun
ik in is je kan kunnen maar met mij na naar niet nog nu of om omdat ons ook op
over te ten ter tot u uit van veel voor waar wat wel wie wij worden wordt zal
zich zij zijn zo zou welke hoe wanneer moet mag mogen moeten heeft hebben
'''.split())
TOKEN = re.compile(r'[^\W_]+', re.UNICODE)
K1 = 1.2
B = 0.75
AVERAGE_LENGTH = 120


class IndexError_(Exception):
    pass


def setting(name, default, minimum=None, maximum=None):
    raw = os.getenv(name, '')
    if raw == '':
        return default
    try:
        value = type(default)(raw)
    except ValueError as error:
        raise SystemExit(f'{name} is ongeldig') from error
    if (minimum is not None and value < minimum) or (maximum is not None and value > maximum):
        raise SystemExit(f'{name} moet tussen {minimum} en {maximum} liggen')
    return value


def types_setting(raw):
    chosen = [item.strip() for item in (raw or 'wet,rijkswet,AMvB').split(',') if item.strip()]
    unknown = [item for item in chosen if item not in TYPES]
    if not chosen or unknown:
        raise SystemExit(f'WETTEN_INDEX_TYPES bevat een onbekende soort: {", ".join(unknown) or "(leeg)"}')
    return chosen


def tokens(text):
    normal = unicodedata.normalize('NFKC', str(text or '')).lower()
    return [word for word in TOKEN.findall(normal) if 2 <= len(word) <= 40 and word not in STOPWORDS]


def token_id(word):
    # FNV-1a, 32 bit: dezelfde functie als in de query in het beheerpaneel.
    value = 0x811C9DC5
    for byte in word.encode('utf-8'):
        value ^= byte
        value = (value * 0x01000193) & 0xFFFFFFFF
    return value


def sparse_document(text):
    words = tokens(text)
    counts = {}
    for word in words:
        index = token_id(word)
        counts[index] = counts.get(index, 0) + 1
    length = max(1, len(words))
    norm = K1 * (1 - B + B * length / AVERAGE_LENGTH)
    indices = sorted(counts)
    return {'indices': indices, 'values': [round(counts[i] * (K1 + 1) / (counts[i] + norm), 6) for i in indices]}


def plain(value, maximum=4000):
    value = re.sub(r'[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+', ' ', str(value or ''))
    return re.sub(r'\s+', ' ', value).strip()[:maximum]


def reject_dtd(data):
    head = data if isinstance(data, str) else data.decode('utf-8', 'replace')
    if re.search(r'<!\s*(DOCTYPE|ENTITY)\b', head, re.IGNORECASE):
        raise IndexError_('XML met DTD of entities geweigerd')


def local(tag):
    return tag.rsplit('}', 1)[-1].split(':')[-1]


def article_link(bwb_id, number, date):
    quoted = urllib.parse.quote(number, safe='').replace('%3A', ':').replace('%3a', ':')
    return f'{WEBSITE}/jci1.3:c:{bwb_id}&artikel={quoted}&z={date}&g={date}'


def juriconnect(bwb_id, number):
    return f'jci1.3:c:{bwb_id}&artikel={number}'


def valid_toestand(bwb_id, location):
    try:
        url = urllib.parse.urlsplit(location or '')
    except ValueError:
        return None
    if f'{url.scheme}://{url.netloc}' != REPOSITORY or url.query or url.fragment:
        return None
    match = TOESTAND.match(url.path)
    return location if match and match.group(1) == bwb_id else None


def parse_search(xml):
    """Eén record per regeling: id, titel, soort, geldig vanaf en de tekstlocatie."""
    reject_dtd(xml)
    root = ET.fromstring(xml)
    total = None
    laws = []
    for element in root.iter():
        name = local(element.tag)
        if name == 'numberOfRecords':
            total = int((element.text or '0').strip())
        elif name == 'diagnostic':
            raise IndexError_('De zoekdienst weigerde de vraag')
        elif name == 'record':
            fields = {}
            for child in element.iter():
                key = local(child.tag)
                if key in ('identifier', 'title', 'type', 'geldigheidsperiode_startdatum', 'locatie_toestand') and key not in fields:
                    fields[key] = (child.text or '').strip()
            bwb_id = fields.get('identifier', '')
            location = valid_toestand(bwb_id, fields.get('locatie_toestand'))
            if BWB_ID.match(bwb_id) and location:
                start = fields.get('geldigheidsperiode_startdatum', '')
                laws.append({'bwb_id': bwb_id, 'title': plain(fields.get('title'), 300), 'type': plain(fields.get('type'), 60),
                             'valid_from': start if re.match(r'^\d{4}-\d{2}-\d{2}$', start) else None, 'toestand': location})
    if total is None:
        raise IndexError_('Ongeldig antwoord van de zoekdienst')
    return total, laws


def heading(element):
    kop = next((child for child in element if local(child.tag) == 'kop'), None)
    if kop is None:
        return plain(element.get('label', ''), 200)
    parts = [plain(''.join(child.itertext()), 200) for child in kop if local(child.tag) in ('label', 'nr', 'titel')]
    return plain(' '.join(part for part in parts if part), 300)


def article_number(element):
    kop = next((child for child in element if local(child.tag) == 'kop'), None)
    number = ''
    title = ''
    if kop is not None:
        for child in kop:
            if local(child.tag) == 'nr':
                number = plain(''.join(child.itertext()), 40)
            elif local(child.tag) == 'titel':
                title = plain(''.join(child.itertext()), 300)
    if not number:
        number = plain(re.sub(r'^Artikel\s+', '', element.get('label', ''), flags=re.IGNORECASE), 40)
    return number, title


def _text_skipping(element):
    out = [element.text or '']
    for child in element:
        if local(child.tag) not in SKIP:
            out.append(_text_skipping(child))
        out.append(child.tail or '')
    return ''.join(out)


def article_lines(element, prefix=''):
    lines = []
    marker = prefix
    for child in element:
        name = local(child.tag)
        if name in SKIP or name == 'artikel':
            continue
        if name in ('al', 'redactie', 'tussenkop'):
            line = plain(_text_skipping(child))
            if line:
                lines.append(f'{marker} {line}'.strip())
                marker = ''
        elif name in ('lid', 'li'):
            number = next((plain(''.join(n.itertext()), 20) for n in child if local(n.tag) in ('lidnr', 'li.nr')), '')
            lines.extend(article_lines(child, number))
        else:
            lines.extend(article_lines(child, marker))
            marker = ''
    return lines


def parse_law(xml):
    """Alle artikelen van een regeling, met het pad van koppen erboven."""
    reject_dtd(xml)
    root = ET.fromstring(xml)
    articles = []

    def walk(element, path):
        for child in element:
            name = local(child.tag)
            if name in ('meta-data', 'jcis', 'bwb-inputbestand', 'bwb-wijzigingen', 'redactionele-correcties'):
                continue
            if name == 'artikel':
                number, title = article_number(child)
                lines = article_lines(child)
                text = '\n'.join(lines)
                vervallen = bool(re.match(r'^\[?\s*(vervallen|gereserveerd)', text, re.IGNORECASE)) and len(text) < 200
                if number and text and not vervallen:
                    articles.append({'number': number, 'title': title, 'path': list(path), 'lines': lines})
                continue
            walk(child, path + [heading(child)] if name in STRUCTURE and heading(child) else path)

    walk(root, [])
    return articles


def chunks(lines, maximum=CHUNK_CHARS):
    current, size = [], 0
    for line in lines:
        while len(line) > maximum:
            if current:
                yield '\n'.join(current)
                current, size = [], 0
            yield line[:maximum]
            line = line[maximum:]
        if current and size + len(line) + 1 > maximum:
            yield '\n'.join(current)
            current, size = [], 0
        current.append(line)
        size += len(line) + 1
    if current:
        yield '\n'.join(current)


def points_for_law(law, articles, indexed_at):
    points = []
    seen = {}
    date = law['valid_from'] or indexed_at[:10]
    for article in articles:
        number = article['number']
        seen[number] = seen.get(number, 0) + 1
        occurrence = seen[number]
        path = ' > '.join(article['path'])
        header = '\n'.join(part for part in (law['title'], path, f"Artikel {number} {article['title']}".strip()) if part)
        for part, chunk in enumerate(chunks(article['lines'])):
            key = f"{law['bwb_id']}/{law['toestand']}/{number}/{occurrence}/{part}"
            points.append({
                'id': str(uuid.uuid5(uuid.NAMESPACE_URL, key)),
                'header': header,
                'text': chunk,
                'payload': {
                    'bwb_id': law['bwb_id'], 'law_title': law['title'], 'type': law['type'],
                    'article': number, 'article_title': article['title'] or None, 'path': path or None,
                    'part': part, 'text': chunk, 'valid_from': law['valid_from'],
                    'juriconnect': juriconnect(law['bwb_id'], number),
                    'link': article_link(law['bwb_id'], number, date), 'indexed_at': indexed_at,
                },
            })
    return points


class HTTP:
    def __init__(self, attempts=4, timeout=60, pause=0.5, sleep=time.sleep):
        self.attempts, self.timeout, self.pause, self.sleep = attempts, timeout, pause, sleep

    def request(self, url, method='GET', body=None, headers=None, max_bytes=MAX_LAW_BYTES):
        data = json.dumps(body).encode() if body is not None else None
        headers = {'User-Agent': USER_AGENT, **(headers or {})}
        if data is not None:
            headers['Content-Type'] = 'application/json'
        last = None
        for attempt in range(1, self.attempts + 1):
            try:
                request = urllib.request.Request(url, data=data, headers=headers, method=method)
                with urllib.request.urlopen(request, timeout=self.timeout) as response:
                    raw = response.read(max_bytes + 1)
                    if len(raw) > max_bytes:
                        raise IndexError_('Antwoord te groot')
                    return response.status, raw
            except urllib.error.HTTPError as error:
                if error.code == 404 and method in ('GET', 'DELETE'):
                    return 404, b''
                last = f'HTTP {error.code}'
                if error.code not in (408, 425, 429, 500, 502, 503, 504):
                    break
            except (urllib.error.URLError, TimeoutError, OSError) as error:
                last = type(error).__name__
            self.sleep(min(60, self.pause * 4 ** attempt))
        raise IndexError_(f'{method} {urllib.parse.urlsplit(url).netloc} mislukt: {last}')

    def json(self, url, method='GET', body=None, headers=None):
        status, raw = self.request(url, method, body, headers, max_bytes=256 * 1024 * 1024)
        return status, (json.loads(raw) if raw else None)


class Indexer:
    def __init__(self, env=os.environ, http=None, sleep=time.sleep, log=print, now=None):
        self.env = env
        self.http = http or HTTP(sleep=sleep)
        self.sleep = sleep
        self.log = log
        self.now = now or (lambda: datetime.now(timezone.utc))
        self.qdrant = env.get('WETTEN_INDEX_QDRANT_URL', 'http://qdrant:6333').rstrip('/')
        self.qdrant_headers = {'api-key': env['WETTEN_INDEX_QDRANT_API_KEY']} if env.get('WETTEN_INDEX_QDRANT_API_KEY') else {}
        self.litellm = env.get('LITELLM_URL', 'http://litellm:4000').rstrip('/')
        self.litellm_key = env.get('LITELLM_API_KEY', '')
        self.model = env.get('WETTEN_INDEX_EMBEDDING_MODEL', '').strip()
        self.types = types_setting(env.get('WETTEN_INDEX_TYPES'))
        self.pause = float(env.get('WETTEN_INDEX_PAUSE_SECONDS') or 0.5)
        self.max_laws = int(env.get('WETTEN_INDEX_MAX_LAWS_PER_RUN') or 0)
        self.state_file = env.get('WETTEN_INDEX_STATE_FILE', '/state/manifest.json')
        self.timezone = ZoneInfo(env.get('WETTEN_INDEX_TIMEZONE') or 'Europe/Amsterdam')

    # --- state ---------------------------------------------------------
    def load_state(self):
        try:
            with open(self.state_file, encoding='utf-8') as handle:
                state = json.load(handle)
            if state.get('schema') == SCHEMA and isinstance(state.get('laws'), dict):
                return state
        except (OSError, ValueError):
            pass
        return {'schema': SCHEMA, 'model': None, 'dimensions': None, 'laws': {}}

    def save_state(self, state):
        directory = os.path.dirname(self.state_file) or '.'
        os.makedirs(directory, exist_ok=True)
        temporary = f'{self.state_file}.tmp'
        with open(temporary, 'w', encoding='utf-8') as handle:
            json.dump(state, handle, ensure_ascii=False, sort_keys=True)
        os.replace(temporary, self.state_file)

    # --- sources -------------------------------------------------------
    def regulations(self, date):
        kinds = ' or '.join(f'dcterms.type=={kind}' for kind in self.types)
        query = f'overheidbwb.geldigheidsdatum=={date} and ({kinds})'
        laws, start, total = [], 1, None
        while total is None or start <= total:
            params = {'operation': 'searchRetrieve', 'version': '2.0', 'x-connection': 'BWB',
                      'maximumRecords': '1000', 'startRecord': str(start), 'query': query}
            _, raw = self.http.request(f'{SRU}?{urllib.parse.urlencode(params)}', max_bytes=64 * 1024 * 1024)
            total, page = parse_search(raw)
            laws.extend(page)
            start += 1000
            self.sleep(self.pause)
        unique = {}
        for law in laws:
            current = unique.get(law['bwb_id'])
            if current is None or (law['valid_from'] or '') > (current['valid_from'] or ''):
                unique[law['bwb_id']] = law
        if total and len(unique) == 0:
            raise IndexError_('De zoekdienst gaf regelingen terug zonder bruikbare tekstlocatie')
        return unique

    # --- embeddings ----------------------------------------------------
    def embed(self, texts):
        if not self.model:
            return None
        _, result = self.http.json(f'{self.litellm}/v1/embeddings', 'POST', {'model': self.model, 'input': texts},
                                   {'Authorization': f'Bearer {self.litellm_key}'})
        rows = result.get('data') if isinstance(result, dict) else None
        if not isinstance(rows, list) or len(rows) != len(texts):
            raise IndexError_('Embeddingantwoord heeft het verkeerde aantal vectoren')
        vectors = [None] * len(texts)
        for row in rows:
            index = row.get('index') if isinstance(row, dict) else None
            vector = row.get('embedding') if isinstance(row, dict) else None
            if type(index) is not int or not 0 <= index < len(texts) or vectors[index] is not None:
                raise IndexError_('Embeddingantwoord heeft ongeldige indexen')
            if not isinstance(vector, list) or not vector or not all(type(x) in (int, float) and math.isfinite(x) for x in vector):
                raise IndexError_('Embeddingantwoord bevat een ongeldige vector')
            vectors[index] = vector
        return vectors

    # --- qdrant --------------------------------------------------------
    def collection_url(self, suffix=''):
        return f'{self.qdrant}/collections/{COLLECTION}{suffix}'

    def ensure_collection(self, state):
        status, info = self.http.json(self.collection_url(), headers=self.qdrant_headers)
        dimensions = None
        if self.model:
            dimensions = len(self.embed(['wet'])[0])
        wanted = {'model': self.model or None, 'dimensions': dimensions}
        exists = status == 200
        if exists and (state.get('model'), state.get('dimensions')) != (wanted['model'], wanted['dimensions']):
            self.log(json.dumps({'event': 'wetten_index_recreate', 'reason': 'model_changed'}))
            self.http.json(self.collection_url(), 'DELETE', headers=self.qdrant_headers)
            exists = False
        if not exists:
            body = {'sparse_vectors': {SPARSE: {'modifier': 'idf'}}, 'vectors': {}}
            if dimensions:
                body['vectors'] = {DENSE: {'size': dimensions, 'distance': 'Cosine'}}
            self.http.json(self.collection_url(), 'PUT', body, self.qdrant_headers)
            for field in ('bwb_id', 'type'):
                self.http.json(self.collection_url('/index?wait=true'), 'PUT',
                               {'field_name': field, 'field_schema': 'keyword'}, self.qdrant_headers)
            state.update({'schema': SCHEMA, 'laws': {}, **wanted})
            self.save_state(state)

    def delete_law(self, bwb_id):
        self.http.json(self.collection_url('/points/delete?wait=true'), 'POST',
                       {'filter': {'must': [{'key': 'bwb_id', 'match': {'value': bwb_id}}]}}, self.qdrant_headers)

    def upsert(self, points):
        for start in range(0, len(points), 64):
            batch = points[start:start + 64]
            dense = self.embed([f"{p['header']}\n{p['text']}"[:EMBED_CHARS] for p in batch])
            body = []
            for i, point in enumerate(batch):
                vector = {SPARSE: sparse_document(f"{point['header']}\n{point['text']}")}
                if dense:
                    vector[DENSE] = dense[i]
                body.append({'id': point['id'], 'vector': vector, 'payload': point['payload']})
            self.http.json(self.collection_url('/points?wait=true'), 'PUT', {'points': body}, self.qdrant_headers)

    # --- sync ----------------------------------------------------------
    def sync(self):
        started = self.now()
        date = started.astimezone(self.timezone).date().isoformat()
        indexed_at = started.isoformat(timespec='seconds')
        state = self.load_state()
        self.ensure_collection(state)
        current = self.regulations(date)
        counts = {'regulations': len(current), 'indexed': 0, 'unchanged': 0, 'removed': 0, 'failed': 0, 'articles': 0, 'deferred': 0}
        for bwb_id in sorted(set(state['laws']) - set(current)):
            self.delete_law(bwb_id)
            del state['laws'][bwb_id]
            counts['removed'] += 1
        self.save_state(state)
        work = [law for bwb_id, law in sorted(current.items()) if state['laws'].get(bwb_id) != law['toestand']]
        counts['unchanged'] = len(current) - len(work)
        if self.max_laws and len(work) > self.max_laws:
            counts['deferred'] = len(work) - self.max_laws
            work = work[:self.max_laws]
        for law in work:
            try:
                _, raw = self.http.request(law['toestand'])
                articles = parse_law(raw)
                points = points_for_law(law, articles, indexed_at)
                self.delete_law(law['bwb_id'])
                self.upsert(points)
                state['laws'][law['bwb_id']] = law['toestand']
                self.save_state(state)
                counts['indexed'] += 1
                counts['articles'] += len(articles)
            except (IndexError_, ET.ParseError, ValueError) as error:
                counts['failed'] += 1
                self.log(json.dumps({'event': 'wetten_index_law_failed', 'bwb_id': law['bwb_id'], 'error': str(error)[:200]}))
            self.sleep(self.pause)
        summary = {'event': 'wetten_index_finished', 'date': date, 'model': self.model or None,
                   'types': self.types, 'seconds': round((self.now() - started).total_seconds()), **counts}
        self.log(json.dumps(summary))
        return summary


# --- hartslag ---------------------------------------------------------
# De healthcheck in docker-compose.yml roept `wetten_index.py check` aan. Die
# slaagt als de lus in de laatste HEARTBEAT_MAX_AGE seconden nog leefde: bij
# elke pauze tussen verzoeken en elke minuut tijdens het wachten op de
# volgende ronde. Het bestand bevat alleen een tijdstip.
HEARTBEAT_FILE = os.getenv('GOVCHAT_HEARTBEAT_FILE', '/tmp/govchat-heartbeat')
HEARTBEAT_MAX_AGE = 1800


def beat(now=None):
    temporary = f'{HEARTBEAT_FILE}.tmp'
    try:
        # Exclusief en alleen voor de eigen gebruiker: geen symlink volgen.
        if os.path.lexists(temporary):
            os.unlink(temporary)
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(descriptor, 'w', encoding='ascii') as handle:
            handle.write(f'{int(now if now is not None else time.time())}\n')
        os.replace(temporary, HEARTBEAT_FILE)
    except OSError as error:
        print(json.dumps({'event': 'wetten_index_heartbeat_failed', 'error': type(error).__name__}), flush=True)


def heartbeat_fresh(now=None, max_age=HEARTBEAT_MAX_AGE):
    try:
        with open(HEARTBEAT_FILE, encoding='ascii') as handle:
            last = int(handle.read().strip())
    except (OSError, ValueError):
        return False
    return (now if now is not None else time.time()) - last <= max_age


def sleep_with_heartbeat(seconds, sleep=time.sleep, step=60):
    beat()
    remaining = seconds
    while remaining > 0:
        sleep(min(step, remaining))
        remaining -= step
        beat()


def main(argv):
    command = argv[1] if len(argv) > 1 else 'loop'
    if command == 'check':
        return 0 if heartbeat_fresh() else 1
    if command not in ('loop', 'once'):
        print('Gebruik: wetten_index.py [loop|once|check]', file=sys.stderr)
        return 2
    interval = setting('WETTEN_INDEX_INTERVAL_HOURS', 24, 1, 24 * 14)
    indexer = Indexer(sleep=sleep_with_heartbeat)
    beat()
    while True:
        try:
            summary = indexer.sync()
            failed = summary['failed'] > 0
        except (IndexError_, ET.ParseError, ValueError, OSError) as error:
            print(json.dumps({'event': 'wetten_index_error', 'error': str(error)[:300]}), flush=True)
            failed = True
        if command == 'once':
            return 1 if failed else 0
        sleep_with_heartbeat(interval * 3600)


if __name__ == '__main__':
    sys.exit(main(sys.argv))
