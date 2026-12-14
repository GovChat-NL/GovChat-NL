'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { catalog, options, configure, envName, createPolicy } = require('../scripts/settings-visibility');
const root = path.resolve(__dirname, '..');
// The default catalog is v0.8.8; GOVCHAT_SETTINGS_CATALOG selects the opt-in v0.8.9 one.
const v089 = catalog.upstream === 'v0.8.9';

test('complete catalog has unique language-independent ids, collision-free variables and deployment forwarding', () => {
  if (v089) {
    assert.equal(catalog.entries.length, 83);
    assert.equal(catalog.leaves.length, 65);
    assert.equal(catalog.commit, 'd4e85d2205c78413ee27d631d7e3b7313556f21d');
  } else {
    assert.equal(catalog.upstream, 'v0.8.8');
    assert.equal(catalog.entries.length, 73);
    assert.equal(catalog.leaves.length, 62);
  }
  const all = options();
  assert.equal(new Set(all.map(e => e.name)).size, all.length);
  assert.equal(new Set(catalog.leaves.map(e => e.id)).size, catalog.leaves.length);
  // v0.8.9 forwards the shared names via the override and only its new names via its overlay.
  const compose = ['docker-compose.override.yml', ...(v089 ? ['docker-compose.librechat-v0.8.9.yml'] : [])]
    .map(f => fs.readFileSync(path.join(root, f), 'utf8')).join('\n');
  const example = fs.readFileSync(path.join(root, '.env.settings-visibility.example'), 'utf8');
  const v089Doc = fs.readFileSync(path.join(root, 'docs/settings-visibility-catalog-v0.8.9.md'), 'utf8');
  for (const option of all) {
    assert.match(option.id, /^[a-zA-Z][a-zA-Z0-9.]*$/);
    assert.ok(compose.includes(`${option.name}: "\${${option.name}:-}"`), option.name);
    if (v089) assert.ok(v089Doc.includes(`| ${option.name} | ${option.default} |`), option.name);
    else assert.ok(example.includes(`${option.name}=${option.default}`), option.name);
  }
  for (const e of catalog.entries) {
    assert.ok(catalog.tabs.includes(e.tab));
    assert.ok(catalog.sections.includes(`${e.tab}.${e.section}`));
  }
  for (const e of catalog.leaves) assert.ok(catalog.entries.some(p => p.id === e.parent));
});

test('defaults hide only approved entries and entire account/Langfuse surfaces', () => {
  const hidden = ['atCommand','modularChat','referenceSavedMemories','langfuseConnection','avatar','twoFactor','backupCodes','tokenCredits','autoRefill','deleteAccount','revokeKeys','deleteCache','clearChats'];
  if (v089) hidden.push('codeEnvironments','changeEmail','passkeys','slackWorkspaces','channelLinks','pullRequestAccount');
  const policy = createPolicy(configure({}), catalog.entries, catalog.leaves);
  for (const e of catalog.entries) assert.equal(policy.entry(e), !hidden.includes(e.id), e.id);
  const tabs = catalog.tabs.map(id => ({ id, sections:[] }));
  const registry = catalog.entries.filter(policy.entry);
  const result = policy.tabs(tabs, registry).filter(t => t.show({}));
  assert.ok(!result.some(t => ['account','langfuse'].includes(t.id)));
});

test('retired steering switch remains strictly validated without changing replacement setting', { skip: !v089 }, () => {
  assert.deepEqual(catalog.retired, [{ id: 'steerInterruptsByDefault', visible: true }]);
  assert.ok(!catalog.entries.some(e => e.id === 'steerInterruptsByDefault'));
  for (const value of ['true', 'false', '']) {
    const config = configure({ [envName('ITEM', 'steerInterruptsByDefault')]: value });
    assert.equal(config.items.duringRunDefaultAction, true);
  }
  assert.throws(() => configure({ [envName('ITEM', 'steerInterruptsByDefault')]: 'yes' }), /must be true or false/);
});

test('new harmless controls keep native gates and prompt synchronization defaults hidden independently', { skip: !v089 }, () => {
  for (const id of ['uiScale','showLia','unseenTabBadge','replyNotifications','replyNotificationSound','analyticsConsent']) {
    assert.equal(configure({}).items[id], true, id);
  }
  const config = configure({ [envName('ITEM', 'langfuseConnection')]: 'true' });
  for (const id of ['promptSync','syncPrompts','openPrompts']) {
    assert.equal(config.items[`langfuseConnection.${id}`], false);
  }
  for (const id of ['unseenTabBadge','replyNotifications','replyNotificationSound','analyticsConsent']) {
    assert.match(catalog.entries.find(e => e.id === id).nativeCondition, /ctx\./);
  }
});

for (const definition of options()) {
  test(`independent boolean validation: ${definition.name}`, () => {
    for (const value of ['true','false',true,false]) {
      const config = configure({ [definition.name]:value });
      const collection = config[{ TAB:'tabs', SECTION:'sections', ITEM:'items' }[definition.kind]];
      assert.equal(collection[definition.id], value === true || value === 'true');
    }
    assert.deepEqual(configure({ [definition.name]:'' }), configure({}));
    for (const value of ['TRUE','yes','0','1',' false ','maybe',null,0,1,[],{}]) {
      assert.throws(() => configure({ [definition.name]:value }), /must be true or false/);
    }
  });
}

test('typos fail closed, and minimal mode/language/role do not change policy configuration', () => {
  assert.throws(() => configure({ GOVCHAT_SETTINGS_ITEM_NONEXISTENT_VISIBLE:'false' }), /Unknown settings/);
  for (const mode of ['true','false']) for (const lang of ['nl','en','de','ar']) for (const role of ['ADMIN','USER','CUSTOM']) {
    assert.deepEqual(configure({ GOVCHAT_MINIMAL_UI:mode, LANG:lang, ROLE:role }), configure({}));
  }
});

test('each individual entry can be hidden without hiding its sibling entries', () => {
  const allVisible = Object.fromEntries(options().map(e => [e.name,'true']));
  for (const e of catalog.entries) {
    const policy = createPolicy(configure({ ...allVisible,[envName('ITEM',e.id)]:'false' }), catalog.entries, catalog.leaves);
    for (const sibling of catalog.entries) assert.equal(policy.entry(sibling), sibling.id !== e.id, `${e.id} / ${sibling.id}`);
  }
});

test('tab and section cascading, nested preference independence, and empty containers', () => {
  const allVisible = Object.fromEntries(options().map(e => [e.name,'true']));
  for (const e of options().filter(e => e.kind !== 'ITEM')) {
    const policy = createPolicy(configure({ ...allVisible,[e.name]:'false' }), catalog.entries, catalog.leaves);
    for (const entry of catalog.entries) assert.equal(policy.entry(entry), e.kind === 'TAB' ? entry.tab !== e.id : `${entry.tab}.${entry.section}` !== e.id);
  }
  for (const leaf of catalog.leaves) {
    const policy = createPolicy(configure({ ...allVisible,[envName('ITEM',leaf.id)]:'false' }), catalog.entries, catalog.leaves);
    assert.equal(policy.item(leaf.id), false);
    for (const sibling of catalog.leaves.filter(e => e.parent === leaf.parent && e.id !== leaf.id && !e.id.startsWith(`${leaf.id}.`))) {
      assert.equal(policy.item(sibling.id), true, `${leaf.id} / ${sibling.id}`);
    }
  }
  const empty = createPolicy(configure(Object.fromEntries(options().map(e => [e.name,'false']))), catalog.entries, catalog.leaves);
  assert.deepEqual(catalog.entries.filter(empty.entry), []);
  assert.equal(empty.tabs(catalog.tabs.map(id => ({ id,sections:[] })), []).filter(t=>t.show({})).length, 0);
});

test('native permission predicates are preserved for search, sections and tabs', () => {
  const policy = createPolicy(configure({}), catalog.entries, catalog.leaves);
  const input = [{ id:'general',sections:[{id:'admin'},{id:'appearance'}],show:ctx=>ctx.native }];
  const entries = [{id:'adminPanel',tab:'general',section:'admin',show:ctx=>ctx.admin}];
  const result = policy.tabs(input,entries);
  assert.deepEqual(result[0].sections,[{id:'admin'}]);
  assert.equal(result[0].show({ native:false,admin:true }),false);
  assert.equal(result[0].show({ native:true,admin:false }),false);
  assert.equal(result[0].show({ native:true,admin:true }),true);
  assert.deepEqual(input[0].sections,[{id:'admin'},{id:'appearance'}]);
});

test('conditional fork/delay leaves cannot leave empty sections or tabs', () => {
  const hiddenFork = { [envName('ITEM','forkSettings.rememberDefaultFork')]:'false', [envName('ITEM','forkSettings.splitAtTarget')]:'false' };
  const policy=createPolicy(configure(hiddenFork),catalog.entries,catalog.leaves);
  const fork=catalog.entries.find(e=>e.id==='forkSettings');
  assert.equal(policy.available(fork,{govchatRememberFork:false}),false);
  assert.equal(policy.available(fork,{govchatRememberFork:true}),true);
  const hiddenSend=createPolicy(configure({[envName('ITEM','autoSendText.enabled')]:'false'}),catalog.entries,catalog.leaves);
  const send=catalog.entries.find(e=>e.id==='autoSendText');
  assert.equal(hiddenSend.available(send,{govchatAutoSendText:-1}),false);
  assert.equal(hiddenSend.available(send,{govchatAutoSendText:3}),true);
});

test('visibility policy has no storage, backend, locale, DOM/CSS, or preference mutation side effects', () => {
  const policySource = createPolicy.toString();
  assert.doesNotMatch(policySource, /localStorage|fetch\(|memories\s*=|mutate\(|document\.|window\.|localize|display:|role\s*=/);
  const config = configure({});
  const before = JSON.stringify(config);
  const policy = createPolicy(config,catalog.entries,catalog.leaves);
  catalog.entries.forEach(policy.entry);
  assert.equal(JSON.stringify(config),before);
  const yaml = fs.readFileSync(path.join(root,'librechat.yaml'),'utf8');
  assert.match(yaml,/memory:\s+disabled: true/);
  assert.doesNotMatch(yaml,/langfuse:\s+enabled: false/);
  const startup = fs.readFileSync(path.join(root,'scripts/apply-branding.sh'),'utf8');
  assert.ok(startup.indexOf('node "$settings_script"') < startup.indexOf('CONFIG_PATH=$(node "$minimal_script")'));
});

// These tests are intentionally mandatory in the pinned image, not fake fixtures.
const imageAssets = process.env.GOVCHAT_SETTINGS_TEST_ASSETS || '/app/client/dist/assets';
if (fs.existsSync(imageAssets)) {
  const patch = require('../scripts/apply-settings-visibility');
  const files = fs.readdirSync(imageAssets).filter(f=>f.endsWith('.js')&&!f.startsWith('locale-'));
  const originals = files.map(f=>[f,fs.readFileSync(path.join(imageAssets,f),'utf8')]);
  test('real pinned registry exactly matches all catalog entries', () => {
    const source = originals.find(([,s])=>s.includes('id:`atCommand`'))[1];
    const output = patch.patchSettings(source,configure({}));
    assert.ok(output.includes('.filter(e=>__govchatSettings.entry(e))'));
    assert.ok(output.includes('[0]?.id??null'));
    assert.ok(output.includes('==null)return null'));
    assert.ok(output.includes('[__gcRemember,__gcAutoSend,'));
    const ast=patch.parse(output);
    // Verify AST attachment, not merely presence of a filter substring: a
    // same-offset insertion previously left the original registry unfiltered.
    let filtered=0;
    patch.walk(ast,n=>{
      if (n.type !== 'VariableDeclarator' || n.init?.type !== 'CallExpression') return;
      const initializer=output.slice(n.init.start,n.init.end);
      if (!initializer.includes('id:`atCommand`')) return;
      assert.ok(initializer.includes('.filter(e=>__govchatSettings.entry(e))'));
      assert.ok(!initializer.includes('__govchatSettings.tabs('));
      filtered++;
    });
    assert.equal(filtered,1);
    assert.throws(()=>patch.patchSettings(source.replace('id:`atCommand`','id:`newUpstreamSetting`'),configure({})), /declaration|catalog/);
    assert.throws(()=>patch.patchSettings(source.replace('com_nav_theme','com_nav_unknown_theme'),configure({})), /catalog metadata/);
  });
  test('real native preference slots ignore all saved values and all attempted writes', () => {
    const source = originals.find(([,s])=>s.includes('`atCommand`,!0')&&s.includes('atCommand:'))[1];
    const output = patch.patchPreferences(source);
    const ast = patch.parse(output);
    let tested = 0;
    const native = require('node:module').createRequire('/app/package.json')('recoil');
    patch.walk(ast,n=> {
      if (n.type !== 'Property' || !['atCommand','modularChat'].includes(patch.text(n.key))) return;
      const expression = output.slice(n.value.start,n.value.end);
      if (!expression.includes('get:()=>false') && !expression.includes('get:()=>()=>false')) return;
      const isFamily = n.value.callee.type === 'CallExpression';
      const factory = isFamily ? n.value.callee : n.value;
      const callee = output.slice(factory.callee.start,factory.callee.end);
      let writes=0;
      for (const saved of [true,false,null,undefined,'true','invalid']) {
        const slot = vm.runInNewContext(expression,{[callee]:isFamily ? x=>param=>({get:x.get(param),set:x.set(param)}) : x=>x,localStorage:{getItem:()=>saved,setItem:()=>{writes++}}});
        assert.equal(slot.get(),false);
        for (const value of [true,false,null]) { slot.set({},value); assert.equal(slot.get(),false); }
      }
      assert.equal(writes,0);
      // Exercise the actual shipped Recoil implementation, including resetting
      // and direct snapshot writes; a descriptor-only mock is not sufficient.
      const nativeSlot = vm.runInNewContext(expression, {
        [callee]: isFamily ? native.selectorFamily : native.selector,
        localStorage: { getItem:()=>{ throw new Error('Locked slot read saved storage'); }, setItem:()=>{ throw new Error('Locked slot wrote saved storage'); } },
      });
      let snapshot = native.snapshot_UNSTABLE();
      assert.equal(snapshot.getLoadable(nativeSlot).getValue(), false);
      for (const value of [true, false, null, undefined, 'true', new native.DefaultValue()]) {
        snapshot = snapshot.map(({set})=>set(nativeSlot, value));
        assert.equal(snapshot.getLoadable(nativeSlot).getValue(), false);
      }
      tested++;
    });
    assert.equal(tested,2);
    // v0.8.8 uses a plain selector, v0.8.9 a selector family: remove both anchors.
    assert.throws(()=>patch.patchPreferences(source.replace('key:`updateConversationSelector`','key:`unknownSelectorFamily`')
      .replace('key:`submissionKeysSelector`','key:`unknownSelector`')), /Cannot identify/);
    assert.throws(()=>patch.patchPreferences(source.replace('atCommand:','unknownCommand:')), /exactly two native preferences/);
  });
  test('ambiguous leaf fingerprints fail closed rather than choosing a match', () => {
    const leaf = catalog.leaves.find(e=>e.id==='codeEnvironments.fileWrite');
    assert.throws(()=>patch.patchLeaves('const rows=[{label:"com_ui_code_environment_file_write"},{label:"com_ui_code_environment_file_write"}];',[leaf]), /2 matches/);
    const pair = catalog.leaves.find(e=>e.id==='codeEnvironments.pair');
    const wrong = 'const x=R.jsx(Button,{type:"button",children:"com_ui_code_environment_pair"});';
    assert.equal(patch.patchLeaves(wrong,[pair]).matched.size,0);
    const share = catalog.leaves.find(e=>e.id==='agentApiKeys.adminShare');
    const sharePublic = catalog.leaves.find(e=>e.id==='agentApiKeys.adminSharePublic');
    const permissions = 'const rows=[{label:"com_ui_remote_agents_allow_share"},{label:"com_ui_remote_agents_allow_share_public"}];';
    const result = patch.patchLeaves(permissions,[share,sharePublic]);
    assert.deepEqual([...result.matched].sort(),[share.id,sharePublic.id].sort());
    assert.equal((result.source.match(/__govchatLeaf\("agentApiKeys.adminShare"\)/g)||[]).length,1);
    assert.equal((result.source.match(/__govchatLeaf\("agentApiKeys.adminSharePublic"\)/g)||[]).length,1);
  });
  test('every leaf has a structural match in real image chunks and resulting code parses', () => {
    const matched = new Set();
    for (const [,s] of originals) {
      const relevant=catalog.leaves.filter(e=>e.anchors.every(a=>s.includes(a)));
      if (!relevant.length) continue;
      const result = patch.patchLeaves(s,relevant);
      result.matched.forEach(id=>matched.add(id));
      patch.parse(result.source);
    }
    assert.deepEqual([...matched].sort(),catalog.leaves.map(e=>e.id).sort());
  });
} else {
  test('real image contracts require pinned LibreChat image', { skip:'Run in pinned LibreChat image for mandatory native bundle tests' },()=>{});
}

test('injected JSON literals cannot close a script or end a line', () => {
  const { jsLiteral } = require('../scripts/apply-settings-visibility');
  const value = { a: '</script><!--', b: 'x\u2028y\u2029z', c: true };
  const literal = jsLiteral(value);
  assert.doesNotMatch(literal, /[<>\/\u2028\u2029]/);
  assert.deepEqual(JSON.parse(vm.runInNewContext(`JSON.stringify(${literal})`)), value);
});
