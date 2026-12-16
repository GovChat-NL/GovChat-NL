'use strict';
// Kosten en tokens per dag en model uit LiteLLM, voor het overzicht Gebruik.
//
// Gebruikt een aparte sleutel met alleen leesrechten op de beheergegevens van
// LiteLLM (rol proxy_admin_viewer), uit GOVCHAT_USAGE_LITELLM_KEY. De migratie
// 20261218-gebruik-kostensleutel maakt die aan. Zonder sleutel toont het
// overzicht geen kosten; de rest werkt gewoon. Zie docs/inzicht-gebruik.md.
const MAX_PAGES = 20;

function createLitellmSpend({ env = process.env, fetcher = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  const key = String(env.GOVCHAT_USAGE_LITELLM_KEY || '').trim();
  const base = String(env.LITELLM_URL || 'http://litellm:4000').trim().replace(/\/+$/, '');
  async function page(from, to, number) {
    const url = new URL(`${base}/user/daily/activity`);
    for (const [name, value] of Object.entries({ start_date: from, end_date: to, page: String(number), page_size: '1000' })) url.searchParams.set(name, value);
    let response;
    try { response = await fetcher(url, { headers: { authorization: `Bearer ${key}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) }); }
    catch (cause) { const error = new Error('LiteLLM is niet bereikbaar'); error.code = 'UNAVAILABLE'; error.cause = cause; throw error; }
    if (!response.ok) { const error = new Error('LiteLLM weigerde het verzoek'); error.code = 'REFUSED'; error.status = response.status; throw error; }
    const body = await response.json().catch(() => null);
    if (!body || !Array.isArray(body.results)) { const error = new Error('Onverwacht antwoord van LiteLLM'); error.code = 'INVALID'; throw error; }
    return body;
  }
  async function daily({ from, to }) {
    if (!key) { const error = new Error('Geen sleutel voor de kosten'); error.code = 'NOT_CONFIGURED'; throw error; }
    const days = [];
    for (let number = 1; number <= MAX_PAGES; number++) {
      const body = await page(from, to, number);
      days.push(...body.results);
      const pages = Number(body.metadata?.total_pages) || 1;
      if (number >= pages || !body.results.length) break;
    }
    return days;
  }
  return { configured: Boolean(key), daily };
}

module.exports = { createLitellmSpend };
