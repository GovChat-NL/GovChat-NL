const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
function placementSource() {
  return read('overlay/src/shared/header-actions.js').replace(/export function/g, 'function') + '\n' + read('overlay/src/launcher.js').replace(/^import .*;\n/gm, '').replace(/export function/g, 'function');
}
function host() {
  return { children: [], attrs: {}, setAttribute(key,value) { this.attrs[key]=value; }, append(button) { button.parentElement=this; this.children.push(button); }, querySelector(selector) { return selector === '[data-govchat-header-actions]' ? this.children.find(child=>child.attrs?.['data-govchat-header-actions']) || null : null; } };
}
test('minimal proxy injects launcher-only module and stylesheet, not full UI', () => {
  const renderer = read('scripts/render-proxy-config.sh');
  const minimal = renderer.split('if [ "${GOVCHAT_MINIMAL_UI:-false}" = true ]; then')[1].split('else')[0];
  assert.match(minimal, /overlay\.js\?minimal=1/);
  assert.match(minimal, /launcher\.css/);
  assert.doesNotMatch(minimal, /custom\.css/);
});
test('placement follows real LibreChat header marker and repairs React replacement', () => {
  const source = placementSource();
  let currentHeader;
  const body = { append(button) { button.parentElement = this; } };
  const document = { body, createElement: () => host(), querySelector(selector) {
    if (selector === '[data-testid="header-open-sidebar-button"]' && currentHeader) return { parentElement: { parentElement: currentHeader } };
    return null;
  }};
  const context = vm.createContext({ document, window: { location: { pathname: '/c/new' } } });vm.runInContext(source, context);
  const button = { classList: { toggle(name, fallback) { button.fallback = fallback; } } };
  context.placeButton(button);assert.equal(button.parentElement, body);assert.equal(button.fallback, true);
  currentHeader = host();context.placeButton(button);assert.equal(button.parentElement.parentElement, currentHeader);
  const replacement = host();currentHeader = replacement;context.placeButton(button);assert.equal(button.parentElement.parentElement, replacement);
  assert.equal(button.fallback, false);
});
test('launcher uses native modal, labeled button, config order and explicit Versimpelaar route', () => {
  const source = read('overlay/src/overlay.js');
  assert.match(source, /setAttribute\("aria-label", "Apps openen"\)/);
  assert.doesNotMatch(source, /launcherBtn\.title\s*=/);
  assert.match(read('overlay/src/launcher.js'), /attachTooltip\(button, 'Apps openen'\)/);
  assert.match(read('overlay/src/shared/manual-entrypoints.js'), /attachTooltip\(button, 'Handleiding openen'\)/);
  assert.doesNotMatch(read('overlay/src/shared/manual-entrypoints.js'), /button\.title\s*=/);
  assert.match(source, /createElement\("dialog"\)/);
  assert.match(source, /backdrop\.showModal\(\)/);
  assert.match(source, /el\.close\(\)/);
  assert.match(source, /textarea\[data-testid="text-input"\]/);
  assert.match(source, /window\.location\.href = "\/versimpelaar\/"/);
  assert.match(source, /appsData\.apps\s*\.filter/);
  assert.doesNotMatch(source, /appsData\.apps\.sort/);
});
test('calm default keeps functional elements, sidebar history like Transcriptie and closed options; feedback is open and copy only', () => {
  const html = read('overlay/src/apps/versimpelaar/index.html');
  assert.match(html, /<h1 id="title">Versimpelaar<\/h1>/);
  assert.match(html, /<aside id="sidebar" class="sidebar"[^>]*>[\s\S]*id="new"[\s\S]*id="history-search"[\s\S]*<section id="history-section"[\s\S]*<\/aside>/);
  assert.match(html, /<button id="menu"[^>]*aria-controls="sidebar"/);
  assert.match(html, /data-govchat-launcher-mount="versimpelaar"/);
  assert.match(html, /overlay\.js\?minimal=1&amp;mount=versimpelaar/);
  assert.doesNotMatch(html, /id="download"|id="history-dialog"|<details><summary>Wijzigingen/);
  assert.match(html, /<details class="terms"><summary>Woorden die niet veranderen/);
  assert.doesNotMatch(html, /class="(?:tip-card|intro-note)"|<details[^>]* open|<dialog[^>]* open/);
  for (const id of ['history','uploads','jobs','copy','cancel','resume','retry','file','levels','terms']) assert.equal((html.match(new RegExp('id="'+id+'"', 'g')) || []).length, 1, id);
});
test('explicit dedicated mount is used only on the dedicated route, never login', () => {
  const source = placementSource();
  const body = { append(button) { button.parentElement = this; } }, mount = { append: body.append };
  const document = { body, querySelector: selector => selector.startsWith('[data-govchat-launcher-mount') ? mount : null };
  const window = { location: { pathname: '/versimpelaar/' } };
  const context = vm.createContext({ document, window });vm.runInContext(source, context);
  const button = { classList: { toggle(name, fallback) { button.fallback = fallback; } } };
  context.placeButton(button);assert.equal(button.parentElement,mount);assert.equal(button.fallback,false);
  window.location.pathname='/login';context.placeButton(button);assert.equal(button.parentElement,body);
});
test('app menu marks the current page, explains apps in one line and has a keyboard shortcut that respects other windows', () => {
  const source = read('overlay/src/overlay.js');
  assert.match(source, /aria-current="page"/);
  assert.match(source, /id="gc-app-hint" aria-hidden="true"/);
  assert.match(source, /document\.addEventListener\("keydown", onLauncherShortcut\)/);
  // Cmd+K on a Mac, Ctrl+K elsewhere: Ctrl+K on a Mac deletes to the end of the line in a text field.
  assert.match(source, /IS_MAC \? !event\.metaKey \|\| event\.ctrlKey : !event\.ctrlKey \|\| event\.metaKey/);
  assert.match(source, /if \(!open && document\.querySelector\("dialog\[open\]"\)\) return;/);
  const css = read('overlay/src/launcher.css');
  assert.match(css, /#gc-app-backdrop\.gc-app-anchored\[open\]/);
  assert.match(css, /#gc-app-backdrop::backdrop \{ background:transparent; \}/);
  assert.match(css, /#gc-app-backdrop \.gc-app-card\[aria-current="page"\]/);
});
