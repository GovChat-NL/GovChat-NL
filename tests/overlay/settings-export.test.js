'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportSettings, summary, compare, clean, main, SECTIONS } = require('../../services/admin-overlay/admin/lib/settings-export');

function dataDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'settings-export-'));
  for (const [name, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));
  }
  return dir;
}

function capture(fn) {
  let text = '';
  const code = fn({ write: (chunk) => { text += chunk; } });
  return { code, text };
}

test('secrets, personal data and volatile fields are removed; model limits stay', () => {
  const cleaned = clean({
    webhook_token: 'synthetic-token', apiKey: 'synthetic-key', nested: { password: 'x', updatedBy: 'someone' },
    contact: 'iemand@voorbeeld.invalid', max_tokens: 800, maxTokens: 900, revision: 7, updatedAt: '2026-12-16', prompt: 'Wees behulpzaam.',
  });
  assert.deepEqual(cleaned, {
    apiKey: '<verwijderd>', contact: '<verwijderd>', max_tokens: 800, maxTokens: 900,
    nested: { password: '<verwijderd>', updatedBy: '<verwijderd>' }, prompt: 'Wees behulpzaam.', webhook_token: '<verwijderd>',
  });
});

test('same settings give the same hash regardless of key order, timestamps or secret values', () => {
  const a = dataDir({ 'orchestrator-config.json': { b: 1, a: { x: 2 }, savedAt: 'gisteren', webhook_token: 'dev-synthetic' }, 'private/orchestrator-prompt.json': { prompt: 'P', revision: 1 } });
  const b = dataDir({ 'orchestrator-config.json': { a: { x: 2 }, b: 1, savedAt: 'vandaag', webhook_token: 'prod-synthetic' }, 'private/orchestrator-prompt.json': { prompt: 'P', revision: 9 } });
  const ea = exportSettings(a);
  const eb = exportSettings(b);
  assert.equal(ea.sections.orkestrator.hash, eb.sections.orkestrator.hash);
  assert.equal(ea.sections['orkestrator-prompt'].hash, eb.sections['orkestrator-prompt'].hash);
  assert.ok(compare(ea, eb).every((row) => row.uitkomst === 'gelijk'));
  fs.writeFileSync(path.join(b, 'private/orchestrator-prompt.json'), JSON.stringify({ prompt: 'Anders' }));
  const rows = compare(ea, exportSettings(b));
  assert.equal(rows.find((row) => row.onderdeel === 'orkestrator-prompt').uitkomst, 'verschilt');
  assert.equal(rows.find((row) => row.onderdeel === 'apps').uitkomst, 'gelijk');
});

test('export never contains secret values or personal data, and app access is hash only', () => {
  const dir = dataDir({
    'apps.json': { apps: [{ id: 'versimpelaar', webhook_token: 'synthetic-secret-1' }] },
    'private/app-access.json': { rules: [{ app: 'vertaler', users: ['iemand@voorbeeld.invalid'] }] },
    'transcriptie/admin-settings.json': { apiKey: 'synthetic-secret-2', templates: ['Notulen'] },
  });
  const exported = exportSettings(dir);
  const text = JSON.stringify(exported);
  assert.doesNotMatch(text, /synthetic-secret|iemand@/);
  assert.equal(exported.sections['toegang-apps'].alleenHash, true);
  assert.equal(exported.sections['toegang-apps'].files, undefined);
  assert.equal(exported.sections['toegang-apps'].status, 'opgeslagen');
  assert.deepEqual(exported.sections.transcriptie.files['transcriptie/admin-settings.json'].content.templates, ['Notulen']);
  assert.equal(exported.sections.office.status, 'standaard');
  assert.equal(Object.keys(exported.sections).length, SECTIONS.length);
});

test('unreadable, symlinked and oversized files are reported, not read', () => {
  const dir = dataDir({ 'apps.json': '{ kapot', 'outside.json': { geheim: true } });
  fs.symlinkSync(path.join(dir, 'outside.json'), path.join(dir, 'crawler-config.json'));
  const exported = exportSettings(dir);
  assert.equal(exported.sections.apps.status, 'onleesbaar');
  assert.equal(exported.sections.crawler.status, 'onleesbaar');
  assert.equal(exported.sections.crawler.files['crawler-config.json'].content, undefined);
});

test('the module only reads: the data directory is unchanged', () => {
  const dir = dataDir({ 'apps.json': { apps: [] } });
  const before = fs.readdirSync(dir, { recursive: true }).sort();
  exportSettings(dir);
  capture((out) => main(['samenvatting'], { dataDir: dir, out }));
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).sort(), before);
});

test('CLI: samenvatting, export and vergelijk with exit codes', () => {
  const dir = dataDir({ 'apps.json': { apps: [] } });
  const sum = capture((out) => main(['samenvatting'], { dataDir: dir, out }));
  assert.equal(sum.code, 0);
  assert.deepEqual(Object.keys(JSON.parse(sum.text)), SECTIONS.map((s) => s.id));
  const exp = capture((out) => main(['export'], { dataDir: dir, out }));
  const file = path.join(dir, '..', `${path.basename(dir)}-export.json`);
  fs.writeFileSync(file, exp.text);
  const same = capture((out) => main(['vergelijk'], { dataDir: dir, stdin: file, out }));
  assert.equal(same.code, 0);
  assert.match(same.text, /^apps: gelijk/m);
  const other = dataDir({ 'apps.json': { apps: [{ id: 'nieuw' }] } });
  const diff = capture((out) => main(['vergelijk'], { dataDir: other, stdin: file, out }));
  assert.equal(diff.code, 1);
  assert.match(diff.text, /^apps: verschilt/m);
  assert.equal(capture((out) => main(['onbekend'], { dataDir: dir, out })).code, 2);
  assert.throws(() => compare(exportSettings(dir), { sections: {} }), /schemaVersion/);
  fs.rmSync(file);
});

test('summary lists every section with hash and status only', () => {
  const s = summary(exportSettings(dataDir({})));
  for (const value of Object.values(s)) {
    assert.deepEqual(Object.keys(value).sort(), ['hash', 'status']);
    assert.match(value.hash, /^sha256:[0-9a-f]{64}$/);
  }
});

test('every exported settings file is a file name the admin code actually uses', () => {
  const root = path.join(__dirname, '../../services/admin-overlay/admin');
  const source = [fs.readFileSync(path.join(root, 'server.js'), 'utf8'),
    ...fs.readdirSync(path.join(root, 'lib')).filter((f) => f.endsWith('.js') && f !== 'settings-export.js').map((f) => fs.readFileSync(path.join(root, 'lib', f), 'utf8'))].join('\n');
  for (const section of SECTIONS) {
    for (const file of section.files) assert.ok(source.includes(path.basename(file)), `${section.id}: ${file}`);
  }
});
