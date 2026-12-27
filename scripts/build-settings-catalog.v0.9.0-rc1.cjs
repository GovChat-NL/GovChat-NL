// Maintainer-only catalog generator for the opt-in LibreChat v0.9.0-rc1 route
// (release candidate; the final v0.9.0 gets a reviewed catalog of its own).
// Runtime never downloads or reads source. The default v0.8.8 catalog keeps its
// own generator (build-settings-catalog.cjs); this one never touches its outputs.
//   node scripts/build-settings-catalog.v0.9.0-rc1.cjs <LibreChat v0.9.0-rc1 checkout>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const upstream = path.resolve(process.argv[2] || path.join(root, '../LibreChat-settings-upstream'));
const source = fs.readFileSync(path.join(upstream, 'client/src/components/Nav/Settings/registry.tsx'), 'utf8');
const release = JSON.parse(fs.readFileSync(path.join(__dirname, 'settings-release.v0.9.0-rc1.json'), 'utf8'));
const crypto = require('node:crypto');
if (JSON.parse(fs.readFileSync(path.join(upstream, 'package.json'), 'utf8')).version !== release.upstream ||
    crypto.createHash('sha256').update(source).digest('hex') !== release.registrySha256) {
  throw new Error('Upstream release/registry identity differs from reviewed settings source');
}
const tabs = ['general', 'chat', 'speech', 'integrations', 'data', 'memories', 'account', 'about'];
// Hidden by default, as in v0.8.9. New in v0.9.0: `integrations` replaces the Langfuse tab
// and the Slack, channel and pull request connections, `savedMemories` lists the memories
// that GovChat keeps disabled, and `displayName` edits a name that comes from the directory.
const hidden = new Set(['atCommand', 'modularChat', 'referenceSavedMemories', 'savedMemories', 'integrations', 'avatar', 'displayName', 'twoFactor', 'backupCodes', 'tokenCredits', 'autoRefill', 'deleteAccount', 'revokeKeys', 'deleteCache', 'clearChats', 'codeEnvironments', 'changeEmail', 'passkeys']);
// Parse the complete array, not property-order-sensitive regular expressions.
const { parse, text, property } = require('./apply-settings-visibility');
const marker = 'export const registry: SettingEntry[] = ';
if (source.split(marker).length !== 2) throw new Error('Unsupported registry declaration');
const registrySource = `const registry = ${source.split(marker)[1]}`;
const registry = parse(registrySource).body[0].declarations[0].init;
if (registry.type !== 'ArrayExpression') throw new Error('Unsupported registry initializer');
const entries = registry.elements.map(node => {
  const id = text(property(node, 'id'));
  const tabNode = property(node, 'tab');
  const tab = text(tabNode?.property || tabNode)?.toLowerCase();
  const section = text(property(node, 'section'));
  const labelKey = text(property(node, 'labelKey'));
  if (!id || !tabs.includes(tab) || !section || !labelKey) throw new Error('Incomplete registry entry');
  const show = property(node, 'show');
  return { id, tab, section, labelKey, visible: !hidden.has(id), nativeCondition: show ? registrySource.slice(show.body.start, show.body.end) : 'Always (native component conditions may still apply)' };
});
if (entries.length !== release.entries || new Set(entries.map(e => e.id)).size !== entries.length) throw new Error('Registry entry count/uniqueness changed');
// Removed upstream preference: validate its old public switch, but create no UI/value alias.
// Filled in below: every switch of an earlier release that v0.9.0 no longer has.
const retired = [], retiredTabs = [], retiredSections = [];
const leaves = [];
function leaf(id, anchors, extra = {}) {
  leaves.push({ id, parent: id.split('.')[0], anchors: Array.isArray(anchors) ? anchors : [anchors], ...extra });
}
// Whole logical preferences, not dropdown choices or individual dynamic records.
// v0.9.0 renders a setting row as a component, not a div. The row is the element whose
// own id is the label id; the control inside only refers to it.
leaf('forkSettings.rememberDefaultFork', ['remember-default-fork-label', 'rememberDefaultFork'], { prop: 'id', propValue: 'remember-default-fork-label', count: 1 });
leaf('forkSettings.forkSetting', ['fork-change-default-label', 'fork-setting-dropdown'], { prop: 'id', propValue: 'fork-change-default-label', count: 1 });
leaf('forkSettings.splitAtTarget', ['split-at-target-label', 'splitAtTarget'], { prop: 'id', propValue: 'split-at-target-label', count: 1 });
leaf('autoSendText.enabled', ['com_nav_auto_send_text','autoSendTextToggle'], { count: 1 });
leaf('autoSendText.delay', ['auto-send-delay-label', 'com_nav_setting_delay','onDoubleClick'], { count: 1 });
for (const [id, anchor] of [['decibelValue','decibel-selector-label'],['playbackRate','playback-rate-label'],['autoSendText.delay','auto-send-delay-label']]) {
  leaf(`${id}.slider`, anchor, { prop: 'onValueChange', count: 1 });
  leaf(`${id}.input`, anchor, { prop: 'onChange', count: 1 });
}
for (const [id, key] of [['version','version'],['commit','commit'],['branch','branch'],['buildDate','build_date']]) leaf(`about.${id}`, `com_nav_about_${key}`, { prop: 'label', count: 1 });
leaf('about.diagnosticsDescription', 'com_nav_about_diagnostics_description', { tag: 'p', count: 1 });
leaf('about.copyDiagnostics', 'com_nav_about_diagnostics_copy', { prop: 'onClick', count: 1 });
leaf('codeEnvironments.name', 'com_ui_code_environment_name_placeholder', { tag: 'div', count: 1 });
leaf('codeEnvironments.controlPlane', 'code-environment-control-plane', { prop: 'onChange', count: 1 });
leaf('codeEnvironments.workerShell', 'code-environment-shell', { prop: 'onChange', count: 1 });
// The label of the pair button is a variable in v0.9.0; the form it submits is named by its scope.
leaf('codeEnvironments.pair', ['aria-busy', 'aria-label'], { prop: 'type', propValue: 'submit', scope: ['com_ui_code_environment_pair', 'code-environment-control-plane'], count: 1 });
leaf('codeEnvironments.fileWrite', 'com_ui_code_environment_file_write', { type:'permission' });
leaf('codeEnvironments.commandExecution', 'com_ui_code_environment_command_execution', { type:'permission' });
// Provider credential fields, including rarely available endpoint variants.
for (const [id, anchor] of Object.entries({ apiKey: 'apiKey', baseURL: 'baseURL', bedrockBearerToken:'bedrockBearerToken', googleApiKey:'GOOGLE_API_KEY', googleServiceKey:'GOOGLE_SERVICE_KEY' })) {
  // The OpenAI key is a record in v0.9.0; other providers still write the field out.
  leaf(`providerApiKeys.${id}`, anchor, { prop: 'id', ...(id === 'apiKey' && { record: ['apiKey', 'OpenAI API Key'] }) });
}
// v0.9.0 lists the Azure and Bedrock fields as records that one component renders.
for (const [id, anchor] of Object.entries({ azureApiKey:'azureOpenAIApiKey', azureInstance:'azureOpenAIApiInstanceName', azureDeployment:'azureOpenAIApiDeploymentName', azureVersion:'azureOpenAIApiVersion' })) leaf(`providerApiKeys.${id}`, anchor, { type: 'permission' });
for (const [id, anchor] of Object.entries({ bedrockAccessKeyId:'bedrockAccessKeyId', bedrockSecretAccessKey:'bedrockSecretAccessKey', bedrockSessionToken:'bedrockSessionToken' })) leaf(`providerApiKeys.${id}`, anchor, { type: 'permission', conditional: true });
leaf('providerApiKeys.otherKey', 'com_endpoint_config_key_name', { prop: 'id', count: 1 });
leaf('providerApiKeys.expiration', 'com_endpoint_config_new_key_expiration', { prop: 'onChange', count: 1 });
leaf('agentApiKeys.name', ['api-key-name','com_ui_api_key_name'], { tag: 'div', count: 1 });
leaf('agentApiKeys.expiration', ['api-key-expiry-label','com_ui_api_key_expiration'], { tag: 'div', count: 1 });
leaf('agentApiKeys.adminRole', 'remote-agents-role-dropdown', { prop: 'menuId', count: 1 });
for (const [id,key] of [['adminUse','use'],['adminCreate','create']]) leaf(`agentApiKeys.${id}`, `com_ui_remote_agents_allow_${key}`, { type: 'permission' });
for (const [id,key] of [['lastRefill','last_refill'],['amount','refill_amount'],['interval','interval'],['nextRefill','next_refill']]) leaf(`autoRefill.${id}`, `com_nav_balance_${key}`, { tag:'div', count: 1 });
leaf('deleteAccount.confirmEmail', 'email-confirm-input', { tag:'div', count:1 });
leaf('avatar.zoom', 'zoom-slider', { prop:'onValueChange', count:1 });
leaf('avatar.rotate', 'com_ui_rotate_90', { prop:'onClick', count:1 });
leaf('avatar.resetAdjustments', 'com_ui_reset_adjustments', { prop:'onClick', count:1 });
const sections = [...new Set(entries.map(e=>`${e.tab}.${e.section}`))];
// A server that moves here from v0.8.8 or v0.8.9 may still pass switches for settings that
// LibreChat removed or moved. They stay strictly validated and change nothing.
{
  const { options: optionsOf } = require('./settings-visibility');
  const current = new Set([...tabs.map(id => `TAB ${id}`), ...sections.map(id => `SECTION ${id}`),
    ...entries.map(e => `ITEM ${e.id}`), ...leaves.map(e => `ITEM ${e.id}`)]);
  const seen = new Set();
  for (const file of ['settings-catalog.json', 'settings-catalog.v0.8.9.json']) {
    for (const e of optionsOf(JSON.parse(fs.readFileSync(path.join(__dirname, file), 'utf8')))) {
      const key = `${e.kind} ${e.id}`;
      if (current.has(key) || seen.has(key)) continue;
      seen.add(key);
      if (e.kind === 'TAB') retiredTabs.push(e.id);
      else if (e.kind === 'SECTION') retiredSections.push(e.id);
      else retired.push({ id: e.id, visible: e.default });
    }
  }
}
const catalog = { ...release, tabAnchor: 'com_ui_settings_tab_data', tabs, sections, entries, leaves, retired, retiredTabs, retiredSections };
fs.writeFileSync(path.join(__dirname, 'settings-catalog.v0.9.0-rc1.json'), JSON.stringify(catalog, null, 2)+'\n');
console.log(`${entries.length} entries / ${leaves.length} leaves`);
const { options } = require('./settings-visibility');
const definitions = options(catalog);
// The shared override passes the v0.8.8 names. The v0.9.0-rc1 overlay passes only
// the names that v0.8.8 does not know, so the default stack never sees them.
const known = new Set(options(JSON.parse(fs.readFileSync(path.join(__dirname, 'settings-catalog.json'), 'utf8'))).map(e => e.name));
const composeFile = path.join(root, 'docker-compose.librechat-v0.9.0-rc1.yml');
const compose = fs.readFileSync(composeFile, 'utf8');
const block = definitions.filter(e => !known.has(e.name)).map(e => `      ${e.name}: "\${${e.name}:-}"`).join('\n');
const pattern = /(      # BEGIN GENERATED SETTINGS VISIBILITY[^\n]*\n)[\s\S]*?(      # END GENERATED SETTINGS VISIBILITY)/;
if (!pattern.test(compose)) throw new Error('Generated settings block missing in docker-compose.librechat-v0.9.0-rc1.yml');
fs.writeFileSync(composeFile, compose.replace(pattern, `$1${block}\n$2`));
const rows = ['# Complete settings visibility catalog (LibreChat v0.9.0-rc1)','',
  'Generated from the pinned upstream v0.9.0-rc1 registry and reviewed composite controls by [build-settings-catalog.v0.9.0-rc1.cjs](../scripts/build-settings-catalog.v0.9.0-rc1.cjs). Applies only to the opt-in LibreChat v0.9.0-rc1 route; the default v0.8.8 catalog is [settings-visibility-catalog.md](settings-visibility-catalog.md).',
  'See [the opt-in route](librechat-v0.9.0-rc1.md) (Dutch) and [deployment and value contracts](settings-visibility.md).',
  '',`**${entries.length} native entries, ${leaves.length} nested targets, ${tabs.length} tabs and ${new Set(entries.map(e=>`${e.tab}.${e.section}`)).size} sections.**`,
  'All rows are visibility-only. Values are exact true/false; empty/unset uses the default. Parent hiding takes precedence. Showing an entry cannot grant native permissions or enable a feature.', '',
  '| Tab / section | Native ID | Environment variable | Default | Original native condition |',
  '| --- | --- | --- | --- | --- |'];
for (const e of entries) rows.push(`| ${e.tab} / ${e.section} | ${e.id} | ${definitions.find(d=>d.kind==='ITEM'&&d.id===e.id).name} | ${e.visible} | ${e.nativeCondition} |`);
rows.push('', '## Nested preference/form/detail targets', '', 'Options and repeated runtime records are not separate settings. Parent entries cover the entire native workflow; the following nested targets allow independent preferences/fields/presentations without introducing new value switches.', '', '| Parent | Nested ID | Environment variable | Default |', '| --- | --- | --- | --- |');
for (const e of leaves) rows.push(`| ${e.parent} | ${e.id} | ${definitions.find(d=>d.kind==='ITEM'&&d.id===e.id).name} | ${e.visible !== false} |`);
rows.push('', '## Retired compatibility switches', '', 'These explicitly reviewed switches remain strictly boolean-validated for existing deployment environments. They expose no native entry and do not alter the replacement preference.', '', '| Retired ID | Environment variable | Default |', '| --- | --- | --- |');
for (const e of retired) rows.push(`| ${e.id} | ${definitions.find(d=>d.id===e.id).name} | ${e.visible} |`);
rows.push('', '## Tabs and sections', '', '| Kind | ID | Environment variable | Default |','| --- | --- | --- | --- |');
for (const e of definitions.filter(d=>d.kind!=='ITEM'&&!d.retired)) rows.push(`| ${e.kind.toLowerCase()} | ${e.id} | ${e.name} | ${e.default} |`);
rows.push('', '## Retired tabs and sections', '', 'Tabs and sections of an earlier release that v0.9.0 removed or moved. Their switches are still validated and change nothing: memory moved from the data tab to a tab of its own, and Langfuse and the account connections moved to the integrations tab.', '', '| Kind | ID | Environment variable |','| --- | --- | --- |');
for (const e of definitions.filter(d=>d.retired)) rows.push(`| ${e.kind.toLowerCase()} | ${e.id} | ${e.name} |`);
fs.writeFileSync(path.join(root,'docs/settings-visibility-catalog-v0.9.0-rc1.md'),rows.join('\n')+'\n');
