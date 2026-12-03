#!/usr/bin/env node
'use strict';

// Run from the worktree: node tests/settings/browser-smoke.cjs
// Install if needed: set PLAYWRIGHT_BROWSERS_PATH=%CD%\.settings-browser-output\browsers
//                   node .settings-tools/node_modules/playwright/cli.js install chromium
// No live backend, credentials, containers, external browser requests or screenshots.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const root = path.resolve(__dirname, '../..');
const output = path.join(root, '.settings-browser-output');
fs.mkdirSync(output, { recursive: true });
fs.writeFileSync(path.join(output, '.gitignore'), '*\n');
process.env.NODE_PATH = path.join(root, '.settings-tools/node_modules');
require('node:module').Module._initPaths();
process.env.PLAYWRIGHT_BROWSERS_PATH = path.join(output, 'browsers');
const { chromium, expect } = createRequire(path.join(root, '.settings-tools/package.json'))('@playwright/test');
const patch = require('../../scripts/apply-settings-visibility');
const { catalog, envName } = require('../../scripts/settings-visibility');
const source = path.join(root, '.settings-upstream-dist');
const dist = path.join(output, 'dist');
const translations = Object.fromEntries(['en', 'nl'].map(lang => [lang, JSON.parse(fs.readFileSync(
  path.join(root, '../LibreChat-settings-upstream/client/src/locales', lang, 'translation.json'), 'utf8'))]));
const report = { fixtureOnly: true, started: new Date().toISOString(), cases: [], blockers: [], catalog: { entries: catalog.entries.length, leaves: catalog.leaves.length } };
const filtered = process.argv.find(a => a.startsWith('--case='))?.slice(7);
const resultFile = path.join(output, filtered ? `results-${filtered.replace(/[^a-zA-Z0-9_-]/g, '_')}.json` : 'results.json');
const cases = [];
let previousPolicy, previousPatch;
for (const lang of ['en', 'nl']) for (const role of ['USER', 'ADMIN']) for (const minimal of [false, true]) {
  cases.push({ name: `defaults-${lang}-${role}-${minimal ? 'minimal' : 'normal'}`, lang, role, minimal, env: {}, kind: 'defaults' });
}
cases.push({ name: 'theme-row-hidden', lang: 'en', role: 'USER', env: { [envName('ITEM', 'theme')]: 'false' }, kind: 'theme' });
for (const leaf of ['rememberDefaultFork', 'splitAtTarget', 'forkSetting']) cases.push({
  name: `fork-${leaf}-hidden`, lang: 'en', role: 'USER', env: { [envName('ITEM', `forkSettings.${leaf}`)]: 'false' }, kind: 'fork', leaf,
});
cases.push({ name: 'general-tab-fallback', lang: 'nl', role: 'ADMIN', minimal: true, env: { [envName('TAB', 'general')]: 'false' }, kind: 'fallback' });
cases.push({ name: 'saved-preferences-neutralized', lang: 'en', role: 'USER', env: {
  [envName('ITEM', 'atCommand')]: 'true', [envName('ITEM', 'modularChat')]: 'true',
}, kind: 'preferences' });

function fixture(c) {
  const permissions = Object.fromEntries(['PROMPTS', 'MULTI_CONVO', 'REMOTE_AGENTS', 'AGENTS', 'MEMORIES', 'PERSONALIZATION', 'BOOKMARKS', 'WEB_SEARCH', 'RUN_CODE', 'FILE_SEARCH', 'MARKETPLACE', 'MCP_SERVERS'].map(p => [p, { USE: true, CREATE: true, UPDATE: true, READ: true, SHARE: true, SHARE_PUBLIC: true, OPT_OUT: true }]));
  const user = { _id: '000000000000000000000001', id: '000000000000000000000001', name: `Smoke ${c.role}`, username: 'smoke-fixture', email: 'smoke@example.invalid', role: c.role, provider: 'local', emailVerified: true, twoFactorEnabled: true, personalization: { memories: true }, preferences: { memories: true }, createdAt: '2026-01-01T00:00:00.000Z' };
  const config = { appTitle: 'Settings Fixture', version: 'v0.8.8', registrationEnabled: false, emailLoginEnabled: true,
    allowAccountDeletion: true, langfuseConnectionAccess: true, adminPanelURL: '/fixture-admin', sharedLinksEnabled: true,
    balance: { enabled: true }, memory: { disabled: false, personalize: true },
    interface: { minimal: !!c.minimal, minimalUI: !!c.minimal, endpointsMenu: !c.minimal, modelSelect: !c.minimal, parameters: !c.minimal, sidePanel: !c.minimal, presets: !c.minimal, prompts: true, multiConvo: true, bookmarks: true, agents: true, memories: true, buildInfo: true },
    endpoints: { agents: { capabilities: ['execute_code', 'file_search', 'web_search'] } } };
  const endpoints = { openAI: { userProvide: true, order: 0, models: ['fixture-model'] }, agents: { order: 1, capabilities: ['execute_code', 'file_search', 'web_search'] } };
  return { user, config, endpoints, permissions };
}
function apiResponse(p, c, f) {
  if (p === '/api/config') return f.config;
  if (p === '/api/auth/refresh') return { token: 'fixture-not-a-production-token', user: f.user };
  if (p === '/api/user') return f.user;
  if (p === '/api/user/preferences') return f.user.preferences;
  if (p.startsWith('/api/roles/')) return { name: p.split('/').pop(), permissions: f.permissions };
  if (p === '/api/endpoints') return f.endpoints;
  if (p === '/api/models') return { openAI: ['fixture-model'], agents: [] };
  if (p === '/api/endpoints/token-config') return {};
  if (p === '/api/convos') return { conversations: [], pageNumber: 1, pageSize: 25, pages: 0, nextCursor: null };
  if (p === '/api/projects') return { projects: [], nextCursor: null };
  if (p === '/api/agents') return { data: [], has_more: false, first_id: null, last_id: null };
  if (p === '/api/balance') return { tokenCredits: 100, autoRefillEnabled: false };
  if (p === '/api/banner') return { banner: null };
  if (p === '/api/user/terms') return { hasAccepted: true };
  if (p === '/api/search/enable') return { enabled: false };
  if (p.startsWith('/api/mcp')) return {};
  if (p === '/api/memories') return { memories: [], total: 0 };
  if (p === '/api/share') return { links: [], hasNextPage: false };
  if (p === '/api/files/config') return {};
  return [];
}
function staticServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/')) { res.writeHead(503); res.end('Browser API must be mocked'); return; }
    const relative = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    let file = path.resolve(dist, relative || 'index.html');
    if (!file.startsWith(dist + path.sep) && file !== path.join(dist, 'index.html')) { res.writeHead(403); res.end(); return; }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      if (path.extname(relative)) { res.writeHead(404); res.end(); return; }
      file = path.join(dist, 'index.html');
    }
    const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2' };
    res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  });
}
async function runCase(browser, origin, c) {
  const result = { name: c.name, lang: c.lang, role: c.role, minimal: !!c.minimal, assertions: [], failures: [], pageErrors: [], consoleErrors: [], api: [], blockedExternal: [] };
  report.cases.push(result);
  const backup = path.join(output, 'backup');
  const policyKey = JSON.stringify(c.env);
  if (previousPolicy !== policyKey) {
  fs.rmSync(dist, { recursive: true, force: true });
  fs.rmSync(backup, { recursive: true, force: true });
  fs.cpSync(source, dist, { recursive: true });
  // The provided dist may already have the parent's default patch applied.
  // Seed ONLY our private backup from the parent's immutable original chunks.
  const upstreamBackup = path.join(root, '.settings-backup');
  if (fs.existsSync(upstreamBackup)) {
    fs.mkdirSync(backup, { recursive: true });
    for (const name of fs.readdirSync(upstreamBackup).filter(n => n.endsWith('.js'))) {
      fs.copyFileSync(path.join(upstreamBackup, name), path.join(backup, name));
    }
  }
  previousPatch = patch.apply({ assetsDir: path.join(dist, 'assets'), backupDir: backup, env: c.env });
  previousPolicy = policyKey;
  }
  result.patch = previousPatch;
  const context = await browser.newContext({ locale: c.lang === 'nl' ? 'nl-NL' : 'en-US', viewport: { width: 1280, height: 960 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(7000);
  page.on('pageerror', e => result.pageErrors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') result.consoleErrors.push(msg.text()); });
  const f = fixture(c);
  await context.route('**/*', route => {
    const u = new URL(route.request().url());
    if (u.origin !== origin) { result.blockedExternal.push(u.origin + u.pathname); return route.abort(); }
    if (u.pathname.startsWith('/api/')) {
      result.api.push(`${route.request().method()} ${u.pathname}`);
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(apiResponse(u.pathname, c, f)) });
    }
    return route.continue();
  });
  await context.addInitScript(({ lang }) => {
    localStorage.setItem('lang', JSON.stringify(lang)); localStorage.setItem('i18nextLng', lang);
    for (const [k, v] of Object.entries({ atCommand: true, modularChat: true, rememberDefaultFork: true, splitAtTarget: true, engineTTS: 'browser', engineSTT: 'browser' })) localStorage.setItem(k, JSON.stringify(v));
  }, { lang: c.lang });
  const t = key => translations[c.lang][key] || translations.en[key] || key;
  async function check(name, fn) {
    try { await fn(); result.assertions.push(name); }
    catch (e) { result.failures.push({ name, error: e.message }); }
  }
  try {
    await page.goto(origin + '/c/new', { waitUntil: 'domcontentloaded' });
    await page.getByTestId('nav-user').click();
    await page.getByTestId('nav-settings').click();
    const dialog = page.getByRole('dialog');
    // Headless UI's outer positioned container has zero height; its panel is visible.
    await expect(dialog.getByRole('heading', { name: t('com_nav_settings'), exact: true })).toBeVisible();
    result.assertions.push('native full app settings dialog opened');
    await check('actual locale loaded', () => expect(dialog.getByRole('heading', { name: t('com_nav_settings'), exact: true })).toBeVisible());
    const search = dialog.getByRole('textbox', { name: t('com_ui_settings_search_placeholder') });
    async function tab(id) {
      const metaKeys = { general: 'com_nav_setting_general', chat: 'com_nav_setting_chat', speech: 'com_nav_setting_speech', data: 'com_ui_settings_tab_data', account: 'com_nav_setting_account', langfuse: 'com_ui_settings_tab_langfuse', about: 'com_nav_setting_about' };
      // Values are stable native Radix identifiers; labels are not patched.
      const byId = dialog.locator(`[role="tab"][id$="trigger-${id}"]`);
      if (await byId.count()) await byId.click(); else await dialog.getByRole('tab', { name: t(metaKeys[id]), exact: true }).click();
    }
    const absentSelectors = '#atCommand, #modularChat, [aria-labelledby="reference-saved-memories-label"], [data-testid="atCommand"], [data-testid="modularChat"]';
    if (c.kind === 'defaults') {
      await check('account and langfuse tabs hidden despite permissive fixture', async () => {
        assert.equal(await dialog.locator('[role="tab"][id$="trigger-account"], [role="tab"][id$="trigger-langfuse"]').count(), 0);
      });
      result.tabs = await dialog.getByRole('tab').allTextContents();
      result.tabNodes = await dialog.getByRole('tab').evaluateAll(nodes => nodes.map(n => ({ id: n.id, selected: n.getAttribute('aria-selected'), text: n.textContent })));
      for (const id of ['general', 'chat', 'speech', 'data', 'about']) {
        await tab(id);
        await check(`${id} hidden controls absent`, async () => assert.equal(await dialog.locator(absentSelectors).count(), 0));
        const labels = await dialog.locator('[role="tabpanel"]').innerText();
        result[`tab-${id}`] = labels;
        await check(`${id} native content remains`, async () => assert.ok(labels.trim().length > 0));
        for (const key of ['com_ui_settings_label_revoke_keys', 'com_ui_settings_label_delete_cache', 'com_ui_settings_label_clear_chats', 'com_ui_settings_label_delete_account']) await check(`${id} hides ${key}`, async () => assert.ok(!labels.includes(t(key)), `hidden ${key}`));
        const focused = [];
        for (let i = 0; i < 70; i++) {
          await page.keyboard.press('Tab');
          focused.push(await page.evaluate(selector => ({ hiddenItem: !!document.activeElement?.matches(selector), trapped: !!document.activeElement?.closest('[role="dialog"]'), id: document.activeElement?.id, label: document.activeElement?.getAttribute('aria-labelledby') }), absentSelectors));
        }
        result[`focus-${id}`] = focused;
        await check(`${id} keyboard hidden items not focusable`, async () => assert.ok(focused.every(f => !f.hiddenItem), JSON.stringify(focused.filter(f => f.hiddenItem))));
        await check(`${id} keyboard focus trapped`, async () => assert.ok(focused.every(f => f.trapped)));
      }
      result.remainingEntries = [];
      for (const entry of catalog.entries.filter(e => e.visible !== false && !['defaultStatefulWorkspace', 'codeEnvironments'].includes(e.id))) {
        await check(`remaining ${entry.id} searchable and rendered`, async () => {
          await search.fill(t(entry.labelKey));
          const results = dialog.locator(`[aria-label="${t('com_ui_settings_results_aria')}"]`);
          await expect(results.locator(':scope > div > div').first()).toBeVisible({ timeout: 1000 });
          result.remainingEntries.push(entry.id);
        });
      }
      for (const id of catalog.entries.filter(e => e.visible === false).map(e => e.id)) await check(`search cannot resurrect ${id}`, async () => {
        const entry = catalog.entries.find(e => e.id === id);
        if (!entry) throw new Error(`Unknown catalog entry ${id}`);
        await search.fill(t(entry.labelKey));
        await expect(dialog.getByText(t('com_ui_settings_no_results'), { exact: true })).toBeVisible({ timeout: 700 });
      });
      await search.fill('');
      await check('pre-saved atCommand/modularChat remain true (not rewritten)', async () => {
        assert.deepEqual(await page.evaluate(() => ['atCommand', 'modularChat'].map(k => localStorage.getItem(k))), ['true', 'true']);
      });
      await check('pre-saved atCommand cannot open native @ selector', async () => {
        await dialog.getByRole('button', { name: t('com_ui_close_settings') }).click();
        const input = page.locator('#prompt-textarea');
        await input.fill('@');
        await page.waitForTimeout(350);
        result.atSelectorCount = await page.locator('[data-testid="at-command"], [data-testid="at-command-selector"], [role="listbox"]').count();
        assert.equal(result.atSelectorCount, 0);
        await input.fill('');
      });
    } else if (c.kind === 'theme') {
      await check('theme row hidden, language remains', async () => {
        assert.equal(await dialog.getByTestId('theme-selector').count(), 0);
        await expect(dialog.getByText(t('com_nav_language'), { exact: true })).toBeVisible();
      });
    } else if (c.kind === 'fork') {
      await tab('chat');
      const selectors = { rememberDefaultFork: '#rememberDefaultFork', splitAtTarget: '#splitAtTarget', forkSetting: '[data-testid="fork-setting-dropdown"]' };
      await check(`${c.leaf} hidden independently`, async () => {
        assert.equal(await dialog.locator(selectors[c.leaf]).count(), 0);
        for (const leaf of Object.keys(selectors).filter(k => k !== c.leaf)) await expect(dialog.locator(selectors[leaf])).toBeVisible();
      });
    } else if (c.kind === 'fallback') {
      await check('hidden General falls back to Chat with usable content', async () => {
        assert.equal(await dialog.locator('[role="tab"][id$="trigger-general"]').count(), 0);
        const selected = dialog.locator('[role="tab"][aria-selected="true"]');
        assert.ok((await selected.getAttribute('id')).endsWith('trigger-chat'));
        await expect(dialog.locator('#enterToSend')).toBeVisible();
      });
    } else if (c.kind === 'preferences') {
      await tab('chat');
      for (const id of ['atCommand', 'modularChat']) await check(`${id} native read/set neutralized despite saved true`, async () => {
        const control = dialog.locator(`#${id}`);
        await expect(control).toHaveAttribute('aria-checked', 'false');
        await control.click();
        await expect(control).toHaveAttribute('aria-checked', 'false');
        assert.equal(await page.evaluate(k => localStorage.getItem(k), id), 'true');
      });
    }
    await check('no native uncaught runtime errors', async () => assert.deepEqual(result.pageErrors, []));
  } catch (e) {
    result.failures.push({ name: 'native app setup', error: e.message });
    result.body = await page.locator('body').innerText().catch(() => 'unavailable');
    result.errorDetails = await page.locator('pre').allTextContents().catch(() => []);
  } finally {
    result.status = result.failures.length ? 'failed' : 'passed';
    console.log(`${result.status.toUpperCase()} ${c.name}: ${result.assertions.length} assertions, ${result.failures.length} failures`);
    for (const failure of result.failures) console.log(`  ${failure.name}: ${failure.error.slice(0, 700)}`);
    await context.close();
    fs.writeFileSync(resultFile, JSON.stringify(report, null, 2));
  }
}
async function main() {
  let browser, server;
  try {
    assert.ok(fs.existsSync(path.join(source, 'index.html')), 'real upstream dist missing');
    browser = await chromium.launch({ headless: true });
    report.browser = browser.version();
    server = staticServer();
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    report.origin = origin;
    const selected = cases.filter(c => !filtered || c.name.includes(filtered));
    assert.ok(selected.length, 'case filter matched no cases');
    for (const c of selected) await runCase(browser, origin, c);
  } catch (e) { report.blockers.push(e.stack); console.error(e.stack); }
  finally {
    if (browser) await browser.close();
    if (server) await new Promise(resolve => server.close(resolve));
    report.finished = new Date().toISOString();
    report.summary = { passed: report.cases.filter(c => c.status === 'passed').length, failed: report.cases.filter(c => c.status !== 'passed').length, blockers: report.blockers.length };
    fs.writeFileSync(resultFile, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report.summary));
    process.exitCode = report.summary.failed || report.summary.blockers ? 1 : 0;
  }
}
main();
