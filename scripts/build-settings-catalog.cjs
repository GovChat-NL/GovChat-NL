// Maintainer-only catalog generator. Runtime never downloads or reads source.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const upstream = path.resolve(process.argv[2] || path.join(root, '../LibreChat-settings-upstream'));
const source = fs.readFileSync(path.join(upstream, 'client/src/components/Nav/Settings/registry.tsx'), 'utf8');
const tabs = ['general', 'chat', 'speech', 'data', 'langfuse', 'account', 'about'];
const hidden = new Set(['atCommand', 'modularChat', 'referenceSavedMemories', 'langfuseConnection', 'avatar', 'twoFactor', 'backupCodes', 'tokenCredits', 'autoRefill', 'deleteAccount', 'revokeKeys', 'deleteCache', 'clearChats']);
const entryMatches = [...source.matchAll(/id: '([^']+)',\s+tab: (?:SettingsTabValues\.)?(\w+),\s+section: '([^']+)',\s+labelKey: '([^']+)'/g)];
const entries = entryMatches.map((m,i) => ({ id: m[1], tab: m[2].toLowerCase(), section: m[3], labelKey: m[4], visible: !hidden.has(m[1]), nativeCondition: source.slice(m.index,entryMatches[i+1]?.index).match(/show: \(ctx\) => ([^\n]+),/)?.[1] || 'Always (native component conditions may still apply)' }));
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
leaf('langfuseConnection.help', 'com_ui_more_info', { prop: 'aria-label', scope: ['langfuse-connection-status'], count:1 });
for (const [id, anchor] of [['publicKey','com_ui_langfuse_public_key'],['secretKey','com_ui_langfuse_secret_key']]) leaf(`langfuseConnection.edit${id[0].toUpperCase()+id.slice(1)}`, ['com_ui_edit', anchor], { prop: 'onClick', count: 1 });
leaf('langfuseConnection.retry', 'com_ui_retry', { prop: 'onClick', scope: ['langfuse-connection-loading'], count: 1 });
leaf('codeEnvironments.name', 'code-environment-name', { prop: 'onChange', count: 1 });
leaf('codeEnvironments.controlPlane', 'com_ui_code_environment_control_plane', { prop: 'onValueChange', count: 1 });
leaf('codeEnvironments.workerShell', 'com_ui_code_environment_shell', { prop: 'onValueChange', count: 1 });
leaf('codeEnvironments.pair', 'com_ui_code_environment_pair', { prop: 'onClick', count: 1 });
leaf('codeEnvironments.fileWrite', 'com_ui_code_environment_file_write', { type:'permission' });
leaf('codeEnvironments.commandExecution', 'com_ui_code_environment_command_execution', { type:'permission' });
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
fs.writeFileSync(path.join(__dirname, 'settings-catalog.json'), JSON.stringify({ upstream: 'v0.8.8', commit:'e8f3be08623663d4ad7f7241e693c94469b63bb0', tabs, sections:[...new Set(entries.map(e=>`${e.tab}.${e.section}`))], entries, leaves }, null, 2)+'\n');
console.log(`${entries.length} entries / ${leaves.length} leaves`);
delete require.cache[require.resolve('./settings-catalog.json')];
const { options } = require('./settings-visibility');
const definitions = options();
const composeFile = path.join(root, 'docker-compose.override.yml');
const compose = fs.readFileSync(composeFile, 'utf8');
const block = definitions.map(e => `      ${e.name}: "\${${e.name}:-}"`).join('\n');
fs.writeFileSync(composeFile, compose.replace(/(      # BEGIN GENERATED SETTINGS VISIBILITY[^\n]*\n)[\s\S]*?(      # END GENERATED SETTINGS VISIBILITY)/, `$1${block}\n$2`));
fs.writeFileSync(path.join(root, '.env.settings-visibility.example'), '# Public settings visibility catalog. Merge selected values into deployment environment.\n# Visibility never enables/disables a feature or modifies stored data.\n' + definitions.map(e => `# ${e.kind.toLowerCase()}: ${e.id}\n${e.name}=${e.default}`).join('\n')+'\n');
const rows = ['# Complete settings visibility catalog','',
  'Generated from the pinned upstream registry and reviewed composite controls by [build-settings-catalog.cjs](../scripts/build-settings-catalog.cjs).',
  'See [deployment and value-enforcement documentation](settings-visibility.md) and [full source inventory](settings-upstream-inventory.md).',
  '',`**${entries.length} native entries, ${leaves.length} nested targets, ${tabs.length} tabs and ${new Set(entries.map(e=>`${e.tab}.${e.section}`)).size} sections.**`,
  'All rows are visibility-only. Values are exact true/false; empty/unset uses the default. Parent hiding takes precedence. Showing an entry cannot grant native permissions or enable a feature.', '',
  '| Tab / section | Native ID | Environment variable | Default | Original native condition |',
  '| --- | --- | --- | --- | --- |'];
for (const e of entries) rows.push(`| ${e.tab} / ${e.section} | ${e.id} | ${definitions.find(d=>d.kind==='ITEM'&&d.id===e.id).name} | ${e.visible} | ${e.nativeCondition} |`);
rows.push('', '## Nested preference/form/detail targets', '', 'Options and repeated runtime records are not separate settings. Parent entries cover the entire native workflow; the following nested targets allow independent preferences/fields/presentations without introducing new value switches.', '', '| Parent | Nested ID | Environment variable | Default |', '| --- | --- | --- | --- |');
for (const e of leaves) rows.push(`| ${e.parent} | ${e.id} | ${definitions.find(d=>d.kind==='ITEM'&&d.id===e.id).name} | true |`);
rows.push('', '## Tabs and sections', '', '| Kind | ID | Environment variable | Default |','| --- | --- | --- | --- |');
for (const e of definitions.filter(d=>d.kind!=='ITEM')) rows.push(`| ${e.kind.toLowerCase()} | ${e.id} | ${e.name} | ${e.default} |`);
fs.writeFileSync(path.join(root,'docs/settings-visibility-catalog.md'),rows.join('\n')+'\n');
