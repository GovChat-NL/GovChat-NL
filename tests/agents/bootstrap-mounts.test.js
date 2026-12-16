'use strict';

// n8n-bootstrap ziet alleen de bestanden die docker-compose.yml mount. Deze test bouwt die
// bestandsboom na en laadt de bootstrap erin, zodat een ontbrekende mount niet pas bij uitrol opvalt.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '../..');

function bootstrapMounts() {
  const compose = fs.readFileSync(path.join(root, 'docker-compose.yml'), 'utf8');
  const service = compose.match(/^ {2}n8n-bootstrap:\n([\s\S]*?)(?=^ {2}\S)/m);
  assert.ok(service, 'service n8n-bootstrap ontbreekt in docker-compose.yml');
  return [...service[1].matchAll(/^ {6}- \.\/([^:\s]+\.js):(\/[^:\s]+\.js):ro$/gm)].map((match) => ({ source: match[1], target: match[2] }));
}

test('n8n-bootstrap mount alle scripts die de workflowmigratie laadt', (t) => {
  const mounts = bootstrapMounts();
  assert.ok(mounts.some((mount) => mount.target === '/bootstrap/bootstrap.js'));
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-bootstrap-mounts-'));
  t.after(() => fs.rmSync(tree, { recursive: true, force: true }));
  for (const { source, target } of mounts) {
    const destination = path.join(tree, target);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(path.join(root, source), destination);
  }
  const workflow = path.join(root, 'agents/n8n/workflows/algemeen/orchestrator-litellm.json');
  // Los proces met de nagebouwde boom als enige bron: de repository zelf mag geen ontbrekend bestand aanvullen.
  const script = `
    const fs = require('node:fs');
    require(${JSON.stringify(path.join(tree, 'bootstrap/bootstrap.js'))});
    const { applyInternalWorkflows } = require(${JSON.stringify(path.join(tree, 'scripts/internal-orchestrator-workflow.js'))});
    const data = JSON.parse(fs.readFileSync(${JSON.stringify(workflow)}, 'utf8'));
    applyInternalWorkflows(data[0]);
    process.stdout.write('ok');`;
  let output;
  try {
    output = execFileSync(process.execPath, ['-e', script], { cwd: tree, encoding: 'utf8', env: { PATH: process.env.PATH }, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (error) {
    const missing = String(error.stderr || '').match(/Cannot find module '([^']+)'/);
    assert.fail(missing ? `n8n-bootstrap mist een mount voor ${missing[1]}` : String(error.stderr || error.message).slice(0, 600));
  }
  assert.equal(output, 'ok');
});
