'use strict';
// Leeftijd van sleutels en tokens. Het paneel ziet de sleutels die het zelf
// gebruikt (zie docker-compose.yml) en onthoudt per sleutel alleen een korte
// vingerafdruk (HMAC met een geheime, willekeurige waarde van deze installatie)
// en de datum waarop het die vingerafdruk voor het eerst zag. Verandert de
// sleutel, dan begint de leeftijd opnieuw. De sleutel zelf komt nooit op
// schijf, in het logboek of op het scherm.
//
// De leeftijd telt vanaf het moment dat het paneel de sleutel voor het eerst
// zag, niet vanaf het moment dat hij bij de aanbieder is gemaakt. Een
// vervaldatum bij de aanbieder geef je zelf op (GOVCHAT_SECRET_EXPIRY).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const FILENAME = 'secret-ages.json';
const DAY = 86_400_000;

// [variabele, waarvoor]. Alleen sleutels die het beheerpaneel zelf krijgt.
const SECRETS = Object.freeze([
  ['ADMIN_PASSWORD', 'Wachtwoord van het beheerpaneel'],
  ['GOVCHAT_ADMIN_OIDC_CLIENT_SECRET', 'Aanmelden via de identiteitsprovider'],
  ['JWT_SECRET', 'Sessies van LibreChat'],
  ['JWT_REFRESH_SECRET', 'Sessies van LibreChat (vernieuwen)'],
  ['LITELLM_API_KEY', 'Taalmodellen via LiteLLM'],
  ['GOVCHAT_USAGE_LITELLM_KEY', 'Kosten uit LiteLLM (alleen lezen)'],
  ['VERTALER_LITELLM_API_KEY', 'Vertaler'],
  ['TRANSCRIPTIE_LITELLM_API_KEY', 'Transcriptie'],
  ['ANONIMISEREN_LITELLM_API_KEY', 'Anonimiseren'],
  ['ANONIMISEREN_SERVICE_TOKEN', 'Detectieservice van Anonimiseren'],
  ['ALT_TEKSTEN_LITELLM_API_KEY', 'Alt-teksten'],
  ['VERGELIJKEN_LITELLM_API_KEY', 'Vergelijken'],
  ['CRAWLER_INTERNAL_TOKEN', 'Interne routes van het beheerpaneel'],
  ['API_PROXY_TOKEN', 'Interne API-proxy'],
  ['CRAWLER_N8N_WEBHOOK_TOKEN', 'Crawlerrun starten'],
  ['VERSIMPELAAR_WEBHOOK_TOKEN', 'Versimpelaar'],
  ['VERSIMPELAAR_MCP_TOKEN', 'Versimpelaar als tool'],
  ['IMAGE_JOBS_WEBHOOK_TOKEN', 'Afbeeldingen maken'],
  ['VECTOR_SYNC_API_TOKEN', 'Vectordatabases synchroniseren'],
  ['GOVCHAT_METRICS_TOKEN', 'Metrics voor de monitoring'],
  ['WETTEN_INDEX_QDRANT_API_KEY', 'Index van wetten (Qdrant)'],
  ['CBS_STATLINE_QDRANT_API_KEY', 'CBS-index (Qdrant)'],
  ['OMGEVINGSLOKET_API_KEY', 'Omgevingsloket'],
  ['GOVCHAT_SMTP_PASSWORD', 'Mailserver voor meldingen'],
]);
const LABELS = new Map(SECRETS);

function dayOf(ms) { return new Date(ms).toISOString().slice(0, 10); }

function createSecretAges({ dataDir, env = process.env, now = () => Date.now() }) {
  const directory = path.resolve(dataDir, 'private');
  const file = path.join(directory, FILENAME);
  let state = null;
  function read() {
    try {
      const stored = JSON.parse(fs.readFileSync(file, { encoding: 'utf8', flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));
      if (stored?.version === 1 && /^[0-9a-f]{64}$/.test(stored.salt) && stored.secrets && typeof stored.secrets === 'object') return stored;
    } catch { /* nieuw of onleesbaar: opnieuw beginnen */ }
    return { version: 1, salt: crypto.randomBytes(32).toString('hex'), secrets: {} };
  }
  function write() {
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, `${JSON.stringify(state, null, 2)}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, file);
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  const fingerprint = value => crypto.createHmac('sha256', Buffer.from(state.salt, 'hex')).update(String(value)).digest('hex').slice(0, 24);

  /** Vergelijkt de huidige sleutels met wat het paneel eerder zag. */
  function refresh() {
    state = state || read();
    let changed = false;
    const at = now();
    for (const [name] of SECRETS) {
      const value = String(env[name] || '');
      if (!value) { if (state.secrets[name]) { delete state.secrets[name]; changed = true; } continue; }
      const fp = fingerprint(value);
      const known = state.secrets[name];
      if (!known || known.fp !== fp) { state.secrets[name] = { fp, firstSeen: new Date(at).toISOString(), ...(known ? { replaced: new Date(at).toISOString() } : {}) }; changed = true; }
    }
    if (changed) { try { write(); } catch (error) { console.error(`[sleutels] Kon leeftijden niet bewaren: ${error.code || error.message}`); } }
    return changed;
  }

  /** Lijst voor het scherm: geen waarden, alleen naam, leeftijd en vervaldatum. */
  function list({ maxAgeDays = 365, warnDays = 30, expiry = {} } = {}) {
    if (!state) refresh();
    const at = now();
    const names = [...new Set([...SECRETS.map(([name]) => name), ...Object.keys(expiry)])];
    const rows = [];
    for (const name of names) {
      const known = state.secrets[name];
      const present = Boolean(known) || Boolean(String(env[name] || ''));
      const expires = expiry[name] || '';
      if (!present && !expires) continue;
      const firstSeen = known?.firstSeen || '';
      const ageDays = firstSeen ? Math.floor((at - Date.parse(firstSeen)) / DAY) : null;
      const daysLeft = expires ? Math.floor((Date.parse(`${expires}T00:00:00Z`) - Date.parse(`${dayOf(at)}T00:00:00Z`)) / DAY) : null;
      let state_ = 'ok', detail = '';
      if (daysLeft !== null && daysLeft < 0) { state_ = 'ernstig'; detail = `Verlopen op ${expires}`; }
      else if (daysLeft !== null && daysLeft <= warnDays) { state_ = 'waarschuwing'; detail = daysLeft === 0 ? 'Verloopt vandaag' : `Verloopt over ${daysLeft} ${daysLeft === 1 ? 'dag' : 'dagen'}`; }
      else if (maxAgeDays > 0 && ageDays !== null && ageDays > maxAgeDays) { state_ = 'waarschuwing'; detail = `Al ${ageDays} dagen niet vervangen (grens ${maxAgeDays})`; }
      rows.push({
        name, label: LABELS.get(name) || 'Eigen sleutel (alleen vervaldatum)', tracked: LABELS.has(name), present: Boolean(known),
        firstSeen, ageDays, expires, daysLeft, state: state_, detail,
      });
    }
    const rank = { ernstig: 0, waarschuwing: 1, ok: 2 };
    return rows.sort((a, b) => rank[a.state] - rank[b.state] || (a.daysLeft ?? 1e9) - (b.daysLeft ?? 1e9) || (b.ageDays ?? 0) - (a.ageDays ?? 0) || a.name.localeCompare(b.name));
  }
  return { refresh, list, file };
}

module.exports = { SECRETS, FILENAME, createSecretAges };
