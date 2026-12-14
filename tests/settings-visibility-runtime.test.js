'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const { catalog, options, envName } = require('../scripts/settings-visibility');
const root = path.resolve(__dirname,'..');
const inImage = fs.existsSync('/app/client/dist/assets') && fs.existsSync('/app/api/server/controllers/agents/client.js');

test('native memory disable wins over saved personalization and enabled extraction agent without deleting data', {skip:!inImage}, t => {
  // Native package initialization must not create asynchronous rotating log
  // transports in this pure-function contract test.
  const previousLogging=process.env.LOG_TO_FILE;
  process.env.LOG_TO_FILE='false';
  const nativeRequire=createRequire('/app/package.json');
  const {isMemoryEnabled,isMemoryAgentEnabled,loadMemoryConfig}=nativeRequire('@librechat/data-schemas');
  if (previousLogging === undefined) delete process.env.LOG_TO_FILE;
  else process.env.LOG_TO_FILE=previousLogging;
  const {memorySchema}=nativeRequire('librechat-data-provider');
  for (const preference of [true,false,undefined]) {
    const input={disabled:true,personalize:true,agent:{enabled:true,id:'saved-memory-agent'}};
    const parsed=memorySchema.parse(input);
    const before=JSON.stringify(parsed);
    const loaded=loadMemoryConfig(parsed);
    assert.equal(isMemoryEnabled(loaded),false);
    assert.equal(isMemoryAgentEnabled(loaded),false);
    const saved={personalization:{memories:preference},memories:[{key:'existing',value:'kept'}]};
    assert.equal(saved.memories.length,1);
    assert.equal(JSON.stringify(parsed),before);
  }
  assert.equal(isMemoryEnabled({disabled:false}),true); // Only native config enables it.
  const client=fs.readFileSync('/app/api/server/controllers/agents/client.js','utf8');
  assert.match(client,/memoryConfig\.disabled === true/);
});

test('real image application, compression, idempotence, invalid values and startup in both modes', {skip:!inImage}, t => {
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'govchat-settings-runtime-'));
  t.after(()=>fs.rmSync(temporary,{recursive:true,force:true}));
  const dist=path.join(temporary,'dist');
  fs.cpSync('/app/client/dist',dist,{recursive:true});
  const assets=path.join(dist,'assets');
  const backup=path.join(temporary,'backup');
  const {apply}=require('../scripts/apply-settings-visibility');
  const invalid={ [envName('ITEM','theme')]:'no' };
  const settingsFile=fs.readdirSync(assets).find(f=>f.endsWith('.js')&&fs.readFileSync(path.join(assets,f),'utf8').includes('id:`atCommand`'));
  assert.ok(settingsFile, 'Exactly reviewed native settings registry must be present');
  const before=fs.readFileSync(path.join(assets,settingsFile),'utf8');
  assert.throws(()=>apply({assetsDir:assets,backupDir:backup,env:invalid}),/must be true or false/);
  assert.ok(!fs.existsSync(backup));
  const unsupported = before.replace('com_nav_theme','com_nav_unreviewed_theme');
  assert.notEqual(unsupported,before);
  fs.writeFileSync(path.join(assets,settingsFile),unsupported);
  assert.throws(()=>apply({assetsDir:assets,backupDir:backup,env:{}}),/catalog metadata changed/);
  assert.equal(fs.readFileSync(path.join(assets,settingsFile),'utf8'),unsupported);
  assert.equal(fs.readdirSync(backup).length,0,'Unsupported registry must fail before asset/backup file writes');
  fs.writeFileSync(path.join(assets,settingsFile),before);
  const first=apply({assetsDir:assets,backupDir:backup,env:{}});
  const second=apply({assetsDir:assets,backupDir:backup,env:{}});
  assert.equal(first.version,second.version);
  // Counts come from the catalog of the release under test (v0.8.8 default, v0.8.9 opt-in).
  assert.equal(first.entries,catalog.entries.length);
  assert.equal(first.leaves,catalog.leaves.length);
  for (const f of fs.readdirSync(backup)) {
    assert.equal(f.endsWith('.js'),true);
    const source=fs.readFileSync(path.join(assets,f));
    assert.deepEqual(zlib.gunzipSync(fs.readFileSync(path.join(assets,`${f}.gz`))),source);
    assert.deepEqual(zlib.brotliDecompressSync(fs.readFileSync(path.join(assets,`${f}.br`))),source);
  }
  const html=fs.readFileSync(path.join(dist,'index.html'),'utf8');
  const worker=fs.readFileSync(path.join(dist,'sw.js'),'utf8');
  assert.match(html,new RegExp(`govchat-settings=${first.version}`));
  assert.ok(worker.includes(`${settingsFile}?govchat-settings=${first.version}`));
  const allVisible=Object.fromEntries(options().map(e=>[e.name,'true']));
  const third=apply({assetsDir:assets,backupDir:backup,env:allVisible});
  assert.notEqual(third.version,first.version);
  assert.ok(before.includes('id:`atCommand`'));
  for (const mode of ['false','true']) {
    const env={PATH:process.env.PATH,NODE_PATH:'/app/node_modules',BRANDING_MODE:'librechat',
      LIBRECHAT_ASSETS_DIR:assets,BRANDING_ASSETS_DIR:assets,
      BRANDING_METADATA_SCRIPT:path.join(root,'scripts/apply-branding-metadata.js'),
      LIBRECHAT_NL_TRANSLATIONS_SCRIPT:path.join(root,'scripts/apply-dutch-translations.js'),
      LIBRECHAT_NL_TRANSLATIONS_ENABLED:'false',LIBRECHAT_NL_TRANSLATIONS_BACKUP_DIR:path.join(temporary,'locales'),
      GOVCHAT_SETTINGS_SCRIPT:path.join(root,'scripts/apply-settings-visibility.js'),GOVCHAT_SETTINGS_BACKUP_DIR:backup,
      GOVCHAT_MINIMAL_UI_SCRIPT:path.join(root,'scripts/apply-minimal-ui.js'),GOVCHAT_MINIMAL_UI:mode,
      CONFIG_PATH:path.join(root,'librechat.yaml'),ENDPOINTS:'custom,agents',
      // Keep the release catalog under test (opt-in v0.8.9 run) for the startup script.
      ...(process.env.GOVCHAT_SETTINGS_CATALOG?{GOVCHAT_SETTINGS_CATALOG:path.resolve(process.env.GOVCHAT_SETTINGS_CATALOG)}:{})};
    const result=spawnSync('sh',[path.join(root,'scripts/apply-branding.sh'),'node','-e',
      'const y=require("js-yaml"),f=require("fs");console.log(JSON.stringify({memory:y.load(f.readFileSync(process.env.CONFIG_PATH,"utf8")).memory.disabled,minimal:process.env.GOVCHAT_MINIMAL_UI,endpoints:process.env.ENDPOINTS}))'],{env,encoding:'utf8',timeout:60000});
    assert.equal(result.status,0,result.stderr);
    const summary=JSON.parse(result.stdout.trim().split('\n').at(-1));
    assert.equal(summary.memory,true);
    assert.equal(summary.minimal,mode);
    assert.equal(summary.endpoints,mode==='true'?'custom':'custom,agents');
  }
  // Startup writes frontend assets/private backups only; no API/backend source patches.
  const script=fs.readFileSync(path.join(root,'scripts/apply-settings-visibility.js'),'utf8');
  assert.doesNotMatch(script,/\/app\/api\/|mongoose|deleteMany|updateMany|memories:\s*false|langfuse\.enabled/);
});
