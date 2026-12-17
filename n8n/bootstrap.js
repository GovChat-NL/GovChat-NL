#!/usr/bin/env node
'use strict';

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const N8N_URL = 'http://n8n:5678';
const WORKFLOWS_DIR = '/workspace/agents/n8n/workflows';
const MARKER_FILE = '/home/node/.n8n/.govchat-seeded-v6';
// The API key of the Beleidskompas workflow-sync; the admin reads it from the n8n-data volume.
const SYNC_KEY_FILE = '/home/node/.n8n/govchat-workflow-sync.key';
const SYNC_KEY_LABEL = 'govchat-workflow-sync';
const SYNC_KEY_SCOPES = ['workflow:list', 'workflow:read', 'workflow:create', 'workflow:update', 'workflow:activate', 'workflow:delete'];

function runN8n(args) {
  execFileSync('n8n', args, { stdio: 'inherit' });
}

async function waitForSettings(maxRetries = 30, delayMs = 2000) {
  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetch(`${N8N_URL}/rest/settings`);
      if (response.ok) return response.json();
    } catch {
      // n8n may need time to finish booting.
    }
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw new Error('n8n /rest/settings bleef onbereikbaar tijdens owner bootstrap');
}

async function loginCheck(email, password) {
  const response = await fetch(`${N8N_URL}/rest/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ emailOrLdapLoginId: email, password }),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`n8n owner-login check mislukt voor ${email} (status ${response.status}): ${body}`);
  }
}

async function setupOwner(email, password, firstName, lastName) {
  const response = await fetch(`${N8N_URL}/rest/owner/setup`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, firstName, lastName, password }),
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`n8n owner setup mislukt (status ${response.status}): ${body}`);
  }

  const settings = await waitForSettings();
  if (Boolean(settings?.data?.userManagement?.showSetupOnFirstLoad)) {
    throw new Error('Owner setup leek gelukt, maar n8n geeft nog steeds setup-scherm terug');
  }
}

async function ensureOwner() {
  const email = String(process.env.N8N_OWNER_EMAIL || '').trim();
  const password = String(process.env.N8N_OWNER_PASSWORD || '');
  const firstName = String(process.env.N8N_OWNER_FIRST_NAME || 'GovChat').trim();
  const lastName = String(process.env.N8N_OWNER_LAST_NAME || 'Admin').trim();
  const enforceOwner = String(process.env.N8N_OWNER_ENFORCE || 'true').trim().toLowerCase() === 'true';

  if (!email || !password) {
    console.log('[bootstrap] N8N owner bootstrap overgeslagen (N8N_OWNER_EMAIL/N8N_OWNER_PASSWORD leeg)');
    return;
  }

  const settings = await waitForSettings();
  const showSetup = Boolean(settings?.data?.userManagement?.showSetupOnFirstLoad);
  if (showSetup) {
    await setupOwner(email, password, firstName, lastName);
  } else {
    try {
      await loginCheck(email, password);
    } catch (error) {
      if (!enforceOwner) throw error;
      console.log(`[bootstrap] Bestaande owner komt niet overeen met .env credentials; reset user-management en provision owner opnieuw`);
      runN8n(['user-management:reset']);
      await setupOwner(email, password, firstName, lastName);
    }
  }

  await loginCheck(email, password);
  console.log(`[bootstrap] N8N owner-login check geslaagd voor ${email}`);
}

function importLiteLLMCredential() {
  const apiKey = String(process.env.LITELLM_API_KEY || '');
  const baseUrl = String(process.env.LITELLM_URL || '').replace(/\/$/, '');
  if (!apiKey) throw new Error("LITELLM_API_KEY ontbreekt; kan n8n credential niet bootstrap'en");
  if (!baseUrl) throw new Error("LITELLM_URL ontbreekt; kan n8n credential niet bootstrap'en");

  const credentialPath = '/tmp/litellm-openai-credential.json';
  fs.writeFileSync(
    credentialPath,
    JSON.stringify([
      {
        id: '00000000-0000-4000-8000-000000000111',
        name: 'LiteLLM API',
        type: 'openAiApi',
        data: { apiKey, url: `${baseUrl}/v1` },
      },
    ]),
    { mode: 0o600 },
  );
  runN8n([`import:credentials`, `--input=${credentialPath}`]);
}

function listWorkflowFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const entryPath = path.join(dir, entry.name);
    if (entry.isDirectory()) return listWorkflowFiles(entryPath);
    return entry.isFile() && entry.name.toLowerCase().endsWith('.json') ? [entryPath] : [];
  });
}

function discoverWorkflows(workflowsDir = WORKFLOWS_DIR) {
  if (!fs.existsSync(workflowsDir)) throw new Error(`Workflow directory ontbreekt: ${workflowsDir}`);

  const files = listWorkflowFiles(workflowsDir)
    .map((fullPath) => path.relative(workflowsDir, fullPath))
    .sort((a, b) => a.localeCompare(b));

  if (!files.length) throw new Error(`Geen workflow-JSON-bestanden gevonden in ${workflowsDir}`);

  const ids = new Set();
  return files.map((file) => {
    const fullPath = path.join(workflowsDir, file);
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
    } catch (error) {
      throw new Error(`Ongeldige workflow-JSON in ${file}: ${error.message}`);
    }

    const workflows = Array.isArray(parsed) ? parsed : [parsed];
    if (!workflows.length || workflows.some((workflow) => !workflow || !Array.isArray(workflow.nodes))) {
      throw new Error(`${file} bevat geen geldige n8n workflow(s) met een nodes-array`);
    }

    for (const workflow of workflows) {
      const id = String(workflow.id || '').trim();
      if (!id) throw new Error(`Workflow in ${file} mist een stabiele id`);
      if (ids.has(id)) throw new Error(`Dubbele workflow-id "${id}" aangetroffen in ${file}`);
      ids.add(id);
    }

    return { file, fullPath, ids: workflows.map((workflow) => String(workflow.id).trim()) };
  });
}

function importVerifyAndPublish(workflows) {
  const force = String(process.env.AGENTS_BOOTSTRAP_FORCE || 'false').trim().toLowerCase() === 'true';
  if (!force && fs.existsSync(MARKER_FILE)) {
    console.log('[bootstrap] Skip import/publish (already seeded; set AGENTS_BOOTSTRAP_FORCE=true to force)');
    return;
  }

  console.log(`[bootstrap] Import/publish ${workflows.length} workflowbestand(en) (force=${force})`);
  for (const workflow of workflows) {
    console.log(`[bootstrap] Import ${workflow.file}`);
    runN8n([`import:workflow`, `--input=${workflow.fullPath}`]);
  }

  let exportIndex = 0;
  for (const workflow of workflows) {
    for (const id of workflow.ids) {
      const verificationPath = `/tmp/verify-workflow-${exportIndex++}.json`;
      runN8n([`export:workflow`, `--id=${id}`, `--output=${verificationPath}`]);
    }
  }

  for (const workflow of workflows) {
    for (const id of workflow.ids) runN8n([`publish:workflow`, `--id=${id}`]);
  }

  fs.mkdirSync(path.dirname(MARKER_FILE), { recursive: true });
  fs.writeFileSync(MARKER_FILE, new Date().toISOString(), 'utf8');
  console.log('[bootstrap] Workflow import/publish geverifieerd');
}

/** Makes an API key for the workflow-sync, unless the saved one still works. */
async function ensureSyncKey() {
  const email = String(process.env.N8N_OWNER_EMAIL || '').trim();
  const password = String(process.env.N8N_OWNER_PASSWORD || '');
  if (!email || !password) return;
  await waitForSettings(); // n8n may still be busy after the import and publish.
  if (fs.existsSync(SYNC_KEY_FILE)) {
    const key = fs.readFileSync(SYNC_KEY_FILE, 'utf8').trim();
    if ((await fetch(`${N8N_URL}/api/v1/workflows?limit=1`, { headers: { 'X-N8N-API-KEY': key } })).ok) {
      console.log('[bootstrap] API-sleutel voor de workflow-sync werkt');
      return;
    }
  }
  const login = await fetch(`${N8N_URL}/rest/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ emailOrLdapLoginId: email, password }),
  });
  if (!login.ok) throw new Error(`login (status ${login.status})`);
  const cookie = login.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const rest = async (method, route, body) => {
    const response = await fetch(`${N8N_URL}/rest${route}`, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    if (!response.ok) throw new Error(`${method} /rest${route} (status ${response.status}): ${await response.text()}`);
    return (await response.json()).data;
  };
  // n8n shows a key only when it is made, so an old key with this label is replaced.
  for (const old of (await rest('GET', '/api-keys?take=250')).items) {
    if (old.label === SYNC_KEY_LABEL) await rest('DELETE', `/api-keys/${old.id}`);
  }
  const created = await rest('POST', '/api-keys', { label: SYNC_KEY_LABEL, scopes: SYNC_KEY_SCOPES, expiresAt: null });
  fs.writeFileSync(SYNC_KEY_FILE, created.rawApiKey, { mode: 0o600 });
  console.log('[bootstrap] API-sleutel voor de workflow-sync aangemaakt');
}

async function main() {
  const workflows = discoverWorkflows();
  console.log(`[bootstrap] Ontdekte workflows: ${workflows.map((workflow) => workflow.file).join(', ')}`);
  console.log('[bootstrap] Controleer n8n owner setup...');
  await ensureOwner();
  importLiteLLMCredential();
  importVerifyAndPublish(workflows);
  // Without the key the sync stays off; the rest of the stack works.
  await ensureSyncKey().catch((error) => console.warn(`[bootstrap] Geen API-sleutel voor de workflow-sync: ${error.message}${error.cause ? ` (${error.cause.code || error.cause.message})` : ''}`));
}

module.exports = { discoverWorkflows };

if (require.main === module) {
  main().catch((error) => {
    console.error('[bootstrap] Fout:', error);
    process.exitCode = 1;
  });
}
