'use strict';

// Visibility is deliberately separate from LibreChat values and permissions.
// The catalog belongs to one pinned LibreChat release. The opt-in v0.8.9 route
// points GOVCHAT_SETTINGS_CATALOG at its own reviewed catalog; default is v0.8.8.
const fs = require('node:fs');
const path = require('node:path');
const catalogFile = process.env.GOVCHAT_SETTINGS_CATALOG || path.join(__dirname, 'settings-catalog.json');
const catalog = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));

function envName(kind, id) {
  return `GOVCHAT_SETTINGS_${kind}_${id.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[.-]/g, '_').toUpperCase()}_VISIBLE`;
}

function boolean(value, fallback, name) {
  if (value === undefined || value === '') return fallback;
  if (value === 'true' || value === true) return true;
  if (value === 'false' || value === false) return false;
  throw new Error(`${name} must be true or false (received an invalid value)`);
}

function options(c = catalog) {
  return [
    ...c.tabs.map(id => ({ kind: 'TAB', id, default: true })),
    ...c.sections.map(id => ({ kind: 'SECTION', id, default: true })),
    ...c.entries.map(e => ({ kind: 'ITEM', id: e.id, default: e.visible !== false })),
    ...c.leaves.map(e => ({ kind: 'ITEM', id: e.id, default: e.visible !== false })),
    ...(c.retired || []).map(e => ({ kind: 'ITEM', id: e.id, default: e.visible !== false })),
    // Tabs and sections an earlier release had; accepted, validated, without effect.
    ...(c.retiredTabs || []).map(id => ({ kind: 'TAB', id, default: true, retired: true })),
    ...(c.retiredSections || []).map(id => ({ kind: 'SECTION', id, default: true, retired: true })),
  ].map(e => ({ ...e, name: envName(e.kind, e.id) }));
}

function configure(env = process.env) {
  const result = { tabs: {}, sections: {}, items: {} };
  const definitions = options();
  const known = new Set(definitions.map(e => e.name));
  const runtimeOptions = new Set(['GOVCHAT_SETTINGS_SCRIPT', 'GOVCHAT_SETTINGS_BACKUP_DIR', 'GOVCHAT_SETTINGS_TEST_ASSETS', 'GOVCHAT_SETTINGS_CATALOG']);
  for (const name of Object.keys(env)) {
    if (name.startsWith('GOVCHAT_SETTINGS_') && !known.has(name) && !runtimeOptions.has(name)) {
      throw new Error(`Unknown settings visibility option: ${name}`);
    }
  }
  for (const e of definitions) {
    result[{ TAB: 'tabs', SECTION: 'sections', ITEM: 'items' }[e.kind]][e.id] =
      boolean(env[e.name], e.default, e.name);
  }
  return result;
}

// This function is serialized into the settings chunk. No DOM observation,
// translated-label matching, preference writes, or API calls are involved.
function createPolicy(config, entries, leaves) {
  const byId = Object.fromEntries(entries.map(e => [e.id, e]));
  const children = {};
  for (const leaf of leaves) (children[leaf.parent] ||= []).push(leaf.id);
  function item(id) {
    const parent = byId[id] || byId[id.split('.')[0]];
    const parts = id.split('.');
    const ancestorsVisible = parts.every((_, i) => config.items[parts.slice(0, i + 1).join('.')] !== false);
    return ancestorsVisible && (!parent || (
      config.items[parent.id] !== false && config.tabs[parent.tab] !== false &&
      config.sections[`${parent.tab}.${parent.section}`] !== false
    ));
  }
  function entry(e) {
    const completeGroups = ['forkSettings', 'about', 'autoSendText', 'decibelValue', 'playbackRate'];
    return item(e.id) && (!completeGroups.includes(e.id) || children[e.id].some(item));
  }
  function available(e, ctx) {
    if (e.id === 'forkSettings') {
      return item('forkSettings.rememberDefaultFork') || item('forkSettings.splitAtTarget') ||
        (item('forkSettings.forkSetting') && ctx.govchatRememberFork === true);
    }
    if (e.id === 'autoSendText') {
      return item('autoSendText.enabled') || (ctx.govchatAutoSendText >= 0 &&
        (item('autoSendText.delay.slider') || item('autoSendText.delay.input')));
    }
    return true;
  }
  function tabs(tabs, registry) {
    return tabs.map(t => {
      const show = t.show;
      return { ...t, sections: t.sections.filter(s =>
        registry.some(e => e.tab === t.id && e.section === s.id)),
      show: ctx => (!show || show(ctx)) && registry.some(e =>
        e.tab === t.id && (!e.show || e.show(ctx))) };
    });
  }
  return { item, entry, available, tabs };
}

module.exports = { catalog, envName, boolean, options, configure, createPolicy };
