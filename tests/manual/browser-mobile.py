"""Offline synthetic overlay regression; no account, native send or deployment.

All requests are fulfilled from fixtures or allowlisted production modules.
Requires Python Playwright and its installed Chromium (or --browser webkit).
"""
import argparse
import json
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from playwright.sync_api import expect, sync_playwright

SHARED = Path(__file__).resolve().parents[2] / 'overlay/src/shared'
ORIGIN = 'http://127.0.0.1:30099'
CHAPTER = {'id': 'intro', 'title': 'Testhoofdstuk', 'kind': 'chapters', 'html': '<p>Introductietekst</p>'}
TOPICS = [
    {'id': 'tool', 'title': 'Testtool', 'kind': 'topics', 'html': '<p>Tekst van de tool</p>'},
    {'id': 'link', 'title': 'Testkoppeling', 'kind': 'topics', 'html': '<p>Tekst van de koppeling</p>'},
]
TOPICS.extend({'id': f'long{i}', 'title': f'Extra testonderwerp {i}', 'kind': 'topics', 'html': '<p>Extra testtekst</p>'} for i in range(30))
TOPICS[-1]['html'] = '<p>Langere testtekst om scrollen in het leesvenster te controleren.</p>' * 50
CHAPTER['html'] += '<a href="/c/new?manual=link&manualRevision=r1">Lees de koppeling</a>'
DOCUMENT = {
    'ok': True, 'enabled': True, 'revision': 'r1', 'title': 'Testhandleiding',
    'sections': [{**CHAPTER, 'items': TOPICS}], 'passages': [CHAPTER, *TOPICS],
    'tools': [
        {'id': 'action', 'name': 'Testtool', 'category': 'action', 'status': 'available', 'passageId': 'tool'},
        {'id': 'retrieval', 'name': 'Testkoppeling', 'category': 'retrieval', 'status': 'available', 'passageId': 'link'},
    ],
}
DOCUMENT['tools'].extend({'id': f'extra{i}', 'name': f'Voorbeeldtool {i}', 'category': 'action' if i < 12 else 'retrieval', 'status': 'available', 'passageId': 'tool'} for i in range(24))


def fulfill(route):
    url = urlparse(route.request.url)
    if f'{url.scheme}://{url.netloc}' != ORIGIN:
        route.abort()
        return
    body = None
    if url.path == '/api/auth/refresh':
        body = {'token': 'synthetic-token'}
    elif url.path == '/api/user':
        body = {'id': 'synthetic-user'}
    elif url.path == '/api/config':
        body = {'appTitle': 'Test'}
    elif url.path == '/govchat-api/manual/config':
        body = {'ok': True, 'enabled': True, 'revision': 'r1', 'autoOpen': 'never'}
    elif url.path in ['/govchat-api/manual/document', '/govchat-api/manual/toc']:
        body = DOCUMENT
    elif url.path == '/govchat-api/manual/get':
        requested = parse_qs(url.query)['id'][0]
        body = {'ok': True, 'revision': 'r1', 'passage': next(p for p in DOCUMENT['passages'] if p['id'] == requested)}
    elif url.path.startswith('/shared/'):
        file = SHARED / url.path.rsplit('/', 1)[-1]
        if file.is_file() and file.suffix in ['.js', '.css']:
            route.fulfill(content_type='text/css' if file.suffix == '.css' else 'text/javascript', body=file.read_text())
            return
    elif url.path == '/c/new' and route.request.is_navigation_request():
        route.fulfill(content_type='text/html', body='''<!doctype html><html lang="nl"><head><meta charset="utf-8">
          <meta name="viewport" content="width=device-width, initial-scale=1"></head><body>
          <button id="open">Open handleiding</button><script type="module">
          window.manual = await import('/shared/help.js');
          await manual.initializeManual({auto:false});
          document.getElementById('open').onclick = () => manual.openManual();
          window.ready = true;</script></body></html>''')
        return
    if body is None:
        route.abort()
    else:
        route.fulfill(content_type='application/json', body=json.dumps(body))


def compact(page):
    return page.viewport_size['width'] <= 760 or page.locator('#gc-manual-modal').bounding_box()['width'] <= 760


def open_navigation(page):
    if page.locator('.gc-manual-nav-toggle').get_attribute('aria-expanded') == 'false':
        page.locator('.gc-manual-nav-toggle').click()


def settle_sidebar(page):
    page.wait_for_function('document.querySelector(".gc-manual-body").getAnimations().every(a => a.playState !== "running")')


def reader(page, passage):
    expect(page.locator(f'[data-manual-passage="{passage}"]')).to_be_visible()
    if compact(page):
        expect(page.locator('#gc-manual-nav')).to_be_hidden()
        expect(page.locator('.gc-manual-nav-toggle')).to_have_attribute('aria-expanded', 'false')
    else:
        expect(page.locator('#gc-manual-nav')).to_be_visible()
        expect(page.locator('.gc-manual-nav-toggle')).to_have_attribute('aria-expanded', 'true')
        nav_box = page.locator('#gc-manual-nav').bounding_box()
        reader_box = page.locator('.gc-manual-reader').bounding_box()
        assert reader_box['x'] >= nav_box['x'] + nav_box['width'] - 1
    expect(page.locator('.gc-manual-reader')).to_have_js_property('inert', False)
    expect(page.locator('.gc-manual-nav-shade')).to_be_hidden()
    expect(page.locator('.gc-manual-tools-toggle')).to_have_attribute('aria-expanded', 'false')
    expect(page.locator('.gc-manual-tool-groups')).to_be_hidden()
    expect(page.locator('.gc-manual-pane')).to_be_focused()
    box = page.locator(f'[data-manual-passage="{passage}"]').bounding_box()
    assert box['y'] < page.viewport_size['height'] - 44, 'Selected text must be on screen'


def run(browser_name, executable_path=None):
    with sync_playwright() as p:
        browser = getattr(p, browser_name).launch(headless=True, executable_path=executable_path)
        theme_signatures = {}
        try:
            for width, height in [(390, 844), (760, 1000), (1024, 768), (1169, 550), (1440, 1000)]:
                context = browser.new_context(viewport={'width': width, 'height': height}, has_touch=True, is_mobile=width <= 760)
                context.route('**/*', fulfill)
                page = context.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(ORIGIN + '/c/new')
                page.wait_for_function('window.ready === true')
                page.locator('#open').click()
                expect(page.locator('[data-manual-passage="intro"]')).to_be_visible()
                settle_sidebar(page)
                expect(page.locator('#gc-manual-modal')).to_have_attribute('data-manual-layout', '20261209-tools-wrench')
                assert page.locator('#gc-manual-style').get_attribute('href').endswith('manual.css?v=20261209-tools-wrench')
                expect(page.locator('.gc-manual-nav-toggle')).to_be_visible()
                if compact(page):
                    expect(page.locator('#gc-manual-nav')).to_be_hidden()
                else:
                    expect(page.locator('#gc-manual-nav')).to_be_visible()
                    expect(page.locator('.gc-manual-nav-header')).to_be_hidden()
                    assert page.locator('#gc-manual-nav h2').all_text_contents().count('Inhoudsopgave') == 0
                expect(page.locator('.gc-manual-tools-toggle')).to_have_attribute('aria-expanded', 'false')
                expect(page.locator('.gc-manual-tools-toggle svg')).to_have_count(1)
                expect(page.locator('.gc-manual-tools-toggle svg')).to_have_attribute('aria-hidden', 'true')
                expect(page.locator('.gc-manual-tool-groups')).to_be_hidden()
                modal_box = page.locator('#gc-manual-modal').bounding_box()
                opening_box = modal_box.copy()
                assert abs(modal_box['x'] + modal_box['width'] / 2 - width / 2) < 1
                assert abs(modal_box['y'] + modal_box['height'] / 2 - height / 2) < 1
                nav_button_box = page.locator('.gc-manual-nav-toggle').bounding_box()
                title_box = page.locator('#gc-manual-title').bounding_box()
                assert nav_button_box['x'] <= modal_box['x'] + 24
                if width > 760:
                    actions_box = page.locator('.gc-manual-actions').bounding_box()
                    assert title_box['x'] >= nav_button_box['x'] + nav_button_box['width']
                    assert actions_box['x'] + actions_box['width'] >= modal_box['x'] + modal_box['width'] - 24
                    assert modal_box['width'] <= 1040 and modal_box['height'] <= 720
                    if height >= 768:
                        assert modal_box['width'] / modal_box['height'] < 1.5
                    assert actions_box['x'] >= title_box['x'] + title_box['width']
                else:
                    expect(page.locator('.gc-manual-full-toggle')).to_be_hidden()
                    expect(page.locator('.gc-manual-print-toggle')).to_be_hidden()
                    close_box = page.locator('.gc-manual-close').bounding_box()
                    assert abs(close_box['y'] - nav_button_box['y']) < 1
                    assert close_box['x'] + close_box['width'] >= modal_box['width'] - 24
                    assert title_box['y'] >= nav_button_box['y'] + nav_button_box['height']
                article_box = page.locator('.gc-manual-article').bounding_box()
                assert article_box['width'] <= 760
                reader_box = page.locator('.gc-manual-reader').bounding_box()
                assert abs(article_box['x'] + article_box['width'] / 2 - reader_box['x'] - reader_box['width'] / 2) < 1
                for selector in ['.gc-manual-question']:
                    box = page.locator(selector).bounding_box()
                    assert abs(box['x'] - article_box['x']) < 1
                    assert abs(box['width'] - article_box['width']) < 1
                intro_box = page.locator('.gc-manual-intro').bounding_box()
                assert intro_box['y'] + intro_box['height'] <= article_box['y'], 'Chatbot notice belongs immediately above the item title'
                assert abs(intro_box['x'] - article_box['x']) < 1
                assert page.locator('#gc-manual-modal').evaluate('el => el.scrollWidth <= el.clientWidth + 1')
                tools_box = page.locator('.gc-manual-tools-toggle').bounding_box()
                assert page.locator('.gc-manual-actions').evaluate('el => el.contains(document.querySelector(".gc-manual-tools-toggle"))')
                close_box = page.locator('.gc-manual-close').bounding_box()
                assert close_box['x'] > tools_box['x']
                assert close_box['width'] >= 44 and close_box['height'] >= 44
                expect(page.locator('.gc-manual-close')).to_have_text('×')
                assert tools_box['x'] + tools_box['width'] >= modal_box['x'] + modal_box['width'] * .6
                assert tools_box['y'] < article_box['y'], 'Tools belong to the toolbar, not an extra content row'
                for method in (['button', 'outside', 'Escape', 'keyboard'] if compact(page) else ['outside', 'Escape', 'keyboard']):
                    before = page.locator('#gc-manual-modal').bounding_box()
                    page.locator('.gc-manual-tools-toggle').click()
                    panel = page.locator('.gc-manual-tool-groups')
                    expect(panel).to_be_visible()
                    if compact(page):
                        expect(page.locator('.gc-manual-tools-header')).to_be_visible()
                    else:
                        expect(page.locator('.gc-manual-tools-header')).to_be_hidden()
                    panel_box = panel.bounding_box()
                    assert panel_box['y'] >= tools_box['y'] + tools_box['height']
                    assert panel_box['x'] >= modal_box['x']
                    assert panel_box['x'] + panel_box['width'] <= modal_box['x'] + modal_box['width'] + 1
                    assert panel_box['y'] + panel_box['height'] <= modal_box['y'] + modal_box['height'] + 1
                    assert page.locator('#gc-manual-modal').bounding_box() == before, 'Opening tools must not resize the reader'
                    assert panel.evaluate('el => el.scrollHeight > el.clientHeight'), 'Tool list must scroll independently'
                    if method == 'button':
                        page.locator('.gc-manual-tools-close').click()
                    elif method == 'outside':
                        page.locator('#gc-manual-title').click()
                    elif method == 'Escape':
                        page.keyboard.press('Escape')
                        expect(page.locator('.gc-manual-tools-toggle')).to_be_focused()
                    else:
                        page.locator('.gc-manual-tools-toggle').focus()
                        page.keyboard.press('ArrowDown')
                        expect(page.locator('.gc-manual-tool button').first).to_be_focused()
                        page.keyboard.press('End')
                        assert panel.evaluate('el => el.scrollTop > 0')
                        page.keyboard.press('Escape')
                    expect(panel).to_be_hidden()
                    expect(page.locator('#gc-manual-modal')).to_be_visible()
                for theme in ['light', 'dark']:
                    page.evaluate('(theme) => document.documentElement.dataset.theme = theme', theme)
                    signature = page.evaluate('''() => ['.gc-manual-nav-toggle', '.gc-manual-tools-toggle', '.gc-manual-nav-close', '.gc-manual-tool button'].map(selector => {
                      const style = getComputedStyle(document.querySelector(selector));
                      return ['color', 'backgroundColor', 'borderRadius', 'fontSize', 'lineHeight', 'minHeight'].map(key => style[key]);
                    })''')
                    if theme in theme_signatures:
                        assert signature == theme_signatures[theme], 'Shared control styling must match across devices'
                    theme_signatures[theme] = signature
                page.evaluate("document.documentElement.dataset.theme = 'light'")
                token_style = page.add_style_tag(content='''
                  html { --surface-dialog:250 249 248; --text-primary:30 31 32; --surface-sidebar:240 241 242; }
                  html.dark { --surface-dialog:16 17 18; --text-primary:234 235 236; --surface-sidebar:24 25 26; }
                ''')
                expect(page.locator('#gc-manual-modal')).to_have_css('background-color', 'rgb(250, 249, 248)')
                expect(page.locator('#gc-manual-modal')).to_have_css('color', 'rgb(30, 31, 32)')
                page.evaluate("document.documentElement.classList.add('dark')")
                expect(page.locator('#gc-manual-modal')).to_have_css('background-color', 'rgb(16, 17, 18)')
                expect(page.locator('#gc-manual-modal')).to_have_css('color', 'rgb(234, 235, 236)')
                expect(page.locator('#gc-manual-nav')).to_have_css('background-color', 'rgb(24, 25, 26)')
                page.evaluate("document.documentElement.classList.remove('dark')")
                expect(page.locator('#gc-manual-modal')).to_have_css('background-color', 'rgb(250, 249, 248)')
                token_style.evaluate('el => el.remove()')
                nav_methods = ['button', 'shade', 'Escape'] if compact(page) else ['toggle']
                if not compact(page):
                    expanded_reader = page.locator('.gc-manual-reader').bounding_box()
                    page.locator('.gc-manual-nav-toggle').click()
                    middle = page.evaluate('''async () => {
                      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                      const body = document.querySelector('.gc-manual-body');
                      return {width: parseFloat(getComputedStyle(body).gridTemplateColumns), animations: body.getAnimations().map(a => a.effect.getTiming().duration)};
                    }''')
                    assert 0 < middle['width'] < 272, 'Sidebar must pass through intermediate widths, not jump'
                    assert 240 in middle['animations']
                    settle_sidebar(page)
                    collapsed_reader = page.locator('.gc-manual-reader').bounding_box()
                    assert collapsed_reader['x'] < expanded_reader['x']
                    assert collapsed_reader['width'] > expanded_reader['width']
                for method in nav_methods:
                    open_navigation(page)
                    settle_sidebar(page)
                    nav = page.locator('#gc-manual-nav')
                    expect(nav).to_be_visible()
                    expect(page.locator('.gc-manual-reader')).to_be_visible()
                    expect(page.locator('.gc-manual-reader')).to_have_js_property('inert', compact(page))
                    expect(page.locator('.gc-manual-header')).to_have_js_property('inert', compact(page))
                    if compact(page):
                        expect(page.locator('.gc-manual-nav-shade')).to_be_visible()
                        expect(page.locator('.gc-manual-nav-close')).to_be_focused()
                    else:
                        expect(page.locator('.gc-manual-nav-shade')).to_be_hidden()
                    page.wait_for_function('document.querySelector("#gc-manual-nav").getAnimations().every(a => a.playState !== "running")')
                    nav_box = nav.bounding_box()
                    modal_box = page.locator('#gc-manual-modal').bounding_box()
                    assert abs(nav_box['x'] - modal_box['x']) < 1
                    assert nav_box['width'] <= modal_box['width'] * .85 + 1
                    assert modal_box['width'] - nav_box['width'] >= 40
                    for _ in range(12):
                        page.keyboard.press('Tab')
                        selector = '#gc-manual-nav' if compact(page) else '#gc-manual-modal'
                        assert page.evaluate('(selector) => document.querySelector(selector).contains(document.activeElement)', selector)
                    if method == 'button':
                        page.locator('.gc-manual-nav-close').click()
                    elif method == 'shade':
                        page.locator('.gc-manual-nav-shade').click(position={'x': modal_box['width'] - 10, 'y': 30})
                    elif method == 'toggle':
                        page.locator('.gc-manual-nav-toggle').click()
                    else:
                        page.keyboard.press('Escape')
                    expect(nav).to_be_hidden()
                    settle_sidebar(page)
                    expect(page.locator('#gc-manual-modal')).to_be_visible()
                    expect(page.locator('.gc-manual-reader')).to_have_js_property('inert', False)
                    expect(page.locator('.gc-manual-nav-toggle')).to_be_focused()
                if not compact(page):
                    page.emulate_media(reduced_motion='reduce')
                    open_navigation(page)
                    assert page.locator('.gc-manual-body').evaluate('el => el.getAnimations().length') == 0
                    page.locator('.gc-manual-nav-toggle').click()
                    expect(page.locator('#gc-manual-nav')).to_be_hidden()
                    page.emulate_media(reduced_motion='no-preference')
                open_navigation(page)
                settle_sidebar(page)
                page.wait_for_function('document.querySelector("#gc-manual-nav").getAnimations().every(a => a.playState !== "running")')
                scroll_list = page.locator('.gc-manual-nav-list')
                box = scroll_list.bounding_box()
                x, y = box['x'] + box['width'] / 2, box['y'] + min(250, box['height'] / 2)
                before = scroll_list.evaluate('el => el.scrollTop')
                page.mouse.move(x, y); page.mouse.wheel(0, 420)
                page.wait_for_function('(before) => document.querySelector(".gc-manual-nav-list").scrollTop > before', arg=before)
                scroll_list.focus(); page.keyboard.press('PageDown')
                assert scroll_list.evaluate('el => el.scrollTop') > 0
                if width <= 760 and browser_name == 'chromium':
                    scroll_list.evaluate('el => el.scrollTop = 0')
                    session = context.new_cdp_session(page)
                    session.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x, 'y': y + 100}]})
                    for delta in range(0, 241, 30):
                        session.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y + 100 - delta}]})
                        page.wait_for_timeout(20)
                    session.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
                    page.wait_for_function('document.querySelector(".gc-manual-nav-list").scrollTop > 0')
                    session.detach()
                # Restore the list to its beginning for selection fixtures.
                scroll_list.evaluate('el => el.scrollTop = 0')
                if compact(page):
                    page.locator('.gc-manual-nav-close').click()
                # Select child topics before chapter clicks intentionally toggle
                # its child list; chapter selection/reselection is tested last.
                for passage in ['tool', 'tool', 'link', 'link', 'intro', 'intro']:
                    open_navigation(page)
                    expect(page.locator('#gc-manual-nav')).to_be_visible()
                    page.locator(f'#gc-manual-nav [data-manual-id="{passage}"]').click()
                    reader(page, passage)
                for name, passage in [('Testtool', 'tool'), ('Testtool', 'tool'), ('Testkoppeling', 'link'), ('Testkoppeling', 'link')]:
                    page.locator('.gc-manual-tools-toggle').click()
                    page.locator('.gc-manual-tool').get_by_role('button', name=name, exact=True).click()
                    reader(page, passage)
                open_navigation(page)
                page.locator('#gc-manual-nav [data-manual-id="intro"]').click()
                page.get_by_role('link', name='Lees de koppeling').click()
                reader(page, 'link')
                question = page.locator('#gc-manual-question')
                question.scroll_into_view_if_needed()
                input_box = question.bounding_box()
                ask_box = page.get_by_role('button', name='Vraag dit aan de chatbot', exact=True).bounding_box()
                if width <= 760:
                    assert ask_box['y'] >= input_box['y'] + input_box['height']
                    assert abs(input_box['width'] - ask_box['width']) < 1
                else:
                    assert abs(ask_box['y'] - input_box['y']) < 1
                    assert input_box['width'] >= page.locator('.gc-manual-question').bounding_box()['width'] * .65
                assert abs(ask_box['height'] - input_box['height']) < 1
                question.fill('Een vraag met voldoende typ ruimte')
                assert page.locator('.gc-manual-intro').evaluate('el => getComputedStyle(el).borderLeftWidth') == '0px'
                assert page.locator('.gc-manual-article').evaluate('el => getComputedStyle(el).boxShadow') == 'none'
                assert page.url == ORIGIN + '/c/new'
                if width == 1440:
                    # Narrowing swaps the docked sidebar for a closed overlay.
                    page.locator('#gc-manual-modal').evaluate("el => { el.style.width = '600px'; }")
                    expect(page.locator('#gc-manual-nav')).to_be_hidden()
                    question.scroll_into_view_if_needed()
                    input_box = question.bounding_box()
                    ask_box = page.get_by_role('button', name='Vraag dit aan de chatbot', exact=True).bounding_box()
                    assert ask_box['y'] >= input_box['y'] + input_box['height']
                    page.locator('.gc-manual-nav-toggle').click()
                    page.locator('#gc-manual-modal').evaluate("el => { el.style.width = '1200px'; }")
                    expect(page.locator('.gc-manual-nav-shade')).to_be_hidden()
                    expect(page.locator('.gc-manual-header')).to_have_js_property('inert', False)
                    expect(page.locator('#gc-manual-nav')).to_be_visible()
                    settle_sidebar(page)
                    page.locator('.gc-manual-nav-toggle').click()
                    expect(page.locator('#gc-manual-nav')).to_be_hidden()
                    page.locator('#gc-manual-modal').evaluate("el => { el.style.width = '600px'; }")
                    expect(page.locator('#gc-manual-nav')).to_be_hidden()
                    page.locator('#gc-manual-modal').evaluate("el => { el.style.width = '1200px'; }")
                    expect(page.locator('#gc-manual-nav')).to_be_hidden()
                    open_navigation(page)
                    settle_sidebar(page)
                    question.scroll_into_view_if_needed()
                    input_box = question.bounding_box()
                    ask_box = page.get_by_role('button', name='Vraag dit aan de chatbot', exact=True).bounding_box()
                    assert abs(ask_box['y'] - input_box['y']) < 1, 'Wide-screen question layout is unchanged'
                    page.locator('.gc-manual-tools-toggle').click()
                    page.locator('.gc-manual-tool').get_by_role('button', name='Testtool', exact=True).click()
                    expect(page.locator('[data-manual-passage="tool"]')).to_be_visible()
                    expect(page.locator('.gc-manual-tool-groups')).to_be_hidden()
                    page.locator('.gc-manual-full-toggle').click()
                    expect(page.locator('.gc-manual-full-toggle')).to_have_attribute('aria-pressed', 'true')
                    expect(page.locator('.gc-manual-full-toggle svg')).to_have_count(1)
                    expect(page.locator('.gc-manual-print-toggle svg')).to_have_count(1)
                    expect(page.locator('.gc-manual-full-toggle svg')).to_have_attribute('aria-hidden', 'true')
                    modal_box = page.locator('#gc-manual-modal').bounding_box()
                    article_box = page.locator('.gc-manual-article').bounding_box()
                    assert article_box['width'] <= 760
                    reader_box = page.locator('.gc-manual-reader').bounding_box()
                    assert abs(article_box['x'] + article_box['width'] / 2 - reader_box['x'] - reader_box['width'] / 2) < 1
                    page.locator('.gc-manual-full-toggle').click()
                dismiss = page.get_by_role('button', name='Melding over de chatbot verbergen', exact=True)
                dismiss.scroll_into_view_if_needed()
                box = dismiss.bounding_box()
                assert box['width'] >= 44 and box['height'] >= 44
                dismiss.click()
                expect(page.locator('.gc-manual-intro')).to_be_hidden()
                expect(page.locator('#gc-manual-modal')).to_be_focused()
                page.evaluate("() => window.manual.openManual({id:'intro', revision:'r1'})")
                expect(page.locator('[data-manual-passage="intro"]')).to_be_visible()
                expect(page.locator('.gc-manual-intro')).to_be_hidden()
                page.get_by_role('button', name='Handleiding sluiten', exact=True).click()
                page.locator('#open').click()
                expect(page.locator('.gc-manual-intro')).to_be_visible()
                settle_sidebar(page)
                if compact(page):
                    expect(page.locator('#gc-manual-nav')).to_be_hidden()
                else:
                    expect(page.locator('#gc-manual-nav')).to_be_visible()
                expect(page.locator('.gc-manual-tool-groups')).to_be_hidden()
                page.evaluate("() => window.manual.openManual({id:'long29', revision:'r1'})")
                expect(page.locator('[data-manual-passage="long29"]')).to_be_visible()
                expect(page.locator('.gc-manual-pane')).to_have_attribute('aria-busy', 'false')
                assert page.locator('.gc-manual-pane').evaluate('el => el.scrollHeight > el.clientHeight'), 'Long passages stay in a bounded scrollable reader'
                if width > 760:
                    long_box = page.locator('#gc-manual-modal').bounding_box()
                    assert long_box['height'] == opening_box['height'], 'Short and long topics keep the same balanced window proportions'
                    assert abs(long_box['y'] + long_box['height'] / 2 - height / 2) < 1
                open_navigation(page)
                settle_sidebar(page)
                page.wait_for_function('document.querySelector("#gc-manual-nav").getAnimations().every(a => a.playState !== "running")')
                nav_box = page.locator('.gc-manual-nav-list').bounding_box()
                selected_box = page.locator('#gc-manual-nav [aria-current="page"]').bounding_box()
                if compact(page):
                    close_box = page.locator('.gc-manual-nav-close').bounding_box()
                    assert selected_box['y'] >= close_box['y'] + close_box['height']
                    assert close_box['y'] < nav_box['y'], 'Overlay header stays outside the scroll region'
                else:
                    expect(page.locator('.gc-manual-nav-header')).to_be_hidden()
                    assert selected_box['y'] >= nav_box['y']
                assert selected_box['y'] + selected_box['height'] <= nav_box['y'] + nav_box['height'] + 1
                assert page.locator('.gc-manual-nav-list').evaluate('el => el.scrollTop > 0')
                if compact(page):
                    page.locator('.gc-manual-nav-close').click()
                else:
                    page.locator('.gc-manual-nav-toggle').click()
                    settle_sidebar(page)
                if width > 760:
                    handle = page.locator('.gc-manual-resize-s').bounding_box()
                    x, y = handle['x'] + handle['width'] / 2, handle['y'] + handle['height'] / 2
                    page.mouse.move(x, y); page.mouse.down(); page.mouse.move(x, y - 40, steps=4); page.mouse.up()
                    assert page.locator('#gc-manual-modal').evaluate("el => el.style.height.endsWith('px')")
                    resized = page.locator('#gc-manual-modal').bounding_box()['height']
                    page.evaluate("() => window.manual.openManual({id:'intro', revision:'r1'})")
                    expect(page.locator('[data-manual-passage="intro"]')).to_be_visible()
                    assert page.locator('#gc-manual-modal').bounding_box()['height'] == resized, 'Explicit user resizing must survive passage changes'
                assert not errors, errors
                context.close()
                print(f'PASS {browser_name} width={width}: navigation, reselect, tools, links, question layout and dismissible notice')
        finally:
            browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', choices=['chromium', 'webkit'], default='chromium')
    parser.add_argument('--executable-path', help='Optional explicitly selected installed browser executable')
    args = parser.parse_args()
    run(args.browser, args.executable_path)
