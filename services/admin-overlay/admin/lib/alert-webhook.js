'use strict';
// Melding naar een webhook (bijvoorbeeld Teams, Slack, Mattermost of een
// eigen koppeling). Het adres komt alleen uit de omgeving
// (GOVCHAT_ALERT_WEBHOOK_URL). Het bericht is JSON met een veld "text" dat de
// meeste chatdiensten direct tonen, plus de losse velden voor een eigen
// koppeling.
function webhookSettings(env = process.env) {
  const raw = String(env.GOVCHAT_ALERT_WEBHOOK_URL || '').trim();
  if (!raw) return { configured: false };
  let url;
  try { url = new URL(raw); } catch { return { configured: false, problem: 'GOVCHAT_ALERT_WEBHOOK_URL is geen geldig adres' }; }
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return { configured: false, problem: 'GOVCHAT_ALERT_WEBHOOK_URL moet met https:// beginnen en geen gebruikersnaam bevatten' };
  return { configured: true, url: url.href, host: url.host, secure: url.protocol === 'https:' };
}

function payload(item) {
  return {
    text: `[GovChat ${item.severity}] ${item.title}\n${item.text}`,
    bron: 'GovChat Admin', niveau: item.severity, signaal: item.rule, titel: item.title, tekst: item.text, tijd: item.at,
  };
}

async function sendWebhook(settings, item, { fetcher = globalThis.fetch, timeoutMs = 10_000 } = {}) {
  if (!settings.configured) throw new Error(settings.problem || 'Geen webhook ingesteld');
  let response;
  try {
    response = await fetcher(settings.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload(item)), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) { throw new Error(`De webhook is niet bereikbaar (${error.cause?.code || error.name || 'fout'})`); }
  if (!response.ok) throw new Error(`De webhook antwoordde met status ${response.status}`);
  return { status: response.status };
}

module.exports = { webhookSettings, payload, sendWebhook };
