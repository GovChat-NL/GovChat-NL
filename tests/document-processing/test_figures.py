"""Describing figures in PDFs with a vision model through LiteLLM.

Synthetic documents and a mock LiteLLM only; no provider, key or network.
"""
import base64
import importlib.util
import json
import pathlib
import subprocess
import sys
import time

import httpx
import jwt
import pytest
from fastapi.testclient import TestClient
from fixtures import figure_pdf, pdf

ROOT = pathlib.Path(__file__).resolve().parents[2]
EXTRACTOR = ROOT / 'services/document-extractor'
spec = importlib.util.spec_from_file_location('extractor_figures', EXTRACTOR / 'app.py')
e = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = e
spec.loader.exec_module(e)
SECRET = 'synthetic-contract-test-secret-000000000000'
TIKA_TEXT = 'Synthetische tekst gelezen door Tika 12345,67'
DESCRIPTION = 'Staafdiagram met drie staven die oplopen van 2024 naar 2026.'


def token():
    now = int(time.time())
    return 'Bearer ' + jwt.encode({'id': 'synthetic-owner', 'iat': now, 'exp': now + 300}, SECRET, algorithm='HS256')


def write_config(tmp_path, **overrides):
    path = tmp_path / 'ocr' / 'document-ocr.json'
    path.parent.mkdir(exist_ok=True)
    path.write_text(json.dumps({'version': 1, 'overrides': overrides}))
    return str(path)


def chat(text):
    return {'choices': [{'message': {'role': 'assistant', 'content': text}}]}


class Harness:
    def __init__(self, tmp_path, *, config=None, answers=None, key='synthetic-litellm-key',
                 url='http://litellm.test:4000', tika_text=TIKA_TEXT, max_output=None, defaults=()):
        self.calls = []
        answers = answers if answers is not None else [chat(DESCRIPTION)]

        async def fake_tika(request):
            if request.url.path == '/version':
                return httpx.Response(200, text='Apache Tika 4.3.0')
            return httpx.Response(200, json=[{'tk:content': tika_text, 'xmpTPg:NPages': '3'}])

        async def fake_litellm(request):
            self.calls.append(request)
            value = answers[min(len(self.calls) - 1, len(answers) - 1)]
            if isinstance(value, Exception):
                raise value
            if isinstance(value, httpx.Response):
                return value
            return httpx.Response(200, json=value)

        extra = {'max_output': max_output} if max_output else {}
        settings = e.Settings(secret=SECRET, scratch=str(tmp_path / 'scratch'), ocr_defaults=tuple(dict(defaults).items()),
                              ocr_config_file=config or '', ocr_url=url, ocr_api_key=key, **extra)
        (tmp_path / 'scratch').mkdir(exist_ok=True)
        self.app = e.create_app(settings, httpx.MockTransport(fake_tika), httpx.MockTransport(fake_litellm))

    def upload(self, client, data, filename='rapport.pdf', mime='application/pdf'):
        return client.post('/text', headers={'Authorization': token()},
                           data={'file_id': 'synthetic-file'}, files={'file': (filename, data, mime)})


def enabled(tmp_path, **extra):
    return write_config(tmp_path, figures_enabled=True, figures_model='synthetic-vision', **extra)


def test_chart_page_is_described_and_appended(tmp_path):
    h = Harness(tmp_path, config=enabled(tmp_path))
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf(chart_pages=(2,)))
        health = client.get('/health').json()
    assert response.status_code == 200
    text = response.json()['text']
    assert text.startswith(TIKA_TEXT)
    assert e.FIGURE_HEADER in text
    assert f'[Afbeelding op pagina 2: {DESCRIPTION}]' in text
    assert len(h.calls) == 1
    request = h.calls[0]
    assert request.url.path == '/v1/chat/completions'
    assert request.headers['authorization'] == 'Bearer synthetic-litellm-key'
    body = json.loads(request.content)
    assert body['model'] == 'synthetic-vision'
    assert body['messages'][0]['content'] == e.FIGURE_PROMPT
    image = body['messages'][1]['content'][1]['image_url']['url']
    assert image.startswith('data:image/png;base64,')
    assert base64.b64decode(image.split(',', 1)[1])[:8] == b'\x89PNG\r\n\x1a\n'
    assert health['figures']['enabled'] is True
    assert health['figures']['figure_described'] == 1
    assert 'synthetic-vision' not in json.dumps(health)


def test_on_by_default_with_the_orchestrator_vision_model(tmp_path):
    defaults = e.ocr_environment({'N8N_ORCHESTRATOR_VISION_MODEL': 'synthetic-orchestrator-vision'})
    assert defaults['figures_enabled'] is True
    assert defaults['figures_model'] == 'synthetic-orchestrator-vision'
    h = Harness(tmp_path, defaults=defaults)
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf())
    assert f'[Afbeelding op pagina 2: {DESCRIPTION}]' in response.json()['text']
    assert json.loads(h.calls[0].content)['model'] == 'synthetic-orchestrator-vision'


def test_own_model_wins_over_orchestrator_vision_model():
    values = e.ocr_environment({'N8N_ORCHESTRATOR_VISION_MODEL': 'orchestrator-vision', 'DOCUMENT_FIGURES_MODEL': 'eigen-vision'})
    assert values['figures_model'] == 'eigen-vision'


@pytest.mark.parametrize('vision', ['', 'model met spatie'])
def test_without_usable_vision_model_nothing_is_sent(tmp_path, vision):
    defaults = e.ocr_environment({'N8N_ORCHESTRATOR_VISION_MODEL': vision})
    assert defaults['figures_model'] == ''
    h = Harness(tmp_path, defaults=defaults)
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf())
    assert response.json()['text'] == TIKA_TEXT
    assert h.calls == []


def test_switched_off_sends_nothing(tmp_path):
    defaults = e.ocr_environment({'DOCUMENT_FIGURES_ENABLED': 'false', 'N8N_ORCHESTRATOR_VISION_MODEL': 'synthetic-vision'})
    h = Harness(tmp_path, defaults=defaults)
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf())
        health = client.get('/health').json()
    assert response.json()['text'] == TIKA_TEXT
    assert h.calls == []
    assert health['figures']['enabled'] is False


@pytest.mark.parametrize('overrides,key', [
    ({'figures_enabled': True}, 'synthetic-litellm-key'),
    ({'figures_enabled': False, 'figures_model': 'synthetic-vision'}, 'synthetic-litellm-key'),
    ({'figures_enabled': True, 'figures_model': 'synthetic-vision'}, ''),
])
def test_needs_switch_model_and_key(tmp_path, overrides, key):
    h = Harness(tmp_path, config=write_config(tmp_path, **overrides), key=key)
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf())
    assert response.json()['text'] == TIKA_TEXT
    assert h.calls == []


def test_pages_without_pictures_are_not_sent(tmp_path):
    h = Harness(tmp_path, config=enabled(tmp_path))
    with TestClient(h.app) as client:
        response = h.upload(client, pdf('digital', pages=3))
    assert response.json()['text'] == TIKA_TEXT
    assert h.calls == []


def test_only_other_formats_untouched(tmp_path):
    h = Harness(tmp_path, config=enabled(tmp_path))
    with TestClient(h.app) as client:
        response = h.upload(client, 'Platte tekst'.encode(), filename='notitie.txt', mime='text/plain')
    assert response.json()['text'] == 'Platte tekst'
    assert h.calls == []


def test_no_figure_answer_adds_nothing(tmp_path):
    h = Harness(tmp_path, config=enabled(tmp_path), answers=[chat('GEEN FIGUUR')])
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf())
    assert response.json()['text'] == TIKA_TEXT
    assert len(h.calls) == 1


@pytest.mark.parametrize('answer,code', [
    (httpx.Response(500, json={'error': 'synthetic'}), 'http_500'),
    (httpx.Response(200, json={'unexpected': True}), 'invalid_response'),
    (httpx.ConnectError('synthetic'), 'invalid_response'),
    (httpx.Response(200, json=chat(None)), 'invalid_response'),
])
def test_failure_keeps_text(tmp_path, caplog, answer, code):
    h = Harness(tmp_path, config=enabled(tmp_path), answers=[answer])
    with caplog.at_level('INFO'), TestClient(h.app) as client:
        response = h.upload(client, figure_pdf())
        health = client.get('/health').json()
    assert response.status_code == 200
    assert response.json()['text'] == TIKA_TEXT
    assert health['figures']['figure_failures'] == 1
    events = [json.loads(r.getMessage()) for r in caplog.records if 'document_figures' in r.getMessage()]
    assert {'event': 'document_figures', 'result': 'failures', 'code': code} in events
    # Logs carry fixed codes only, never document text, model names or keys.
    assert 'synthetic-vision' not in caplog.text and 'synthetic-litellm-key' not in caplog.text


@pytest.mark.parametrize('status', [400, 404])
def test_unknown_model_falls_back_quietly_and_is_not_retried(tmp_path, caplog, status):
    h = Harness(tmp_path, config=enabled(tmp_path), answers=[httpx.Response(status, json={'error': 'synthetic'})])
    with caplog.at_level('INFO'), TestClient(h.app) as client:
        first = h.upload(client, figure_pdf(chart_pages=(1, 2, 3)))
        second = h.upload(client, figure_pdf(chart_pages=(1, 2, 3)))
        health = client.get('/health').json()
    assert first.status_code == second.status_code == 200
    assert first.json()['text'] == second.json()['text'] == TIKA_TEXT
    assert len(h.calls) == 1, 'one failed page stops the document and the next uploads'
    assert health['figures']['model_available'] is False
    events = [json.loads(r.getMessage()) for r in caplog.records if 'document_figures' in r.getMessage()]
    assert {'event': 'document_figures', 'result': 'failures', 'code': 'model_unavailable'} in events
    assert {'event': 'document_figures', 'result': 'skipped', 'code': 'model_unavailable'} in events


def test_page_limit_skips_rest(tmp_path):
    h = Harness(tmp_path, config=enabled(tmp_path, figures_max_pages=1),
                answers=[chat('Eerste figuur.'), chat('Tweede figuur.')])
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf(chart_pages=(1, 2, 3)))
        health = client.get('/health').json()
    text = response.json()['text']
    assert '[Afbeelding op pagina 1: Eerste figuur.]' in text
    assert 'Tweede figuur' not in text
    assert len(h.calls) == 1
    assert health['figures']['figure_skipped'] == 2


def test_text_limit_keeps_original(tmp_path):
    h = Harness(tmp_path, config=enabled(tmp_path), answers=[chat('lang ' * 800)],
                max_output=len(TIKA_TEXT) + 200)
    with TestClient(h.app) as client:
        response = h.upload(client, figure_pdf())
    assert response.json()['text'] == TIKA_TEXT


def test_scanned_pages_are_left_to_ocr(tmp_path):
    out = tmp_path / 'out'
    out.mkdir()
    source = tmp_path / 'mixed.pdf'
    source.write_bytes(figure_pdf(chart_pages=(1,), scan_pages=(2,)))
    result = subprocess.run([sys.executable, str(EXTRACTOR / 'figures.py'), str(source), str(out), '10'],
                            capture_output=True, check=True, timeout=60)
    found = json.loads(result.stdout)
    assert found == {'pages': [{'page': 1, 'file': 'page-1.png'}], 'candidates': 1}
    image = (out / 'page-1.png').read_bytes()
    assert image[:8] == b'\x89PNG\r\n\x1a\n'


def test_broken_pdf_gives_no_candidates_and_no_crash(tmp_path):
    out = tmp_path / 'out'
    out.mkdir()
    source = tmp_path / 'broken.pdf'
    source.write_bytes(b'%PDF-1.7\nniet echt\n')
    result = subprocess.run([sys.executable, str(EXTRACTOR / 'figures.py'), str(source), str(out), '10'],
                            capture_output=True, timeout=60)
    assert result.returncode != 0 or json.loads(result.stdout)['pages'] == []


@pytest.mark.parametrize('env,valid', [
    ({'DOCUMENT_FIGURES_ENABLED': 'true', 'DOCUMENT_FIGURES_MODEL': 'vision-model'}, True),
    ({'DOCUMENT_FIGURES_ENABLED': 'ja'}, False),
    ({'DOCUMENT_FIGURES_ENABLED': 'false'}, True),
    ({'DOCUMENT_FIGURES_MAX_PAGES': '0'}, False),
    ({'DOCUMENT_FIGURES_MAX_PAGES': '51'}, False),
    ({'DOCUMENT_FIGURES_TIMEOUT_MS': '4999'}, False),
    ({'DOCUMENT_FIGURES_MODEL': 'model met spatie'}, False),
])
def test_environment_validation(env, valid):
    if valid:
        values = e.ocr_environment(env)
        assert values['figures_enabled'] is (env.get('DOCUMENT_FIGURES_ENABLED') != 'false')
    else:
        with pytest.raises(ValueError):
            e.ocr_environment(env)


def test_panel_overrides_environment(tmp_path):
    defaults = e.ocr_environment({'DOCUMENT_FIGURES_ENABLED': 'true', 'DOCUMENT_FIGURES_MODEL': 'env-vision'})
    policy = e.load_ocr_policy(defaults, write_config(tmp_path, figures_enabled=False))
    assert policy.figures is False
    policy = e.load_ocr_policy(defaults, write_config(tmp_path, figures_model='panel-vision'))
    assert policy.figures and policy.figures_model == 'panel-vision'
