"use strict";

// KVK Handelsregister. Standaard alleen de gratis Open Dataset Basis Bedrijfsgegevens (opendata.kvk.nl):
// op KVK-nummer de rechtsvorm, of de onderneming actief is, de postcoderegio, de SBI-activiteiten en een
// eventuele insolventie. Die dataset bevat geen namen en geen eenmanszaken, dus geen persoonsgegevens.
// Zoeken op naam en het basisprofiel kunnen alleen met een eigen, betaalde sleutel van de organisatie
// (KVK_API_KEY). Ook dan geeft de tool geen eigenaar en, bij een eenmanszaak, geen straat of huisnummer.
// Zie docs/kvk-handelsregister.md.
const { ToolError, invalid, text } = require("./utility-common");
const { object, string, baseUrl, clean, integerOf, plainTerms, createSourceRequest, createConnectionStatus, hostOf } = require("./utility-external");

const DEFAULT_OPEN_BASE = "https://opendata.kvk.nl";
const OPEN_PATH = "/api/v1/hvds/basisbedrijfsgegevens/kvknummer/";
const DEFAULT_API_BASE = "https://api.kvk.nl";
const KEY_REQUEST_URL = "https://developers.kvk.nl/";
const REGISTER_URL = "https://www.kvk.nl/zoeken/?source=all&q=";
const SOURCE_OPEN = "KVK Open Dataset Basis Bedrijfsgegevens";
const SOURCE_API = "KVK API (Zoeken en Basisprofiel)";
const NOTICE = "Gegevens uit het Handelsregister van de KVK. Dit is een momentopname en geen gewaarmerkt uittreksel. Gebruik de gegevens alleen voor het doel van je vraag; een eenmanszaak hoort bij een persoon.";
const ACTIONS = Object.freeze(["bedrijf", "zoeken", "profiel"]);
const KVK = /^\d{8}$/;
const OPEN_TTL_MS = 24 * 60 * 60 * 1000;
const RECHTSVORMEN = Object.freeze({ BV: "besloten vennootschap", NV: "naamloze vennootschap", VOF: "vennootschap onder firma", CV: "commanditaire vennootschap",
  STICHTING: "stichting", VERENIGING: "vereniging", COOP: "coöperatie", OWM: "onderlinge waarborgmaatschappij", MAATSCHAP: "maatschap" });
const INSOLVENTIE = Object.freeze({ FAIL: "faillissement", SSAN: "surseance van betaling", SURS: "surseance van betaling", WSNP: "schuldsanering" });

function kvkNumber(value) {
  const number = text(String(value ?? ""), "kvk_nummer", 20).replace(/[\s.]/g, "");
  if (!KVK.test(number)) invalid("kvk_nummer moet een KVK-nummer van acht cijfers zijn");
  return number;
}

function eenmanszaak(value) { return /eenmanszaak/i.test(value || ""); }

function createKvkService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const apiKey = string(env.KVK_API_KEY);
  let openBase = null;
  let apiBase = null;
  let configurationError = null;
  try {
    openBase = baseUrl(env.KVK_OPEN_DATA_BASE_URL, DEFAULT_OPEN_BASE, "KVK_OPEN_DATA_BASE_URL");
    apiBase = baseUrl(env.KVK_API_BASE_URL, DEFAULT_API_BASE, "KVK_API_BASE_URL");
  } catch (error) { configurationError = error.message; }
  const open = createSourceRequest({ label: "De open dataset van de KVK", fetchImpl, now, cacheTtlMs: OPEN_TTL_MS });
  const api = createSourceRequest({ label: "De KVK API", fetchImpl, now, cacheTtlMs: 60 * 60 * 1000 });
  const connection = createConnectionStatus({ now, describe: () => ({ key_required: false, key_optional: true, key_configured: Boolean(apiKey), key_request_url: KEY_REQUEST_URL,
    api_host: hostOf(openBase), extra_host: apiKey ? hostOf(apiBase) : null, configuration_error: configurationError }) });

  function requireConfigured() {
    if (configurationError) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de KVK is niet goed ingesteld. Meld dit aan een beheerder.", 503);
  }
  function requireKey() {
    if (!apiKey) throw new ToolError("SOURCE_NOT_CONFIGURED", "Zoeken op naam en het volledige profiel vragen een eigen KVK-sleutel van de organisatie, en die is niet ingesteld. Vraag de gebruiker om het KVK-nummer en gebruik de actie bedrijf.", 503);
  }
  function envelope(extra, fetchedAt, sourceName) {
    return { ok: true, tool: "kvk", ...extra, notice: NOTICE, bron: { naam: sourceName, licentie: sourceName === SOURCE_OPEN ? "Open data (KVK, high-value dataset)" : "KVK API onder de voorwaarden van de organisatie" }, fetched_at: fetchedAt };
  }

  async function bedrijf(body) {
    const number = kvkNumber(body.kvk_nummer);
    const result = await open.request(`${openBase}${OPEN_PATH}${number}`, { ttl: OPEN_TTL_MS, notFound: "Dit KVK-nummer staat niet in de open dataset. De open dataset bevat alleen rechtspersonen en geen eenmanszaken; controleer het nummer." });
    const data = result.data;
    if (!object(data)) throw new ToolError("SOURCE_INVALID_RESPONSE", "De open dataset van de KVK gaf een onverwacht antwoord", 502);
    const code = string(data.rechtsvormCode).toUpperCase();
    const start = string(data.datumAanvang);
    const activities = (Array.isArray(data.activiteiten) ? data.activiteiten : []).filter(object).map((item) => ({
      sbi_code: string(String(item.sbiCode ?? "")).slice(0, 6) || null,
      soort: /hoofd/i.test(string(item.soortActiviteit)) ? "hoofdactiviteit" : "nevenactiviteit",
    })).filter((item) => item.sbi_code).slice(0, 20);
    const insolvency = string(data.insolventieCode).toUpperCase();
    return envelope({ action: "bedrijf", bedrijf: {
      kvk_nummer: number,
      rechtsvorm: code ? (RECHTSVORMEN[code] ? `${RECHTSVORMEN[code]} (${code})` : code) : null,
      actief: data.actief === "J" ? true : data.actief === "N" ? false : null,
      datum_aanvang: /^\d{8}$/.test(start) && !/^0+$/.test(start) ? `${start.slice(0, 4)}-${start.slice(4, 6)}-${start.slice(6, 8)}` : null,
      // De bron geeft de regio als getal (bijvoorbeeld 56) of als tekst.
      postcoderegio: /^\d{1,2}$/.test(String(data.postcodeRegio ?? "")) ? String(data.postcodeRegio).padStart(2, "0") : null,
      activiteiten: activities,
      bijzondere_situatie: insolvency ? (INSOLVENTIE[insolvency] || insolvency) : null,
      register_url: REGISTER_URL + number,
    }, toelichting: "De open dataset bevat geen naam en geen adres. De postcoderegio zijn de eerste twee cijfers van de postcode van het bezoekadres. SBI-codes zijn de standaard bedrijfsindeling van het CBS." }, result.fetched_at, SOURCE_OPEN);
  }

  async function zoeken(body, settings) {
    requireKey();
    const name = plainTerms(body.naam, "naam", 120);
    const limit = Math.min(integerOf(body.limiet, "limiet", { min: 1, max: 25, fallback: settings.max_results }), settings.max_results);
    const url = new URL(`${apiBase}/api/v2/zoeken`);
    url.searchParams.set("naam", name);
    if (body.plaats !== undefined) url.searchParams.set("plaats", plainTerms(body.plaats, "plaats", 80));
    url.searchParams.set("resultatenPerPagina", String(Math.max(limit, 10)));
    const result = await api.request(url.href, { headers: { apikey: apiKey } });
    const list = result.data?.resultaten;
    if (!object(result.data) || (list !== undefined && !Array.isArray(list))) throw new ToolError("SOURCE_INVALID_RESPONSE", "De KVK API gaf een onverwacht antwoord", 502);
    const items = (list || []).filter(object).map((item) => ({
      kvk_nummer: KVK.test(string(item.kvkNummer)) ? string(item.kvkNummer) : null,
      naam: clean(item.naam, 200), soort: clean(item.type, 40),
      plaats: clean(item.adres?.binnenlandsAdres?.plaats, 80),
      vestigingsnummer: /^\d{12}$/.test(string(item.vestigingsnummer)) ? string(item.vestigingsnummer) : null,
    })).filter((item) => item.kvk_nummer && item.naam);
    return envelope({ action: "zoeken", zoekopdracht: { naam: name }, aantal: Math.min(items.length, limit), resultaten: items.slice(0, limit),
      totaal_bij_bron: Number.isSafeInteger(result.data.totaal) ? result.data.totaal : null, meer_beschikbaar: items.length > limit || (Number.isSafeInteger(result.data.totaal) && result.data.totaal > limit) },
    result.fetched_at, SOURCE_API);
  }

  async function profiel(body) {
    requireKey();
    const number = kvkNumber(body.kvk_nummer);
    const result = await api.request(`${apiBase}/api/v1/basisprofielen/${number}`, { headers: { apikey: apiKey }, notFound: "Dit KVK-nummer is niet gevonden in het Handelsregister" });
    const data = result.data;
    if (!object(data)) throw new ToolError("SOURCE_INVALID_RESPONSE", "De KVK API gaf een onverwacht antwoord", 502);
    const embedded = object(data._embedded) ? data._embedded : {};
    const owner = object(embedded.eigenaar) ? embedded.eigenaar : {};
    const form = clean(owner.uitgebreideRechtsvorm, 120) || clean(owner.rechtsvorm, 120);
    const hq = object(embedded.hoofdvestiging) ? embedded.hoofdvestiging : {};
    const addresses = (Array.isArray(hq.adressen) ? hq.adressen : []).filter(object);
    const visit = addresses.find((item) => /bezoek/i.test(string(item.type))) || addresses[0];
    // Bij een eenmanszaak is het adres vaak het woonadres: dan alleen de plaats.
    const address = visit ? (eenmanszaak(form) ? { plaats: clean(visit.plaats, 80) } : { adres: clean(visit.volledigAdres, 200), postcode: clean(visit.postcode, 10), plaats: clean(visit.plaats, 80) }) : null;
    const tradeNames = (Array.isArray(data.handelsnamen) ? data.handelsnamen : []).map((item) => clean(object(item) ? item.naam : item, 200)).filter(Boolean).slice(0, 10);
    const activities = (Array.isArray(data.sbiActiviteiten) ? data.sbiActiviteiten : []).filter(object).map((item) => ({
      sbi_code: clean(item.sbiCode, 6), omschrijving: clean(item.sbiOmschrijving, 200), hoofdactiviteit: item.indHoofdactiviteit === "Ja" })).filter((item) => item.sbi_code).slice(0, 20);
    return envelope({ action: "profiel", bedrijf: {
      kvk_nummer: number, naam: clean(data.naam, 200), handelsnamen: tradeNames, rechtsvorm: form,
      datum_inschrijving: /^\d{8}$/.test(string(data.formeleRegistratiedatum)) ? `${data.formeleRegistratiedatum.slice(0, 4)}-${data.formeleRegistratiedatum.slice(4, 6)}-${data.formeleRegistratiedatum.slice(6, 8)}` : null,
      werkzame_personen: Number.isSafeInteger(data.totaalWerkzamePersonen) ? data.totaalWerkzamePersonen : null,
      activiteiten: activities, hoofdvestiging: address, register_url: REGISTER_URL + number,
    }, ...(eenmanszaak(form) ? { let_op: "Dit is een eenmanszaak. De naam kan die van een persoon zijn; straat en huisnummer worden daarom niet getoond." } : {}) }, result.fetched_at, SOURCE_API);
  }

  async function run(body, settings) {
    if (!ACTIONS.includes(body.action)) invalid(`action moet een van deze zijn: ${ACTIONS.join(", ")}`);
    requireConfigured();
    if (body.action === "bedrijf") return bedrijf(body);
    if (body.action === "zoeken") return zoeken(body, settings);
    return profiel(body);
  }

  // De open dataset staat maar één verzoek per minuut per server toe.
  async function test() {
    return connection.test(async () => {
      requireConfigured();
      if (apiKey) {
        const url = new URL(`${apiBase}/api/v2/zoeken`);
        url.searchParams.set("naam", "Kamer van Koophandel");
        url.searchParams.set("resultatenPerPagina", "1");
        await api.request(url.href, { headers: { apikey: apiKey }, ttl: 0 });
      } else {
        // Een vast, openbaar nummer van een beursgenoteerde NV; een 404 bewijst ook dat de bron bereikbaar is.
        try { await open.request(`${openBase}${OPEN_PATH}17001910`, { ttl: 0 }); }
        catch (error) { if (error.code !== "NOT_FOUND") throw error; }
      }
    });
  }

  return { run, status: connection.status, test };
}

async function kvkTool(body, config, service) {
  if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de KVK is niet beschikbaar", 503);
  return service.run(body, config.koppelingen.kvk);
}

module.exports = { createKvkService, kvkTool, kvkNumber, ACTIONS, NOTICE };
