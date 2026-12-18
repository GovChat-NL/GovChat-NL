"use strict";

// Ruimtelijke plannen (oud recht): welke bestemmingsplannen en andere Wro-plannen gelden op een adres, en
// welke bestemming, functieaanduiding en maatvoering daar volgens het plan geldt. Via de Ruimtelijke Plannen
// API v4 van het DSO (de bron achter ruimtelijkeplannen.nl). Sinds de Omgevingswet zijn deze plannen het
// tijdelijke deel van het omgevingsplan. De Omgevingslokettool geeft per locatie alleen een lijst documenten;
// deze tool geeft ook de bestemming. De API-sleutel komt alleen uit de omgeving. Zie docs/ruimtelijke-plannen.md.
const { ToolError, invalid, text } = require("./utility-common");
const { object, string, date, baseUrl, safeLink, clean, integerOf, createSourceRequest, geocode, locationNote, rdPoint, createConnectionStatus, hostOf, DEFAULT_GEOCODER_BASE } = require("./utility-external");

const DEFAULT_API_BASE = "https://ruimte.omgevingswet.overheid.nl/ruimtelijke-plannen/api/opvragen/v4";
const VIEWER_URL = "https://www.ruimtelijkeplannen.nl/viewer/view?planidn=";
const RULES_ON_MAP_URL = "https://omgevingswet.overheid.nl/regels-op-de-kaart";
const KEY_REQUEST_URL = "https://developer.omgevingswet.overheid.nl/formulieren/api-key-aanvragen-0/";
const SOURCE_NAME = "Ruimtelijke Plannen API v4 (DSO, ruimtelijkeplannen.nl)";
const NOTICE = "Dit is een samenvatting van wat het plan op deze plek aangeeft, geen juridisch advies en geen vergunningcheck. De planregels zelf bepalen wat mag; open het plan via de link. Sinds de Omgevingswet kunnen ook regels in het nieuwe deel van het omgevingsplan gelden.";
const ACTIONS = Object.freeze(["locatie", "plan"]);
const PLAN_ID = /^NL\.IMRO\.[A-Za-z0-9._-]{4,80}$/;
const PLAN_TYPES = Object.freeze(["bestemmingsplan", "inpassingsplan", "wijzigingsplan", "uitwerkingsplan", "beheersverordening", "omgevingsvergunning", "voorbereidingsbesluit", "structuurvisie", "aanwijzingsbesluit", "reactieve aanwijzing", "provinciale verordening", "gerechtelijke uitspraak", "tijdelijke ontheffing buitenplans"]);
const DETAIL_TYPES = Object.freeze(["bestemmingsplan", "inpassingsplan", "wijzigingsplan", "uitwerkingsplan", "beheersverordening"]);
const CRS = "epsg:28992";
const PAGE_SIZE = 50;

function planIdOf(value) {
  const id = text(value, "id", 100);
  if (!PLAN_ID.test(id)) invalid("id moet een plan-ID uit een eerder resultaat zijn, zoals NL.IMRO.0935.bpVoorbeeld-VG01");
  return id;
}

function summarizePlan(plan) {
  if (!object(plan) || !PLAN_ID.test(string(plan.id))) return null;
  const authority = object(plan.beleidsmatigVerantwoordelijkeOverheid) ? plan.beleidsmatigVerantwoordelijkeOverheid : {};
  const status = object(plan.planstatusInfo) ? plan.planstatusInfo : {};
  const dossier = object(plan.dossier) ? plan.dossier : {};
  return {
    id: plan.id, naam: clean(plan.naam, 300), soort: clean(plan.type, 80),
    overheid: clean(authority.naam, 150), planstatus: clean(status.planstatus, 80), planstatus_datum: date(status.datum),
    dossierstatus: clean(dossier.status, 120), parapluplan: plan.isParapluplan === true,
    url: VIEWER_URL + encodeURIComponent(plan.id),
  };
}

function textLinks(value) {
  return (Array.isArray(value) ? value : [value]).map(safeLink).filter(Boolean).slice(0, 3);
}

function createRuimtelijkePlannenService({ env = process.env, fetchImpl = globalThis.fetch, now = () => Date.now() } = {}) {
  const apiKey = string(env.RUIMTELIJKE_PLANNEN_API_KEY);
  let apiBase = null;
  let geocoderBase = null;
  let configurationError = null;
  try {
    apiBase = baseUrl(env.RUIMTELIJKE_PLANNEN_API_BASE_URL, DEFAULT_API_BASE, "RUIMTELIJKE_PLANNEN_API_BASE_URL");
    geocoderBase = baseUrl(env.KOPPELINGEN_GEOCODER_URL, DEFAULT_GEOCODER_BASE, "KOPPELINGEN_GEOCODER_URL");
  } catch (error) { configurationError = error.message; }
  const source = createSourceRequest({ label: "De Ruimtelijke Plannen API", fetchImpl, now, cacheTtlMs: 30 * 60 * 1000 });
  const pdok = createSourceRequest({ label: "De PDOK Locatieserver", fetchImpl, now });
  const connection = createConnectionStatus({ now, describe: () => ({ key_required: true, key_configured: Boolean(apiKey), key_request_url: KEY_REQUEST_URL, api_host: hostOf(apiBase), configuration_error: configurationError }) });

  function requireConfigured() {
    if (configurationError) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de Ruimtelijke Plannen API is niet goed ingesteld. Meld dit aan een beheerder.", 503);
    if (!apiKey) throw new ToolError("SOURCE_NOT_CONFIGURED", "Er is nog geen API-sleutel voor de Ruimtelijke Plannen API ingesteld. Meld dit aan een beheerder; de tool kan nu niets opzoeken.", 503);
  }
  function api(path, { body, query = {}, notFound } = {}) {
    const url = new URL(apiBase + path);
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value));
    const headers = { "x-api-key": apiKey };
    if (body !== undefined) Object.assign(headers, { "Content-Type": "application/json", "Content-Crs": CRS });
    return source.request(url.href, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body), notFound });
  }
  function envelope(extra, fetchedAt) {
    return { ok: true, tool: "ruimtelijke_plannen", ...extra, notice: NOTICE, bron: { naam: SOURCE_NAME, licentie: "CC0 (ruimtelijkeplannen.nl)", regels_op_de_kaart: RULES_ON_MAP_URL }, fetched_at: fetchedAt };
  }

  // Objecten van één soort in een plan op een punt; een soort die het plan niet heeft, is geen fout.
  async function objectsAt(planId, kind, point) {
    try {
      const result = await api(`/plannen/${encodeURIComponent(planId)}/${kind}/_zoek`, { body: { _geo: { intersects: point } }, query: { pageSize: PAGE_SIZE } });
      const list = result.data?._embedded?.[kind];
      return Array.isArray(list) ? list.filter(object) : [];
    } catch (error) {
      if (error.code === "NOT_FOUND" || error.code === "SOURCE_REJECTED_REQUEST") return [];
      throw error;
    }
  }

  async function details(plan, point) {
    const [areas, functions, measures] = await Promise.all([
      objectsAt(plan.id, "bestemmingsvlakken", point), objectsAt(plan.id, "functieaanduidingen", point), objectsAt(plan.id, "maatvoeringen", point)]);
    const result = { ...plan };
    result.bestemmingen = areas.map((item) => ({ naam: clean(item.naam, 200), soort: clean(item.type, 40), hoofdgroep: clean(item.bestemmingshoofdgroep, 120),
      artikel: clean(String(item.artikelnummer ?? ""), 20), planregels: textLinks(item.verwijzingNaarTekst) })).filter((item) => item.naam).slice(0, 20);
    const named = functions.map((item) => clean(item.naam, 200)).filter(Boolean);
    if (named.length) result.functieaanduidingen = [...new Set(named)].slice(0, 20);
    const sizes = measures.flatMap((item) => (Array.isArray(item.omvang) ? item.omvang : []).filter(object).map((entry) => ({ naam: clean(entry.naam, 120), waarde: clean(String(entry.waarde ?? ""), 40) })))
      .filter((item) => item.naam && item.waarde);
    if (sizes.length) result.maatvoering = sizes.slice(0, 20);
    return result;
  }

  async function locatie(body, settings) {
    let place;
    if (body.adres !== undefined) {
      if (body.x !== undefined || body.y !== undefined) invalid("Geef een adres of RD-coördinaten, niet allebei");
      if (!settings.address_lookup) throw new ToolError("ADDRESS_LOOKUP_DISABLED", "Zoeken op adres is door de beheerder uitgezet. Vraag de gebruiker om RD-coördinaten (x en y).", 403);
      place = await geocode(pdok.request, geocoderBase, body.adres);
    } else place = { ...rdPoint(body.x, body.y), weergavenaam: null, soort: "coordinaat", gemeente: null, provincie: null };
    const { x, y } = rdPoint(place.x, place.y);
    const limit = Math.min(integerOf(body.limiet, "limiet", { min: 1, max: 25, fallback: settings.max_results }), settings.max_results);
    let type = null;
    if (body.soort !== undefined) {
      type = String(body.soort).trim().toLowerCase();
      if (!PLAN_TYPES.includes(type)) invalid(`soort moet een van deze zijn: ${PLAN_TYPES.join(", ")}`);
    }
    const point = { type: "Point", coordinates: [x, y] };
    const query = { pageSize: PAGE_SIZE, ...(type ? { planType: type } : {}) };
    const result = await api("/plannen/_zoek", { body: { _geo: { intersects: point } }, query });
    const list = result.data?._embedded?.plannen;
    if (!object(result.data) || (list !== undefined && !Array.isArray(list))) throw new ToolError("SOURCE_INVALID_RESPONSE", "De Ruimtelijke Plannen API gaf een onverwacht antwoord", 502);
    const plans = (list || []).map(summarizePlan).filter(Boolean);
    // Geldende plannen eerst: vastgesteld of onherroepelijk boven ontwerp en voorontwerp, nieuwste eerst.
    const rank = (plan) => (/ontwerp/i.test(plan.planstatus || "") ? 1 : 0) + (plan.parapluplan ? 0.5 : 0);
    plans.sort((a, b) => rank(a) - rank(b) || String(b.planstatus_datum || "").localeCompare(String(a.planstatus_datum || "")));
    const shown = plans.slice(0, limit);
    // Bestemming alleen voor de geldende bestemmingsplannen en vergelijkbare plannen (hooguit drie verzoeken per plan).
    const detailed = [];
    let detailCount = 0;
    for (const plan of shown) {
      if (detailCount < 5 && DETAIL_TYPES.includes((plan.soort || "").toLowerCase()) && !/ontwerp/i.test(plan.planstatus || "")) {
        detailCount++;
        detailed.push(await details(plan, point));
      } else detailed.push(plan);
    }
    return envelope({ action: "locatie",
      locatie: { gevonden_als: place.weergavenaam, soort: place.soort, gemeente: place.gemeente, provincie: place.provincie, rd: { x, y }, ...locationNote(place) },
      aantal: shown.length, plannen: detailed, meer_beschikbaar: plans.length > limit,
      ...(plans.length ? {} : { hint: "Op deze plek is geen ruimtelijk plan gevonden. Kijk met de Omgevingslokettool of in Regels op de kaart naar het omgevingsplan." }) }, result.fetched_at);
  }

  async function plan(body) {
    const id = planIdOf(body.id);
    const result = await api(`/plannen/${encodeURIComponent(id)}`, { notFound: "Dit plan is niet gevonden in de Ruimtelijke Plannen API" });
    const summary = summarizePlan(result.data);
    if (!summary) throw new ToolError("SOURCE_INVALID_RESPONSE", "De Ruimtelijke Plannen API gaf een onverwacht antwoord", 502);
    const documents = textLinks(result.data.verwijzingNaarTekst);
    return envelope({ action: "plan", plan: { ...summary, ...(documents.length ? { teksten: documents } : {}) } }, result.fetched_at);
  }

  async function run(body, settings) {
    if (!ACTIONS.includes(body.action)) invalid(`action moet een van deze zijn: ${ACTIONS.join(", ")}`);
    requireConfigured();
    return body.action === "locatie" ? locatie(body, settings) : plan(body);
  }

  async function test() {
    return connection.test(async () => {
      requireConfigured();
      source.clear();
      // Een punt in Amersfoort (midden van het RD-stelsel), alleen om sleutel en verbinding te controleren.
      await api("/plannen/_zoek", { body: { _geo: { intersects: { type: "Point", coordinates: [155000, 463000] } } }, query: { pageSize: 1 } });
    });
  }

  return { run, status: connection.status, test };
}

async function ruimtelijkePlannenTool(body, config, service) {
  if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "De koppeling met de Ruimtelijke Plannen API is niet beschikbaar", 503);
  return service.run(body, config.koppelingen.ruimtelijke_plannen);
}

module.exports = { createRuimtelijkePlannenService, ruimtelijkePlannenTool, summarizePlan, planIdOf, ACTIONS, NOTICE };
