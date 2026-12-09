"""Synthetic overlay browser fixtures against an explicitly selected test shell.

Manual APIs are overridden; this is not native end-to-end send acceptance.
Authentication is supplied only through TEST_EMAIL/TEST_PASSWORD, never files.
"""
import argparse
import json
import os
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ROOT = Path(__file__).resolve().parents[2]
SHARED = ROOT / 'overlay/src/shared'
ORIGIN = None


def browser_test(channel=None):
    from playwright.sync_api import sync_playwright
    account = {'email': os.environ['TEST_EMAIL'], 'password': os.environ['TEST_PASSWORD']}
    topics = [{'id': f'topic{i}', 'title': f'Synthetisch onderwerp {i}', 'kind': 'topics', 'html': '<p>Synthetische tekst</p>' * 60} for i in range(35)]
    chapter = {'id': 'intro', 'title': 'Synthetisch hoofdstuk', 'kind': 'chapters', 'html': '<p>Synthetisch hoofdstuk</p>'}
    document = {'ok': True, 'enabled': True, 'revision': 'r1', 'title': 'Handleiding', 'subtitle': 'DO NOT RENDER',
                'sections': [{**chapter, 'items': topics}], 'passages': [chapter, *topics], 'tools': [
                    {'id': f'tool{i}', 'category': 'action' if i < 5 else 'retrieval', 'name': f'Synthetische tool {i}',
                      'status': 'available', 'passageId': 'topic34'} for i in range(9)]}
    sends, reads, refreshes = [], [], []
    with sync_playwright() as p:
        browser = p.chromium.launch(channel=channel, headless=True)
        context = browser.new_context(viewport={'width': 1440, 'height': 1000})

        def route_request(route):
            request = route.request
            url = urlparse(request.url)
            if (url.scheme, url.netloc) != (urlparse(ORIGIN).scheme, urlparse(ORIGIN).netloc):
                route.abort()
                return
            if url.path == '/api/auth/refresh':
                refreshes.append(url.path)
            if request.method == 'POST' and any(url.path.startswith(prefix) for prefix in ['/api/agents', '/api/ask', '/api/messages', '/api/conversations']):
                sends.append(url.path)
                route.abort()
                return
            if url.path.endswith('/overlay.js'):
                route.fulfill(status=200, content_type='text/javascript', body='')
                return
            if url.path.startswith('/__manual_ux__/'):
                filename = url.path.rsplit('/', 1)[-1]
                file = SHARED / filename
                assert file.parent == SHARED and file.is_file()
                route.fulfill(status=200, content_type='text/css' if filename.endswith('.css') else 'text/javascript', body=file.read_text(encoding='utf-8'))
                return
            if url.path.startswith('/govchat-api/manual/'):
                action = url.path.rsplit('/', 1)[-1]
                reads.append(action)
                if action == 'config':
                    body = {'ok': True, 'enabled': True, 'revision': 'r1', 'autoOpen': 'never'}
                elif action == 'get':
                    requested_id = parse_qs(url.query)['id'][0]
                    body = {'ok': True, 'revision': 'r1', 'passage': next(item for item in document['passages'] if item['id'] == requested_id)}
                else:
                    body = document
                route.fulfill(status=200, content_type='application/json', body=json.dumps(body))
                return
            route.continue_()

        context.route('**/*', route_request)
        response = context.request.post(ORIGIN + '/api/auth/login', data={'email': account['email'], 'password': account['password']})
        assert response.ok, 'Test authentication failed (response details suppressed)'
        del response, account
        page = context.new_page()
        page.goto(ORIGIN + '/c/new')
        composer = page.locator('#prompt-textarea')
        composer.wait_for(state='visible')
        # Deliberately isolate the overlay fixture from any installed native hook.
        page.evaluate("() => window.addEventListener('govchat:manual-composer', event => event.stopImmediatePropagation(), true)")
        composer.fill('Synthetic draft — do not send')
        page.evaluate("async () => { window.manualUX = await import('/__manual_ux__/help.js'); await window.manualUX.initializeManual({auto:false}); await window.manualUX.openManual({id:'topic34', revision:'r1'}); }")
        modal = page.locator('#gc-manual-modal')
        modal.wait_for(state='visible')
        assert page.locator('.gc-manual-resize').count() == 8
        assert page.locator('.gc-manual-sizing,input[type=range],.gc-manual-subtitle,.gc-manual-history').count() == 0
        assert page.locator('.gc-manual-chapter').count() == 1
        assert page.locator('.gc-manual-chapter').get_attribute('aria-expanded') == 'true'
        selected = page.locator('#gc-manual-nav [aria-current=page]')
        assert selected.get_attribute('data-manual-id') == 'topic34'
        assert page.locator('#gc-manual-nav').is_visible()
        assert page.locator('.gc-manual-tools-toggle').get_attribute('aria-expanded') == 'false'
        assert page.locator('.gc-manual-nav-list').evaluate('(el) => el.scrollTop') > 0
        assert page.locator('.gc-manual-tool button').count() == 9
        assert page.locator('.gc-manual-tool').count() == 9
        assert page.locator('.gc-manual-tool-status').count() == 0
        assert page.locator('.gc-manual-tool-groups').is_hidden(), 'Tools start collapsed in the header'
        assert page.locator('.gc-manual-tool-group h3').all_text_contents()[0].startswith('Tools')
        assert page.locator('.gc-manual-tool-group summary').count() == 0
        assert page.locator('.gc-manual-tools').bounding_box()['y'] < page.locator('.gc-manual-intro').bounding_box()['y']

        # Root/header/overview geometry stays fixed through actual repeated
        # click navigation, no ancestor scroll or unsolicited authentication.
        before_header = page.locator('.gc-manual-header').bounding_box()
        before_tools = page.locator('.gc-manual-tools').bounding_box()
        before_root = page.evaluate('() => ({x: scrollX, y: scrollY, modal: document.querySelector("#gc-manual-modal").scrollTop})')
        refresh_count, read_count = len(refreshes), len(reads)
        page.evaluate('() => { window.__overviewNode = document.querySelector(".gc-manual-tool-groups"); }')
        for topic_id in ['topic33', 'topic32', 'topic31', 'topic30', 'topic34', 'topic34']:
            page.locator('#gc-manual-nav [data-manual-id=' + topic_id + ']').click()
            page.wait_for_function('(id) => document.querySelector("#gc-manual-nav [aria-current=page]")?.dataset.manualId === id', arg=topic_id)
            assert page.locator('.gc-manual-header').bounding_box() == before_header
            assert page.locator('.gc-manual-tools').bounding_box() == before_tools
            assert page.evaluate('() => ({x: scrollX, y: scrollY, modal: document.querySelector("#gc-manual-modal").scrollTop})') == before_root
            assert page.url == ORIGIN + '/c/new'
            assert page.locator('.gc-manual-pane').evaluate('(el) => el.scrollTop') == 0
        assert len(refreshes) == refresh_count
        assert all(action == 'get' for action in reads[read_count:])
        assert page.evaluate('() => window.__overviewNode === document.querySelector(".gc-manual-tool-groups")')

        # Unchanged current authorization must preserve exact nodes and scroll.
        page.locator('.gc-manual-tools-toggle').click()
        page.evaluate('() => { window.__articleNode = document.querySelector(".gc-manual-article"); document.querySelector(".gc-manual-pane").scrollTop = 150; }')
        page.evaluate('async () => { await window.manualUX.recheckManual(true, true); }')
        assert page.evaluate('() => window.__articleNode === document.querySelector(".gc-manual-article")')
        assert page.locator('.gc-manual-pane').evaluate('(el) => el.scrollTop') == 150
        assert page.locator('.gc-manual-tools-toggle').get_attribute('aria-expanded') == 'true'
        assert page.evaluate('() => window.__overviewNode === document.querySelector(".gc-manual-tool-groups")')
        page.locator('.gc-manual-tools-toggle').click()

        # Real pointer events, capture and CSS geometry, not DOM-double boxes.
        for direction in ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']:
            before = modal.bounding_box()
            handle = page.locator('.gc-manual-resize-' + direction).bounding_box()
            x, y = handle['x'] + handle['width'] / 2, handle['y'] + handle['height'] / 2
            dx = 25 if 'w' in direction else -25 if 'e' in direction else 0
            dy = 25 if 'n' in direction else -25 if 's' in direction else 0
            page.mouse.move(x, y)
            page.mouse.down()
            page.mouse.move(x + dx, y + dy, steps=4)
            page.mouse.up()
            after = modal.bounding_box()
            if 'w' in direction:
                assert abs(after['x'] + after['width'] - before['x'] - before['width']) < 2
                assert after['width'] < before['width']
            else:
                assert abs(after['x'] - before['x']) < 2
            if 'n' in direction:
                assert abs(after['y'] + after['height'] - before['y'] - before['height']) < 2
                assert after['height'] < before['height']
            else:
                assert abs(after['y'] - before['y']) < 2
        west = page.locator('.gc-manual-resize-w')
        before = modal.bounding_box()
        west.focus()
        page.keyboard.press('ArrowRight')
        assert modal.bounding_box()['width'] < before['width']
        page.locator('.gc-manual-full-toggle').click()
        assert page.locator('.gc-manual-resize:visible').count() == 0
        page.locator('.gc-manual-full-toggle').click()
        assert page.locator('.gc-manual-resize:visible').count() == 8

        page.locator('#gc-manual-question').fill('Hoe werkt dit synthetische onderwerp?')
        page.get_by_role('button', name='Vraag dit aan de chatbot', exact=True).click()
        # This fixture deliberately has no native send adapter: fail closed.
        assert 'niet beschikbaar' in page.locator('.gc-manual-question [role=status]').inner_text()
        page.get_by_role('button', name='Handleiding sluiten').click()
        assert composer.input_value() == 'Synthetic draft — do not send'
        assert page.url == ORIGIN + '/c/new'
        assert not sends
        page.set_viewport_size({'width': 390, 'height': 844})
        page.evaluate("() => window.manualUX.openManual({id:'topic34',revision:'r1'})")
        assert page.locator('.gc-manual-resize:visible').count() == 0
        box = modal.bounding_box()
        assert box['x'] == 0 and box['y'] == 0 and box['width'] == 390
        assert page.locator('.gc-manual-tools-toggle').get_attribute('aria-expanded') == 'false'
        assert page.locator('.gc-manual-tool-groups').is_hidden()
        page.get_by_role('button', name='Handleiding sluiten').click()
        assert not page.locator('#gc-manual-backdrop').count()
        browser.close()
    print('PASS synthetic overlay browser fixture: resize, stable navigation, plain tools, mobile and missing-hook draft preservation (not native send acceptance)')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default=os.environ.get('MANUAL_TEST_BASE_URL'), help='Explicit disposable test shell URL')
    parser.add_argument('--allow-remote', action='store_true', help='Explicitly permit a non-loopback test shell')
    parser.add_argument('--channel', help='Optional installed Chromium channel; default Playwright Chromium')
    args = parser.parse_args()
    parsed = urlparse(args.base_url or '')
    if parsed.scheme not in {'http', 'https'} or not parsed.hostname or parsed.username or parsed.password or parsed.path not in {'', '/'} or parsed.query or parsed.fragment:
        parser.error('An explicit HTTP(S) origin without credentials/path is required')
    if parsed.hostname not in {'localhost', '127.0.0.1', '::1'} and not args.allow_remote:
        parser.error('Non-loopback test shells require --allow-remote')
    if not os.environ.get('TEST_EMAIL') or not os.environ.get('TEST_PASSWORD'):
        parser.error('TEST_EMAIL and TEST_PASSWORD must be set for a disposable test account')
    ORIGIN = args.base_url.rstrip('/')
    try:
        browser_test(args.channel)
    except Exception:
        raise SystemExit('Browser fixture failed; private request/response diagnostics suppressed') from None
