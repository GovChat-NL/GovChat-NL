"use strict";

// Inhoud van de pagina Beveiliging: aanmeldingen, gevoelige wijzigingen en een
// controle van de instellingen. Alles komt uit het wijzigingslogboek en de
// instellingen van de server; deze module slaat zelf niets op.

const { isPrivateAddress } = require("./client-address");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

// Wijzigingen die de werking of de beveiliging van GovChat-NL direct raken.
const SENSITIVE = Object.freeze([
  ["/api/orchestrator/prompt", "Masterprompt van de assistent"],
  ["/api/orchestrator/models", "Modelkeuze"],
  ["/api/orchestrator/name", "Naam van de assistent"],
  ["/api/orchestrator/tools", "Hulpmiddelen van de assistent"],
  ["/api/orchestrator/config", "Instellingen van de assistent"],
  ["/api/admin/app-access", "Toegang tot apps"],
  ["/api/config/apps", "Apps en startscherm"],
  ["/api/admin/accounts", "Beheerders en rollen"],
  ["/api/admin/security", "Beveiligingsinstellingen"],
  ["/api/admin/alerts", "Instellingen voor signalering"],
  ["/api/admin/metrics", "Metrics voor de monitoring"],
  ["/api/admin/setup", "Onderdeel bewust op de standaard gelaten"],
  ["/api/admin/anonimiseren/settings", "Instellingen van Anonimiseren"],
  ["/api/admin/alt-teksten/settings", "Instellingen van Alt-teksten"],
  ["/api/admin/vergelijken/settings", "Instellingen van Vergelijken"],
  ["/api/admin/transcriptie/settings", "Instellingen van Transcriptie"],
  ["/api/admin/vertaler/settings", "Instellingen van de Vertaler"],
  ["/api/crawler/config", "Bronnen van de overheidscrawler"],
  ["/api/beleidskompas/publish", "Beleidskompas gepubliceerd"],
  ["/api/beleidskompas/rollback", "Beleidskompas teruggezet"],
  ["/api/admin/manual/publish", "Handleiding gepubliceerd"],
].map(Object.freeze));

function sensitiveLabel(route) {
  const clean = String(route || "").split("?")[0];
  const match = SENSITIVE.find(([prefix]) => clean === prefix || clean.startsWith(prefix + "/"));
  return match ? match[1] : "";
}

function time(entry) {
  const value = Date.parse(entry?.at || "");
  return Number.isFinite(value) ? value : NaN;
}

/**
 * Aanmeldingen uit het logboek. `entries` is het hele logboek, oudste eerst.
 * Een "nieuw adres" is een geslaagde aanmelding van een adres dat in de
 * `lookbackDays` daarvoor niet in een geslaagde aanmelding voorkwam.
 */
function loginSummary(entries, { now = Date.now(), lookbackDays = 90, place = () => "" } = {}) {
  const counts = { day: { gelukt: 0, mislukt: 0 }, week: { gelukt: 0, mislukt: 0 }, month: { gelukt: 0, mislukt: 0 } };
  const known = new Map(); // adres → laatst gezien bij een geslaagde aanmelding
  const newAddresses = [];
  const failuresPerHour = new Array(24).fill(0);
  const failedAddresses = new Map();
  const recent = [];
  let lastSuccess = null;
  let lastFailure = null;
  for (const entry of entries) {
    const at = time(entry);
    if (!Number.isFinite(at)) continue;
    const age = now - at;
    const ok = entry.event === "aanmelding";
    const failed = entry.event === "mislukte aanmelding";
    if (!ok && !failed) continue;
    const key = ok ? "gelukt" : "mislukt";
    if (age <= DAY) counts.day[key] += 1;
    if (age <= 7 * DAY) counts.week[key] += 1;
    if (age <= 30 * DAY) counts.month[key] += 1;
    if (failed && age <= DAY && age >= 0) failuresPerHour[23 - Math.min(23, Math.floor(age / HOUR))] += 1;
    if (failed && age <= 7 * DAY && entry.ip) {
      const row = failedAddresses.get(entry.ip) || { ip: entry.ip, count: 0, last: entry.at };
      row.count += 1; row.last = entry.at;
      failedAddresses.set(entry.ip, row);
    }
    if (ok) {
      lastSuccess = entry;
      if (entry.ip) {
        const previous = known.get(entry.ip);
        const isNew = previous === undefined || at - previous > lookbackDays * DAY;
        if (isNew && age <= 30 * DAY && known.size + newAddresses.length > 0) {
          newAddresses.push({ at: entry.at, actor: entry.actor || "", ip: entry.ip, place: place(entry.ip), intern: isPrivateAddress(entry.ip) });
        }
        known.set(entry.ip, at);
      }
    } else {
      lastFailure = entry;
    }
    if (age <= 7 * DAY) recent.push({ at: entry.at, event: entry.event, actor: entry.actor || "", ip: entry.ip || "", route: entry.route || "", status: entry.status || 0 });
  }
  return {
    counts,
    failuresPerHour,
    newAddresses: newAddresses.reverse().slice(0, 20),
    topFailedAddresses: [...failedAddresses.values()].sort((a, b) => b.count - a.count).slice(0, 10)
      .map(row => ({ ...row, place: place(row.ip), intern: isPrivateAddress(row.ip) })),
    recent: recent.reverse().slice(0, 50),
    lastSuccess: lastSuccess ? { at: lastSuccess.at, actor: lastSuccess.actor || "" } : null,
    lastFailure: lastFailure ? { at: lastFailure.at } : null,
  };
}

/** Gevoelige wijzigingen in de laatste `days` dagen, nieuwste eerst. */
function sensitiveChanges(entries, { now = Date.now(), days = 30 } = {}) {
  const out = [];
  for (const entry of entries) {
    if (entry.event !== "wijziging" && entry.event !== "sessie beëindigd" && entry.event !== "AVG-verwijdering") continue;
    const at = time(entry);
    if (!Number.isFinite(at) || now - at > days * DAY) continue;
    const label = entry.event === "sessie beëindigd" ? "Sessie van een beheerder beëindigd"
      : entry.event === "AVG-verwijdering" ? "Gegevens verwijderd voor een AVG-verzoek"
      : sensitiveLabel(entry.route);
    if (!label) continue;
    out.push({ at: entry.at, label, actor: entry.actor || "", method: entry.method || "", status: entry.status || 0, ok: entry.status >= 200 && entry.status < 400 });
  }
  return out.reverse().slice(0, 100);
}

// ── Controle van de instellingen ───────────────────────────────────

const TOKENS = Object.freeze([
  ["CRAWLER_INTERNAL_TOKEN", "Interne routes van het beheerpaneel", true],
  ["VERSIMPELAAR_WEBHOOK_TOKEN", "Versimpelaar", false],
  ["CRAWLER_N8N_WEBHOOK_TOKEN", "Crawlerrun starten", false],
  ["IMAGE_JOBS_WEBHOOK_TOKEN", "Afbeeldingen maken", false],
  ["VECTOR_SYNC_API_TOKEN", "Vectordatabases synchroniseren", false],
  ["GOVCHAT_METRICS_TOKEN", "Metrics voor de monitoring", false],
]);
const MIN_TOKEN = 32;

function check(id, label, state, detail, advice = "", doc = "") {
  return { id, label, state, detail, ...(advice ? { advice } : {}), ...(doc ? { doc } : {}) };
}

/**
 * Elke regel: { id, label, state: ok | waarschuwing | fout | info, detail, advice?, doc? }.
 * De invoer is een momentopname; de functie leest zelf niets.
 */
function configChecks(input) {
  const {
    env = {}, passwordLogin = false, passwordLength = 0, oidc = false, publicBaseUrl = "",
    requestHttps = false, trustedProxies = [], requestFromPrivate = false, forwardedHeaderSeen = false,
    allowedNetworks = [], metricsEnabled = false, backup = null, geo = null, mapEnabled = false,
    visitLog = null, sessionTtlHours = 24,
  } = input;
  const rows = [];

  if (oidc && !passwordLogin) rows.push(check("aanmelden", "Aanmelden op het beheerpaneel", "ok", "Persoonlijke accounts via de identiteitsprovider; het gedeelde wachtwoord staat uit."));
  else if (oidc) rows.push(check("aanmelden", "Aanmelden op het beheerpaneel", "waarschuwing", "Persoonlijke accounts staan aan, maar het gedeelde wachtwoord werkt ook nog.", "Zet het gedeelde wachtwoord uit op de pagina Beheerders en rollen zodra iedereen met een eigen account kan aanmelden.", "beheerders-en-rollen.md"));
  else rows.push(check("aanmelden", "Aanmelden op het beheerpaneel", "waarschuwing", "Iedereen meldt aan met één gedeeld wachtwoord. Het logboek kan niet zien wie iets wijzigde.", "Koppel de identiteitsprovider van je organisatie voor persoonlijke accounts.", "beheerders-en-rollen.md"));

  if (passwordLogin) {
    rows.push(passwordLength >= 16
      ? check("wachtwoord", "Lengte van het gedeelde wachtwoord", "ok", `${passwordLength} tekens.`)
      : check("wachtwoord", "Lengte van het gedeelde wachtwoord", "fout", `Maar ${passwordLength} tekens.`, "Kies een wachtwoord van minstens 16 tekens in GOVCHAT_ADMIN_PASSWORD, of zet aanmelden met het wachtwoord uit.", "beheerders-en-rollen.md"));
  }

  const httpsBase = /^https:\/\//i.test(publicBaseUrl);
  if (httpsBase && requestHttps) rows.push(check("https", "Versleutelde verbinding", "ok", "Het paneel wordt via HTTPS geopend; de sessiecookie gaat alleen over HTTPS."));
  else if (httpsBase) rows.push(check("https", "Versleutelde verbinding", "waarschuwing", "Het openbare adres is HTTPS, maar dit verzoek kwam binnen zonder HTTPS-melding van de proxy. Dan krijgt de sessiecookie geen Secure-kenmerk.", "Laat de proxy voor het paneel X-Forwarded-Proto: https meesturen.", "nginx-security.md"));
  else rows.push(check("https", "Versleutelde verbinding", "fout", "PUBLIC_BASE_URL begint niet met https://.", "Zet GovChat-NL achter HTTPS; zonder versleuteling gaan wachtwoorden en sessies leesbaar over het netwerk.", "nginx-security.md"));

  if (trustedProxies.length) rows.push(check("proxy", "Echte adres van de bezoeker", "ok", `Het paneel neemt het adres over van: ${trustedProxies.join(", ")}.`));
  else if (requestFromPrivate && forwardedHeaderSeen) rows.push(check("proxy", "Echte adres van de bezoeker", "waarschuwing", "Het paneel staat achter een proxy, maar vertrouwt die niet. Het logboek en de limiet op aanmeldpogingen zien daardoor alleen het adres van de proxy.", "Zet het adres of netwerk van de proxy in GOVCHAT_ADMIN_TRUSTED_PROXIES.", "beveiliging.md"));
  else rows.push(check("proxy", "Echte adres van de bezoeker", "info", "Er is geen proxy ingesteld. Het paneel gebruikt het adres van de verbinding."));

  rows.push(allowedNetworks.length
    ? check("netwerken", "Bereikbaar vanaf", "ok", `Alleen vanaf ${allowedNetworks.join(", ")}.`)
    : check("netwerken", "Bereikbaar vanaf", "info", "Het paneel is vanaf elk netwerk bereikbaar dat de proxy doorlaat.", "Beperk het paneel tot de netwerken van je organisatie onder Instellingen op deze pagina.", "beveiliging.md"));

  rows.push(check("sessie", "Duur van een sessie", "ok", `Een aanmelding vervalt na ${sessionTtlHours} uur, ook bij gebruik. Na een herstart van het paneel moet iedereen opnieuw aanmelden.`));

  const weak = [], missing = [], same = new Map();
  for (const [name, label, required] of TOKENS) {
    const value = String(env[name] || "");
    if (!value) { if (required) missing.push(name); continue; }
    if (value.length < MIN_TOKEN) weak.push(`${name} (${label})`);
    same.set(value, [...(same.get(value) || []), name]);
  }
  const reused = [...same.values()].filter(names => names.length > 1);
  if (missing.length) rows.push(check("tokens", "Interne tokens", "fout", `Niet ingesteld: ${missing.join(", ")}.`, "Draai het migratiescript voor interne tokens.", "interne-tokens.md"));
  else if (weak.length || reused.length) rows.push(check("tokens", "Interne tokens", "waarschuwing", [weak.length ? `Korter dan ${MIN_TOKEN} tekens: ${weak.join(", ")}.` : "", reused.length ? `Dezelfde waarde voor: ${reused.map(names => names.join(" en ")).join("; ")}.` : ""].filter(Boolean).join(" "), "Geef elk token een eigen, lange willekeurige waarde.", "interne-tokens.md"));
  else rows.push(check("tokens", "Interne tokens", "ok", "Ingesteld, lang genoeg en elk met een eigen waarde."));

  if (metricsEnabled) {
    const token = String(env.GOVCHAT_METRICS_TOKEN || "");
    rows.push(token.length >= MIN_TOKEN
      ? check("metrics", "Metrics voor de monitoring", "ok", "Staan aan en zijn alleen op te vragen met een lange sleutel.")
      : check("metrics", "Metrics voor de monitoring", token ? "waarschuwing" : "fout", token ? "De sleutel is korter dan 32 tekens." : "Staan aan, maar GOVCHAT_METRICS_TOKEN ontbreekt.", "Zet een lange willekeurige sleutel in GOVCHAT_METRICS_TOKEN.", "monitoring.md"));
  }

  if (backup) rows.push(check("backup", "Back-up", backup.state === "ok" ? (/niet versleuteld/.test(backup.detail) ? "waarschuwing" : "ok") : "fout", backup.detail, backup.state === "ok" && /niet versleuteld/.test(backup.detail) ? "Versleutel de back-up; die bevat gesprekken en instellingen." : backup.state === "ok" ? "" : "Controleer de back-uptaak.", "back-up-en-herstel.md"));
  else rows.push(check("backup", "Back-up", "info", "Het paneel ziet geen statusbestand van de back-up.", "Gebruik de back-up van GovChat-NL of laat je eigen back-up een statusbestand schrijven.", "back-up-en-herstel.md"));

  if (mapEnabled) {
    if (!geo || !geo.available) rows.push(check("plaatsen", "Plaatsdatabase voor de kaart", "waarschuwing", `De kaart staat aan, maar de plaatsdatabase ontbreekt (${geo?.reason || "onbekend"}).`, "Draai scripts/plaatsdatabase-bijwerken.sh of zet het pad in GOVCHAT_GEOIP_DB.", "beveiliging.md"));
    else {
      const built = Date.parse(geo.builtAt || geo.modifiedAt || "");
      const ageDays = Number.isFinite(built) ? Math.floor((Date.now() - built) / DAY) : null;
      rows.push(ageDays !== null && ageDays > 62
        ? check("plaatsen", "Plaatsdatabase voor de kaart", "waarschuwing", `De database is ${ageDays} dagen oud; plaatsen kloppen dan mogelijk niet meer.`, "Werk de database maandelijks bij met scripts/plaatsdatabase-bijwerken.sh.", "beveiliging.md")
        : check("plaatsen", "Plaatsdatabase voor de kaart", "ok", `Aanwezig${ageDays !== null ? `, ${ageDays} dagen oud` : ""}.`));
    }
    if (visitLog) rows.push(visitLog.accepted > 0
      ? check("bezoekregels", "Bezoek en aanmeldingen in de chat", "ok", `nginx stuurt bezoekregels; ${visitLog.accepted} ontvangen sinds de start van het paneel.`)
      : check("bezoekregels", "Bezoek en aanmeldingen in de chat", "info", "Het paneel luistert, maar heeft nog geen bezoekregels ontvangen.", "Zet GOVCHAT_VISIT_LOG_ENABLED=true voor de proxy en herstart die.", "beveiliging.md"));
  }
  return rows;
}

function summarizeChecks(rows) {
  const counts = { ok: 0, waarschuwing: 0, fout: 0, info: 0 };
  for (const row of rows) counts[row.state] = (counts[row.state] || 0) + 1;
  return counts;
}

module.exports = { SENSITIVE, configChecks, loginSummary, sensitiveChanges, sensitiveLabel, summarizeChecks };
