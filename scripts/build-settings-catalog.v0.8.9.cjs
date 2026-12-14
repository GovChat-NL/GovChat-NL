// Maintainer-only catalog generator for the opt-in LibreChat v0.8.9 route.
// Runtime never downloads or reads source. The default v0.8.8 catalog keeps its
// own generator (build-settings-catalog.cjs); this one never touches its outputs.
//   node scripts/build-settings-catalog.v0.8.9.cjs <LibreChat v0.8.9 checkout>
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const upstream = path.resolve(process.argv[2] || path.join(root, '../LibreChat-settings-upstream'));
const source = fs.readFileSync(path.join(upstream, 'client/src/components/Nav/Settings/registry.tsx'), 'utf8');
const release = JSON.parse(fs.readFileSync(path.join(__dirname, 'settings-release.v0.8.9.json'), 'utf8'));
const crypto = require('node:crypto');
if (JSON.parse(fs.readFileSync(path.join(upstream, 'package.json'), 'utf8')).version !== release.upstream ||
    crypto.createHash('sha256').update(source).digest('hex') !== release.registrySha256) {
  throw new Error('Upstream release/registry identity differs from reviewed settings source');
}
const tabs = ['general', 'chat', 'speech', 'data', 'langfuse', 'account', 'about'];
const hidden = new Set(['atCommand', 'modularChat', 'referenceSavedMemories', 'langfuseConnection', 'avatar', 'twoFactor', 'backupCodes', 'tokenCredits', 'autoRefill', 'deleteAccount', 'revokeKeys', 'deleteCache', 'clearChats', 'codeEnvironments', 'changeEmail', 'passkeys', 'slackWorkspaces', 'channelLinks', 'pullRequestAccount']);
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
const retired = [{ id: 'steerInterruptsByDefault', visible: true }];
const leaves = [];
function leaf(id, anchors, extra = {}) {
  leaves.push({ id, parent: id.split('.')[0], anchors: Array.isArray(anchors) ? anchors : [anchors], ...extra });
}
// Whole logical preferences, not dropdown choices or individual dynamic records.
leaf('forkSettings.rememberDefaultFork', ['remember-default-fork-label', 'rememberDefaultFork'], { tag: 'div', count: 1 });
leaf('forkSettings.forkSetting', ['fork-change-default-label', 'fork-setting-dropdown'], { tag: 'div', count: 1 });
leaf('forkSettings.splitAtTarget', ['split-at-target-label', 'splitAtTarget'], { tag: 'div', count: 1 });
leaf('autoSendText.enabled', ['com_nav_auto_send_text','autoSendTextToggle'], { tag:'div', count: 1 });
leaf('autoSendText.delay', ['auto-send-delay-label', 'com_nav_setting_delay','onDoubleClick'], { tag: 'div', count: 1 });
for (const [id, anchor] of [['decibelValue','decibel-selector-label'],['playbackRate','playback-rate-label'],['autoSendText.delay','auto-send-delay-label']]) {
  leaf(`${id}.slider`, anchor, { prop: 'onValueChange', count: 1 });
  leaf(`${id}.input`, anchor, { prop: 'onChange', count: 1 });
}
for (const [id, key] of [['version','version'],['commit','commit'],['branch','branch'],['buildDate','build_date']]) leaf(`about.${id}`, `com_nav_about_${key}`, { prop: 'label', count: 1 });
leaf('about.diagnosticsDescription', 'com_nav_about_diagnostics_description', { tag: 'p', count: 1 });
leaf('about.copyDiagnostics', 'com_nav_about_diagnostics_copy', { prop: 'onClick', count: 1 });
leaf('langfuseConnection.destination', ['langfuse-destination-label','langfuse-destination'], { tag: 'div', count: 1 });
leaf('langfuseConnection.publicKey', ['langfuse-public-token','htmlFor'], { tag: 'div', count: 1 });
leaf('langfuseConnection.secretKey', ['langfuse-private-token','htmlFor'], { tag: 'div', count: 1 });
leaf('langfuseConnection.enabled', ['com_ui_langfuse_disable','com_ui_langfuse_enable'], { prop: 'onClick', count: 1 });
leaf('langfuseConnection.save', 'com_ui_langfuse_testing', { prop: 'onClick', count: 1 });
leaf('langfuseConnection.status', 'langfuse-connection-status', { tag: 'div', count: 1 });
leaf('langfuseConnection.help', 'com_ui_langfuse_beta_info', { prop: 'text', count:1 });
for (const [id, anchor] of [['publicKey','com_ui_langfuse_public_key'],['secretKey','com_ui_langfuse_secret_key']]) leaf(`langfuseConnection.edit${id[0].toUpperCase()+id.slice(1)}`, ['com_ui_edit', anchor], { prop: 'onClick', count: 1 });
leaf('langfuseConnection.retry', 'com_ui_retry', { prop: 'onClick', scope: ['langfuse-connection-loading'], count: 1 });
leaf('codeEnvironments.name', 'com_ui_code_environment_name_placeholder', { tag: 'div', count: 1 });
leaf('codeEnvironments.controlPlane', 'code-environment-control-plane', { prop: 'onChange', count: 1 });
leaf('codeEnvironments.workerShell', 'code-environment-shell', { prop: 'onChange', count: 1 });
leaf('codeEnvironments.pair', 'com_ui_code_environment_pair', { prop: 'type', propValue: 'submit', count: 1 });
leaf('codeEnvironments.fileWrite', 'com_ui_code_environment_file_write', { type:'permission' });
leaf('codeEnvironments.commandExecution', 'com_ui_code_environment_command_execution', { type:'permission' });
leaf('langfuseConnection.promptSync', 'langfuse-prompt-sync-label', { prop: 'onCheckedChange', count: 1, visible: false });
leaf('langfuseConnection.syncPrompts', 'com_ui_langfuse_prompt_sync_run', { prop: 'onClick', count: 1, visible: false });
leaf('langfuseConnection.openPrompts', 'com_ui_langfuse_prompt_sync_open', { prop: 'onClick', count: 1, visible: false });
// Provider credential fields, including rarely available endpoint variants.
for (const [id, anchor] of Object.entries({ apiKey: 'apiKey', baseURL: 'baseURL', azureApiKey:'azureOpenAIApiKey', azureInstance:'azureOpenAIApiInstanceName', azureDeployment:'azureOpenAIApiDeploymentName', azureVersion:'azureOpenAIApiVersion', bedrockAccessKeyId:'bedrockAccessKeyId', bedrockSecretAccessKey:'bedrockSecretAccessKey', bedrockSessionToken:'bedrockSessionToken', bedrockBearerToken:'bedrockBearerToken', googleApiKey:'GOOGLE_API_KEY', googleServiceKey:'GOOGLE_SERVICE_KEY' })) {
  leaf(`providerApiKeys.${id}`, anchor, { prop: 'id' });
}
leaf('providerApiKeys.otherKey', 'com_endpoint_config_key_name', { prop: 'id', count: 1 });
leaf('providerApiKeys.expiration', 'com_endpoint_config_new_key_expiration', { tag: 'div', count: 1 });
leaf('agentApiKeys.name', ['api-key-name','com_ui_api_key_name'], { tag: 'div', count: 1 });
leaf('agentApiKeys.expiration', ['api-key-expiry-label','com_ui_api_key_expiration'], { tag: 'div', count: 1 });
leaf('agentApiKeys.adminRole', 'remote-agents-role-dropdown', { prop: 'menuId', count: 1 });
for (const [id,key] of [['adminUse','use'],['adminCreate','create'],['adminShare','share'],['adminSharePublic','share_public']]) leaf(`agentApiKeys.${id}`, `com_ui_remote_agents_allow_${key}`, { type: 'permission' });
for (const [id,key] of [['lastRefill','last_refill'],['amount','refill_amount'],['interval','interval'],['nextRefill','next_refill']]) leaf(`autoRefill.${id}`, `com_nav_balance_${key}`, { tag:'div', count: 1 });
leaf('deleteAccount.confirmEmail', 'email-confirm-input', { tag:'div', count:1 });
leaf('avatar.zoom', 'zoom-slider', { prop:'onValueChange', count:1 });
leaf('avatar.rotate', 'com_ui_rotate_90', { prop:'onClick', count:1 });
leaf('avatar.resetAdjustments', 'com_ui_reset_adjustments', { prop:'onClick', count:1 });
const catalog = { ...release, tabs, sections:[...new Set(entries.map(e=>`${e.tab}.${e.section}`))], entries, leaves, retired };
fs.writeFileSync(path.join(__dirname, 'settings-catalog.v0.8.9.json'), JSON.stringify(catalog, null, 2)+'\n');
console.log(`${entries.length} entries / ${leaves.length} leaves`);
const { options } = require('./settings-visibility');
const definitions = options(catalog);
// The shared override passes the v0.8.8 names. The v0.8.9 overlay passes only
// the names that v0.8.8 does not know, so the default stack never sees them.
const known = new Set(options(JSON.parse(fs.readFileSync(path.join(__dirname, 'settings-catalog.json'), 'utf8'))).map(e => e.name));
const composeFile = path.join(root, 'docker-compose.librechat-v0.8.9.yml');
const compose = fs.readFileSync(composeFile, 'utf8');
const block = definitions.filter(e => !known.has(e.name)).map(e => `      ${e.name}: "\${${e.name}:-}"`).join('\n');
const pattern = /(      # BEGIN GENERATED SETTINGS VISIBILITY[^\n]*\n)[\s\S]*?(      # END GENERATED SETTINGS VISIBILITY)/;
if (!pattern.test(compose)) throw new Error('Generated settings block missing in docker-compose.librechat-v0.8.9.yml');
fs.writeFileSync(composeFile, compose.replace(pattern, `$1${block}\n$2`));
const rows = ['# Complete settings visibility catalog (LibreChat v0.8.9)','',
  'Generated from the pinned upstream v0.8.9 registry and reviewed composite controls by [build-settings-catalog.v0.8.9.cjs](../scripts/build-settings-catalog.v0.8.9.cjs). Applies only to the opt-in LibreChat v0.8.9 route; the default v0.8.8 catalog is [settings-visibility-catalog.md](settings-visibility-catalog.md).',
  'See [deployment, value contracts and upgrade rationale](settings-visibility-v0.8.9.md).',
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
for (const e of definitions.filter(d=>d.kind!=='ITEM')) rows.push(`| ${e.kind.toLowerCase()} | ${e.id} | ${e.name} | ${e.default} |`);
fs.writeFileSync(path.join(root,'docs/settings-visibility-catalog-v0.8.9.md'),rows.join('\n')+'\n');
