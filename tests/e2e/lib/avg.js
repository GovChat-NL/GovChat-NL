'use strict';
/**
 * AVG-verzoek door de hele keten: een nieuwe testgebruiker voert een gesprek
 * en gebruikt de rondleiding, daarna exporteert en verwijdert de beheerder
 * via het beheerpaneel alles van die gebruiker. De test controleert dat de
 * export de gegevens bevat en dat er na verwijdering niets van de
 * testgebruiker over is: niet in de chat, niet in de apps en niet bij inloggen.
 * Zie docs/avg-verzoeken.md.
 */
const { randomBytes, randomUUID } = require('node:crypto');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createClient } = require('./librechat');

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Lijst en inhoud van een ZIP-bestand, met Python uit de standaardbibliotheek. */
function readZip(buffer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-avg-zip-'));
  try {
    const file = path.join(dir, 'export.zip');
    fs.writeFileSync(file, buffer);
    const script = 'import json,sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nprint(json.dumps({n:z.read(n).decode("utf-8","replace") for n in z.namelist()}))';
    const result = spawnSync('python3', ['-I', '-c', script, file], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(`ZIP niet leesbaar: ${String(result.stderr).slice(0, 200)}`);
    return JSON.parse(result.stdout);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function createAdmin(adminUrl) {
  let cookie = '';
  async function call(route, body) {
    const response = await fetch(`${adminUrl}${route}`, body === undefined
      ? { headers: { cookie } }
      : { method: 'POST', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return response;
  }
  async function json(route, body) {
    const response = await call(route, body);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`${route} gaf status ${response.status}: ${data.error || ''}`);
    return data;
  }
  return {
    async login(password) {
      const response = await fetch(`${adminUrl}/login`, {
        method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ password }).toString(),
      });
      const set = response.headers.get('set-cookie') || '';
      const match = /session=([^;]+)/.exec(set);
      if (!match) throw new Error(`Aanmelden bij het beheerpaneel mislukt (status ${response.status})`);
      cookie = `session=${match[1]}`;
    },
    call,
    json,
    async job(id) {
      for (let i = 0; i < 240; i += 1) {
        const job = await json(`/api/admin/privacy/jobs/${id}`);
        if (job.status !== 'bezig') return job;
        await sleep(1000);
      }
      throw new Error('Het verzoek was na vier minuten nog niet klaar');
    },
  };
}

/**
 * Voert het AVG-verzoek uit en geeft een lijst controles terug.
 * `stub` stuurt het nepmodel aan; `env` is de omgeving van de teststack.
 */
async function runAvg({ baseUrl, adminUrl, env, stub }) {
  const checks = [];
  const check = (name, ok, detail = '') => { checks.push({ check: name, ok: Boolean(ok), detail }); return Boolean(ok); };
  const email = `avg-${randomBytes(4).toString('hex')}@example.test`;
  const password = `Avg!${randomBytes(9).toString('hex')}`;
  const marker = `AVG-${randomUUID()}`;
  try {
    // 1. Een nieuwe gebruiker met een gesprek en voortgang in de rondleiding.
    let registered = 0;
    for (const field of ['confirm_password', 'confirmPassword']) {
      const response = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
        body: JSON.stringify({ name: 'AVG Testgebruiker', email, password, [field]: password }),
      });
      registered = response.status;
      if (response.ok) break;
    }
    if (!check('Testgebruiker registreren', registered >= 200 && registered < 300, `status ${registered}`)) return checks;
    const client = createClient({ baseUrl });
    await client.login(email, password);
    await stub('/__e2e/script', { match: marker, steps: [{ text: 'Genoteerd.' }], asides: [{ contains: 'title for the conversation', text: 'AVG-test' }] });
    const chat = await client.chat({ text: `Onthoud dit voor de AVG-test [${marker}]` });
    if (!check('Gesprek van de testgebruiker', chat.completed && chat.conversationId, chat.completed ? '' : 'geen volledig antwoord')) return checks;
    const tour = await fetch(`${baseUrl}/govchat-api/tour-progress`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT, authorization: client.authorization() },
      body: JSON.stringify({ seen: ['welkom'] }),
    });
    check('Voortgang in de rondleiding opgeslagen', tour.ok, `status ${tour.status}`);

    // 2. De beheerder zoekt de gebruiker op.
    const admin = createAdmin(adminUrl);
    await admin.login(env.GOVCHAT_ADMIN_PASSWORD);
    let worker = null;
    for (let i = 0; i < 60 && !worker?.active; i += 1) {
      worker = (await admin.json('/api/admin/privacy/status')).worker;
      if (!worker.active) await sleep(2000);
    }
    if (!check('Werker govchat-retention actief voor AVG-verzoeken', worker?.active, JSON.stringify(worker))) return checks;
    const { users } = await admin.json('/api/admin/privacy/search', { query: email });
    if (!check('Gebruiker gevonden op e-mailadres', users.length === 1 && users[0].email === email, `${users.length} gevonden`)) return checks;
    const userId = users[0].id;
    const before = await admin.json('/api/admin/privacy/overview', { userId });
    const chatCount = (model) => (before.chat.find((item) => item.model === model) || {}).count || 0;
    check('Overzicht telt gesprek en berichten', chatCount('Conversation') >= 1 && chatCount('Message') >= 2, JSON.stringify(before.chat));
    check('Overzicht telt de rondleiding', (before.apps.find((item) => item.id === 'rondleiding') || {}).count === 1, JSON.stringify(before.apps));

    // 3. Inzage: export maken en downloaden.
    const { job: exportJob } = await admin.json('/api/admin/privacy/export', { userId });
    const exported = await admin.job(exportJob);
    if (check('Export gemaakt', exported.status === 'klaar', exported.error || '')) {
      const download = await admin.call(`/api/admin/privacy/jobs/${exportJob}/download`);
      const files = readZip(Buffer.from(await download.arrayBuffer()));
      const names = Object.keys(files);
      check('Export bevat account, gesprek en rondleiding', names.includes('chat/account.json') && names.includes('chat/Message.json') && names.includes('apps/rondleiding/voortgang.json'), names.join(', '));
      check('Export bevat het bericht van de gebruiker', files['chat/Message.json'].includes(marker));
      check('Export bevat het gesprek als leesbare tekst', names.some((name) => name.startsWith('chat/gesprekken/') && files[name].includes(marker)));
      check('Export bevat geen wachtwoord of sessiegeheim', !files['chat/account.json'].includes('"password"') && !Object.values(files).some((text) => text.includes('refreshTokenHash')));
    }

    // 4. Verwijderen, en controleren dat er niets over is.
    const { job: deleteJob } = await admin.json('/api/admin/privacy/delete', { userId, confirm: email });
    const deleted = await admin.job(deleteJob);
    check('Verwijderen meldt een volledige controle', deleted.status === 'klaar' && deleted.complete === true, JSON.stringify({ chat: deleted.chat?.remaining, apps: deleted.appsLeft, steps: (deleted.chat?.steps || []).filter((step) => !step.ok) }));
    const again = await admin.json('/api/admin/privacy/search', { query: email });
    check('Gebruiker niet meer te vinden', again.users.length === 0, `${again.users.length} gevonden`);
    const after = await admin.json('/api/admin/privacy/overview', { userId });
    check('Niets meer in de chat', after.user === null && after.chat.length === 0 && after.storage.length === 0, JSON.stringify(after.chat));
    check('Niets meer in de apps', after.apps.every((item) => item.count === 0), JSON.stringify(after.apps));
    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'user-agent': USER_AGENT },
      body: JSON.stringify({ email, password }),
    });
    check('Inloggen met het verwijderde account lukt niet', login.status !== 200, `status ${login.status}`);
    const audit = await admin.json('/api/admin/audit?limit=50');
    check('Export en verwijdering staan in het wijzigingslogboek', ['AVG-inzage', 'AVG-verwijdering'].every((event) => audit.entries.some((entry) => entry.event === event)));
    check('Logboek noemt het e-mailadres niet', !JSON.stringify(audit.entries).includes(email));
  } catch (error) {
    check('AVG-verzoek uitgevoerd', false, error.message);
  }
  return checks;
}

module.exports = { readZip, runAvg };
