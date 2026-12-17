"""Cloud OCR through LiteLLM with Tesseract (Tika) as fallback.

Synthetic documents and a mock LiteLLM only; no provider, key or network.
"""
import base64
import importlib.util
import json
import pathlib
import sys
import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from fixtures import pdf

ROOT = pathlib.Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location('extractor_cloud_ocr', ROOT / 'services/document-extractor/app.py')
e = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = e
spec.loader.exec_module(e)
SECRET = 'synthetic-contract-test-secret-000000000000'
GARBAGE = '\ufffd' * 6000 + ' ' * 1000
CLOUD_TEXT = 'Synthetische scan herkend door de cloud: Jaar 2026 bedrag 12345,67'
TIKA_TEXT = 'Synthetische tekst gelezen door Tika 12345,67'


def token():
    now = int(time.time())
    return 'Bearer ' + jwt.encode({'id': 'synthetic-owner', 'iat': now, 'exp': now + 300}, SECRET, algorithm='HS256')


def write_config(tmp_path, **overrides):
    path = tmp_path / 'ocr' / 'document-ocr.json'
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps({'version': 1, 'overrides': overrides}))
    return str(path)


def cloud_pages(count, text=CLOUD_TEXT):
    return {'pages': [{'index': i, 'markdown': f'{text} pagina {i + 1}'} for i in range(count)],
            'object': 'ocr'}


class Harness:
    def __init__(self, tmp_path, *, config=None, cloud=None, tika=None, url='http://litellm.test:4000',
                 key='synthetic-litellm-key', defaults=()):
        self.tika_calls, self.cloud_calls = [], []
        tika = tika if tika is not None else [TIKA_TEXT]
        cloud = cloud if cloud is not None else [cloud_pages(2)]

        async def fake_tika(request):
            if request.url.path == '/version':
                return httpx.Response(200, text='Apache Tika 4.3.0')
            self.tika_calls.append(request)
            value = tika[min(len(self.tika_calls) - 1, len(tika) - 1)]
            return httpx.Response(200, json=[{'tk:content': value, 'xmpTPg:NPages': '2'}])

        async def fake_cloud(request):
            self.cloud_calls.append(request)
            value = cloud[min(len(self.cloud_calls) - 1, len(cloud) - 1)]
            if isinstance(value, Exception):
                raise value
            if isinstance(value, httpx.Response):
                return value
            return httpx.Response(200, json=value)

        settings = e.Settings(secret=SECRET, scratch=str(tmp_path / 'scratch'), ocr_defaults=tuple(defaults),
                              ocr_config_file=config or '', ocr_url=url, ocr_api_key=key)
        (tmp_path / 'scratch').mkdir(exist_ok=True)
        self.app = e.create_app(settings, httpx.MockTransport(fake_tika), httpx.MockTransport(fake_cloud))

    def upload(self, client, data, filename='scan.pdf', mime='application/pdf'):
        return client.post('/text', headers={'Authorization': token()},
                           data={'file_id': 'synthetic-file'}, files={'file': (filename, data, mime)})


def test_scan_goes_to_cloud_ocr_and_not_to_tesseract(tmp_path):
    h = Harness(tmp_path, config=write_config(tmp_path, provider='litellm', model='synthetic-ocr'))
    with TestClient(h.app) as c:
        response = h.upload(c, pdf('scan', pages=2))
        assert response.status_code == 200, response.text
        assert response.json()['text'].startswith(CLOUD_TEXT)
        assert 'pagina 2' in response.json()['text']
        assert not h.tika_calls
        request = h.cloud_calls[0]
        assert request.url.path == '/v1/ocr'
        assert request.headers['authorization'] == 'Bearer synthetic-litellm-key'
        body = json.loads(request.content)
        assert body['model'] == 'synthetic-ocr'
        assert body['document']['type'] == 'document_url'
        assert body['document']['document_url'].startswith('data:application/pdf;base64,')
        assert base64.b64decode(body['document']['document_url'].split(',', 1)[1]).startswith(b'%PDF-')
        health = c.get('/health').json()['ocr']
        assert health['method'] == 'cloud' and health['cloud_ocr_successes'] == 1
        assert 'synthetic-ocr' not in json.dumps(health)


@pytest.mark.parametrize('failure', [httpx.Response(500), httpx.Response(401),
    httpx.ConnectError('synthetic outage'), cloud_pages(1), {'unexpected': True},
    cloud_pages(2, GARBAGE), httpx.Response(200, content=b'not json')])
def test_cloud_failure_falls_back_to_tesseract(tmp_path, failure, caplog):
    h = Harness(tmp_path, config=write_config(tmp_path, provider='litellm', model='synthetic-ocr'),
                cloud=[failure])
    with caplog.at_level('INFO', logger='govchat.document_extractor'):
        with TestClient(h.app) as c:
            response = h.upload(c, pdf('scan', pages=2))
            assert response.status_code == 200, response.text
            assert response.json()['text'] == TIKA_TEXT
            assert len(h.cloud_calls) == 1 and len(h.tika_calls) == 1
            assert c.get('/health').json()['ocr']['cloud_ocr_fallbacks'] == 1
    # Diagnostics hold a fixed code only: no model, key, text or address.
    for secret in ['synthetic-ocr', 'synthetic-litellm-key', 'litellm.test', 'Synthetische']:
        assert secret not in caplog.text


def test_digital_pdf_stays_local(tmp_path):
    h = Harness(tmp_path, config=write_config(tmp_path, provider='litellm', model='synthetic-ocr'))
    with TestClient(h.app) as c:
        assert h.upload(c, pdf('digital', pages=2)).json()['text'] == TIKA_TEXT
        assert not h.cloud_calls and len(h.tika_calls) == 1


def test_broken_text_layer_uses_cloud_before_tesseract(tmp_path):
    h = Harness(tmp_path, config=write_config(tmp_path, provider='litellm', model='synthetic-ocr'),
                tika=[GARBAGE, 'must not be used'])
    with TestClient(h.app) as c:
        response = h.upload(c, pdf('digital', pages=2))
        assert response.json()['text'].startswith(CLOUD_TEXT)
        assert len(h.tika_calls) == 1 and len(h.cloud_calls) == 1


def test_broken_text_layer_with_cloud_failure_still_uses_tesseract_recovery(tmp_path):
    h = Harness(tmp_path, config=write_config(tmp_path, provider='litellm', model='synthetic-ocr'),
                tika=[GARBAGE, TIKA_TEXT], cloud=[httpx.Response(503)])
    with TestClient(h.app) as c:
        assert h.upload(c, pdf('digital', pages=2)).json()['text'] == TIKA_TEXT
        assert len(h.tika_calls) == 2 and len(h.cloud_calls) == 1


@pytest.mark.parametrize('overrides,url,key', [
    ({}, 'http://litellm.test:4000', 'k'),                                   # default: Tesseract
    ({'provider': 'tesseract', 'model': 'synthetic-ocr'}, 'http://litellm.test:4000', 'k'),
    ({'provider': 'litellm'}, 'http://litellm.test:4000', 'k'),              # no model
    ({'provider': 'litellm', 'model': 'synthetic-ocr'}, '', 'k'),            # no address
    ({'provider': 'litellm', 'model': 'synthetic-ocr'}, 'http://litellm.test:4000', ''),  # no key
    ({'provider': 'litellm', 'model': 'synthetic-ocr', 'max_pages': 1}, 'http://litellm.test:4000', 'k'),
])
def test_cloud_not_used_unless_fully_configured(tmp_path, overrides, url, key):
    h = Harness(tmp_path, config=write_config(tmp_path, **overrides), url=url, key=key)
    with TestClient(h.app) as c:
        assert h.upload(c, pdf('scan', pages=2)).json()['text'] == TIKA_TEXT
        assert not h.cloud_calls


def test_environment_default_applies_without_panel_file(tmp_path):
    h = Harness(tmp_path, config=str(tmp_path / 'missing.json'),
                defaults={'provider': 'litellm', 'model': 'synthetic-ocr', 'max_pages': 50, 'timeout_ms': 120000}.items())
    with TestClient(h.app) as c:
        assert h.upload(c, pdf('scan', pages=2)).json()['text'].startswith(CLOUD_TEXT)


def test_panel_overrides_environment(tmp_path):
    h = Harness(tmp_path, config=write_config(tmp_path, provider='tesseract'),
                defaults={'provider': 'litellm', 'model': 'synthetic-ocr', 'max_pages': 50, 'timeout_ms': 120000}.items())
    with TestClient(h.app) as c:
        assert h.upload(c, pdf('scan', pages=2)).json()['text'] == TIKA_TEXT
        assert not h.cloud_calls


@pytest.mark.parametrize('content', ['not json', json.dumps({'version': 2, 'overrides': {}}),
    json.dumps({'version': 1, 'overrides': {'provider': 'azure'}}),
    json.dumps({'version': 1, 'overrides': {'unknown': 1}}),
    json.dumps({'version': 1, 'overrides': {'max_pages': 0}})])
def test_broken_panel_file_keeps_documents_local(tmp_path, content, caplog):
    path = tmp_path / 'document-ocr.json'
    path.write_text(content)
    h = Harness(tmp_path, config=str(path),
                defaults={'provider': 'litellm', 'model': 'synthetic-ocr', 'max_pages': 50, 'timeout_ms': 120000}.items())
    with caplog.at_level('WARNING', logger='govchat.document_extractor'):
        with TestClient(h.app) as c:
            assert h.upload(c, pdf('scan', pages=2)).json()['text'] == TIKA_TEXT
    assert not h.cloud_calls
    assert 'document_ocr_config_invalid' in caplog.text


@pytest.mark.parametrize('env,valid', [
    ({}, True),
    ({'DOCUMENT_OCR_PROVIDER': 'litellm', 'DOCUMENT_OCR_MODEL': 'azure-read'}, True),
    ({'DOCUMENT_OCR_MAX_PAGES': '2000', 'DOCUMENT_OCR_TIMEOUT_MS': '5000'}, True),
    ({'DOCUMENT_OCR_PROVIDER': 'azure'}, False),
    ({'DOCUMENT_OCR_MODEL': 'bad model'}, False),
    ({'DOCUMENT_OCR_MAX_PAGES': '0'}, False),
    ({'DOCUMENT_OCR_TIMEOUT_MS': '999999'}, False),
])
def test_environment_validation(env, valid):
    if valid:
        e.ocr_environment(env)
    else:
        with pytest.raises(ValueError):
            e.ocr_environment(env)


@pytest.mark.parametrize('url,ok', [('http://litellm:4000', True), ('https://gateway.example/', True),
    ('ftp://x', False), ('https://user:pw@x', False), ('https://x/?a=1', False), ('', False)])
def test_endpoint_validation(url, ok):
    assert (e.CloudOcr.endpoint(url) is not None) is ok


def test_textless_page_count(tmp_path):
    textlayer_spec = importlib.util.spec_from_file_location('textlayer', ROOT / 'services/document-extractor/textlayer.py')
    textlayer = importlib.util.module_from_spec(textlayer_spec)
    textlayer_spec.loader.exec_module(textlayer)
    for mode, pages, textless in [('digital', 3, 0), ('scan', 2, 2), ('mixed', 4, 2)]:
        path = tmp_path / f'{mode}.pdf'
        path.write_bytes(pdf(mode, pages=pages))
        assert textlayer.textless_pages(path) == {'pages': pages, 'textless': textless}
