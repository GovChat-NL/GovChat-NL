"""Offline production-overlay header fixture; synthetic APIs, no accounts or sends."""
import argparse
import json
import runpy
from pathlib import Path
from urllib.parse import urlparse

from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parents[2]
MANUAL = runpy.run_path(str(ROOT / 'tests/manual/browser-mobile.py'))
ORIGIN = MANUAL['ORIGIN']
NATIVE_CLASS = 'border-border-light bg-presentation text-text-primary hover:bg-surface-active-alt aria-expanded:bg-surface-active-alt rounded-theme-control relative inline-flex size-9 shrink-0 items-center justify-center border transition-all ease-in-out disabled:pointer-events-none disabled:opacity-50'
HTML = f'''<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/govchat-overlay/src/launcher.css"></head><body>
<main><header data-testid="chat-header" id="chat-header" class="text-text-primary bg-surface-canvas" style="display:flex;align-items:center;gap:8px;padding:8px;height:52px;font-weight:600">
<div style="flex:1;min-width:0">Chat</div><button id="export-menu-button" aria-label="Delen" class="{NATIVE_CLASS}"><svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/></svg></button>
</header><textarea data-testid="text-input" aria-label="Bericht"></textarea></main>
<footer data-govchat-manual-footer="native"><a href="/privacy">Privacy</a><span data-govchat-manual-slot="desktop"></span><div data-govchat-manual-slot="mobile"></div></footer>
<script type="module" src="/govchat-overlay/src/overlay.js?minimal=1"></script></body></html>'''


def route_request(route):
    url = urlparse(route.request.url)
    if f'{url.scheme}://{url.netloc}' != ORIGIN:
        route.abort()
    elif url.path == '/c/new':
        route.fulfill(content_type='text/html; charset=utf-8', body=HTML)
    elif url.path.startswith('/govchat-overlay/src/'):
        file = ROOT / 'overlay/src' / url.path.removeprefix('/govchat-overlay/src/')
        if file.is_file() and file.suffix in ['.js', '.css'] and file.resolve().is_relative_to((ROOT / 'overlay/src').resolve()):
            route.fulfill(content_type=('text/css' if file.suffix == '.css' else 'text/javascript') + '; charset=utf-8', body=file.read_text())
        else:
            route.abort()
    elif url.path == '/govchat-overlay/apps.json':
        route.fulfill(content_type='application/json', body=json.dumps({'enabled': True, 'title': 'Apps', 'apps': [{'id': 'chat', 'name': 'Chat', 'url': '/c/new', 'target': 'navigate'}]}))
    else:
        MANUAL['fulfill'](route)


def signature(page, selector):
    return page.locator(selector).evaluate('''el => {
      const s=getComputedStyle(el);
      return ['width','height','padding','borderRadius','borderWidth','borderStyle','borderColor','backgroundColor','color','boxShadow','fontSize','fontWeight'].map(key=>s[key]);
    }''')


def run(native_css, executable_path, shots=None):
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, executable_path=executable_path)
        try:
            for width in [390, 1440]:
                context = browser.new_context(viewport={'width': width, 'height': 900})
                context.route('**/*', route_request)
                page = context.new_page()
                errors = []
                page.on('pageerror', lambda error: errors.append(str(error)))
                page.goto(ORIGIN + '/c/new')
                page.add_style_tag(content=Path(native_css).read_text())
                page.add_style_tag(content=(ROOT / 'overlay/src/custom.css').read_text())
                book = page.locator('#gc-header-manual-btn')
                apps = page.locator('#gc-launcher-btn')
                expect(book).to_be_visible(); expect(apps).to_be_visible()
                for theme in ['light', 'dark']:
                    page.evaluate('(theme)=>document.documentElement.classList.toggle("dark",theme==="dark")', theme)
                    page.mouse.move(0, 300)
                    page.wait_for_function('''() => ['#export-menu-button','#gc-header-manual-btn','#gc-launcher-btn'].every(selector =>
                      document.querySelector(selector).getAnimations().every(animation => animation.playState !== 'running'))''')
                    expected = signature(page, '#export-menu-button')
                    assert signature(page, '#gc-header-manual-btn') == expected, (expected, signature(page, '#gc-header-manual-btn'))
                    assert signature(page, '#gc-launcher-btn') == expected, (expected, signature(page, '#gc-launcher-btn'))
                    assert book.evaluate('el=>el.parentElement===document.querySelector("#gc-launcher-btn").parentElement')
                    book_box, apps_box = book.bounding_box(), apps.bounding_box()
                    assert book_box['x'] + book_box['width'] <= apps_box['x']
                    assert apps_box['x'] + apps_box['width'] <= width
                    assert abs(book_box['y'] - apps_box['y']) < 1
                    for selector in ['#export-menu-button', '#gc-header-manual-btn', '#gc-launcher-btn']:
                        page.locator(selector).hover()
                        hover_color = 'rgb(47, 47, 47)' if theme == 'dark' else 'rgb(227, 227, 227)'
                        expect(page.locator(selector)).to_have_css('background-color', hover_color)
                    # Styled tooltip like the native share button: no browser title box, below the button.
                    for selector, label in [('#gc-header-manual-btn', 'Handleiding openen'), ('#gc-launcher-btn', 'Apps openen')]:
                        target = page.locator(selector)
                        assert target.get_attribute('title') is None
                        page.mouse.move(0, 300)
                        expect(page.locator('.gc-tooltip')).to_have_count(0)
                        target.hover()
                        tip = page.locator('.gc-tooltip[data-visible="true"]')
                        expect(tip).to_have_text(label)
                        expect(tip).to_have_css('opacity', '1')
                        expect(tip).to_have_css('background-color', 'rgb(13, 13, 13)' if theme == 'dark' else 'rgb(255, 255, 255)')
                        expect(tip).to_have_css('color', 'rgb(236, 236, 236)' if theme == 'dark' else 'rgb(33, 33, 33)')
                        expect(tip).to_have_css('font-size', '16px')
                        tip_box, target_box = tip.bounding_box(), target.bounding_box()
                        assert abs(tip_box['y'] - (target_box['y'] + target_box['height'] + 12)) <= 1, (tip_box, target_box)
                        assert tip_box['x'] >= 8 and tip_box['x'] + tip_box['width'] <= width - 8, tip_box
                        arrow_box = page.locator('.gc-tooltip-arrow').bounding_box()
                        assert abs(arrow_box['x'] + arrow_box['width'] / 2 - (target_box['x'] + target_box['width'] / 2)) <= 6, (arrow_box, target_box)
                        if shots and width == 1440:
                            page.screenshot(path=str(Path(shots) / f'tooltip-{selector[4:-4]}-{theme}.png'), clip={'x': width - 420, 'y': 0, 'width': 420, 'height': 150})
                        page.mouse.move(0, 300)
                        expect(page.locator('.gc-tooltip')).to_have_count(0)
                    page.mouse.move(0, 300)
                    page.keyboard.press('Tab')
                    focus_styles = []
                    for selector in ['#export-menu-button', '#gc-header-manual-btn', '#gc-launcher-btn']:
                        page.locator(selector).focus()
                        page.wait_for_function('(selector) => document.querySelector(selector).getAnimations().every(a => a.playState !== "running")', arg=selector)
                        focus_styles.append(page.locator(selector).evaluate('el=>{const s=getComputedStyle(el);return [s.outlineWidth,s.outlineStyle,s.outlineColor,s.outlineOffset]}'))
                    assert focus_styles[0] == focus_styles[1] == focus_styles[2], focus_styles
                assert page.locator('[data-govchat-manual-slot] button').count() == 0
                assert page.get_by_role('link', name='Privacy').is_visible()
                expect(page.locator('.gc-tooltip')).to_have_text('Apps openen')  # keyboard focus shows it too
                page.keyboard.press('Escape'); expect(page.locator('.gc-tooltip')).to_have_count(0)
                book.hover(); expect(page.locator('.gc-tooltip')).to_have_count(1)
                book.click(); expect(page.locator('.gc-tooltip')).to_have_count(0); expect(page.locator('#gc-manual-modal')).to_be_visible()
                page.get_by_role('button', name='Handleiding sluiten', exact=True).click(); expect(book).to_be_focused()
                apps.click(); expect(page.locator('#gc-app-backdrop')).to_be_visible()
                page.keyboard.press('Escape'); expect(apps).to_be_focused()
                page.evaluate('''() => {
                  const old=document.getElementById('chat-header'), next=old.cloneNode(true);
                  for(const node of next.querySelectorAll('#gc-header-manual-btn,#gc-launcher-btn')) node.remove();
                  old.replaceWith(next);
                }''')
                expect(book).to_be_visible(); expect(apps).to_be_visible()
                expect(book).to_have_count(1); expect(apps).to_have_count(1)
                page.evaluate("history.pushState({},'', '/login')")
                expect(book).to_have_count(0); expect(apps).to_have_count(0)
                assert not errors, errors
                context.close()
                print(f'PASS header actions width={width}: native style, light/dark, placement, click/focus, remount and logout')
        finally:
            browser.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--native-css', required=True, help='Explicit local public native-client CSS file')
    parser.add_argument('--executable-path', help='Explicit installed Chromium executable')
    parser.add_argument('--screenshots', help='Optional directory for tooltip screenshots')
    args = parser.parse_args()
    run(args.native_css, args.executable_path, args.screenshots)
