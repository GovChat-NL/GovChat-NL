'use strict';
// Meldingen: een signaal dat afgaat, komt in de geschiedenis op de pagina
// Signalering en gaat (als meldingen aan staan en het niveau hoog genoeg is)
// per mail en naar de webhook. Naar de SIEM gaat elke melding, los van het
// niveau. Hetzelfde signaal geeft binnen de rustperiode geen tweede melding.
//
// De geschiedenis staat in ${DATA_DIR}/private/alerts.jsonl (rechten 0600) en
// bevat alleen wat er in de melding stond: geen inhoud van gesprekken.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { SEVERITIES } = require('./alert-settings');

const FILENAME = 'alerts.jsonl';
const MAX_ENTRIES = 1000;
const RANK = Object.freeze(Object.fromEntries(SEVERITIES.map((name, index) => [name, index])));
const oneLine = value => String(value ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();

function createAlerts({ dataDir, settings, mail = null, webhook = null, siem = null, now = () => Date.now(), logger = console }) {
  const directory = path.resolve(dataDir, 'private');
  const file = path.join(directory, FILENAME);
  let entries = null;
  function read() {
    if (entries) return entries;
    try {
      entries = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => { try { return JSON.parse(line); } catch { return null; } }).filter(Boolean);
    } catch { entries = []; }
    return entries;
  }
  function append(entry) {
    const list = read();
    list.push(entry);
    try {
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      if (list.length > MAX_ENTRIES * 1.2) {
        entries = list.slice(-MAX_ENTRIES);
        const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
        fs.writeFileSync(temporary, entries.map(item => JSON.stringify(item)).join('\n') + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
        fs.renameSync(temporary, file);
      } else fs.appendFileSync(file, JSON.stringify(entry) + '\n', { encoding: 'utf8', mode: 0o600 });
    } catch (error) { logger.error?.(`[meldingen] Kon melding niet bewaren: ${error.code || error.message}`); }
  }
  function update(entry) {
    // Afleverstatus bijwerken: herschrijf alleen als het bestand klein genoeg is.
    try {
      const temporary = path.join(directory, `.${FILENAME}-${crypto.randomUUID()}.tmp`);
      fs.writeFileSync(temporary, read().map(item => JSON.stringify(item)).join('\n') + '\n', { encoding: 'utf8', mode: 0o600, flag: 'wx' });
      fs.renameSync(temporary, file);
    } catch (error) { logger.error?.(`[meldingen] Kon afleverstatus niet bewaren: ${error.code || error.message}`); }
    return entry;
  }

  function channels() {
    const values = settings.values();
    return {
      mail: mail ? { configured: mail.configured(), recipients: values.recipients.length, problem: mail.problem?.() || '' } : { configured: false },
      webhook: webhook ? { configured: webhook.configured(), host: webhook.host?.() || '', problem: webhook.problem?.() || '' } : { configured: false },
      siem: siem ? siem.status() : { configured: false },
    };
  }

  async function deliver(entry, { force = false } = {}) {
    const values = settings.values();
    const wanted = force || (values.enabled && RANK[entry.severity] >= RANK[values.minSeverity]);
    const delivered = {};
    const tasks = [];
    if (siem) delivered.siem = siem.alert(entry) ? 'verstuurd' : (siem.status().configured ? 'uit' : 'niet ingesteld');
    if (!wanted) { delivered.mail = values.enabled ? 'onder het niveau' : 'uit'; delivered.webhook = delivered.mail; }
    else {
      if (mail?.configured() && values.recipients.length) {
        tasks.push(mail.send({ to: values.recipients, subject: `[GovChat ${entry.severity}] ${entry.title}`, text: mailText(entry) })
          .then(() => { delivered.mail = 'verstuurd'; }, error => { delivered.mail = `mislukt: ${oneLine(error.message).slice(0, 160)}`; }));
      } else delivered.mail = mail?.configured() ? 'geen ontvangers' : 'niet ingesteld';
      if (webhook?.configured()) {
        tasks.push(webhook.send(entry).then(() => { delivered.webhook = 'verstuurd'; }, error => { delivered.webhook = `mislukt: ${oneLine(error.message).slice(0, 160)}`; }));
      } else delivered.webhook = 'niet ingesteld';
    }
    await Promise.all(tasks);
    return delivered;
  }

  function mailText(entry) {
    const at = new Date(entry.at).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam', dateStyle: 'long', timeStyle: 'short' });
    return [
      entry.title, '', entry.text, '',
      `Niveau: ${entry.severity}`, `Signaal: ${entry.rule}`, `Tijd: ${at}`, '',
      'Bekijk de pagina Signalering in GovChat Admin voor de achtergrond.',
      'Deze melding is automatisch verstuurd. Instellingen wijzig je op dezelfde pagina.',
    ].join('\n');
  }

  /**
   * Een signaal gaat af. `key` onderscheidt gevallen van hetzelfde signaal
   * (zoals een datum of een land). Met `once` komt dezelfde rule+key maar één
   * keer, anders niet vaker dan eens per rustperiode.
   */
  async function raise({ rule, key = '', severity = 'waarschuwing', title, text, once = false }) {
    if (!SEVERITIES.includes(severity)) severity = 'waarschuwing';
    const values = settings.values();
    const at = now();
    const cutoff = at - values.cooldownMinutes * 60_000;
    const earlier = read().filter(item => item.rule === rule && item.key === String(key) && !item.test);
    if (earlier.some(item => once || Date.parse(item.at) >= cutoff)) return null;
    const entry = { id: crypto.randomBytes(6).toString('hex'), at: new Date(at).toISOString(), rule: oneLine(rule).slice(0, 60), key: String(key).slice(0, 80), severity, title: oneLine(title).slice(0, 160), text: oneLine(text).slice(0, 600), delivered: {} };
    append(entry);
    try { entry.delivered = await deliver(entry); } catch (error) { entry.delivered = { fout: oneLine(error.message).slice(0, 160) }; }
    update(entry);
    return entry;
  }

  /** Testmelding via alle ingestelde kanalen, ook als meldingen uit staan. */
  async function test(actor = '') {
    const entry = { id: crypto.randomBytes(6).toString('hex'), at: new Date(now()).toISOString(), rule: 'test', key: '', severity: 'info', test: true, title: 'Testmelding uit GovChat Admin', text: `Een beheerder${actor ? ` (${oneLine(actor).slice(0, 80)})` : ''} heeft een testmelding verstuurd. Komt deze aan, dan werkt dit kanaal.`, delivered: {} };
    append(entry);
    entry.delivered = await deliver(entry, { force: true });
    update(entry);
    return entry;
  }

  function history(limit = 50) {
    const size = Math.max(1, Math.min(MAX_ENTRIES, Number(limit) || 50));
    return read().slice(-size).reverse();
  }
  return { raise, test, history, channels, file };
}

module.exports = { FILENAME, createAlerts };
