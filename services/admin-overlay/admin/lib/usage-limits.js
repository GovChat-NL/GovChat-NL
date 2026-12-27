"use strict";

// Limieten per gebruiker en per groep (docs/limieten.md).
//
// Een chatvraag of een taak in een app telt als één vraag. De beheerder stelt
// een standaard in voor iedereen, afwijkende limieten per groep (per persoon in
// die groep en voor de groep samen) en uitzonderingen per e-mailadres. Een
// groep is een groep of rol uit het inlogtoken, dezelfde als bij Toegang tot
// apps (bij Entra ID het object-id van een groep of de waarde van een app-rol).
//
// Voorrang: wat in het beheerpaneel is opgeslagen, dan de omgeving, dan de
// standaard (uit). Op schijf staan alleen tellingen: per gebruiker onder een
// HMAC van het gebruikers-id met een sleutel die elke maand wisselt, en alleen
// voor de lopende dag en maand. Namen en e-mailadressen van wie een vraag
// stelt, staan er niet in.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { SLOTS } = require("./orchestrator-models");

const SETTINGS_FILE = "usage-limits.json";
const COUNTERS_FILE = "usage-limit-counters.json";
const MAX_LIMIT = 1_000_000, MAX_GROUPS = 200, MAX_USERS = 500, MAX_MESSAGE = 300, HISTORY_MONTHS = 12;
const GROUP_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@<>"',;:\\()[\]\p{Cc}\p{Cf}]{1,64}@[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/u;
// Wat er geteld wordt. Een vraag aan een model telt als vraag én voor dat model.
const QUESTIONS = "questions", IMAGES = "images";
const modelKind = slot => `model:${slot}`;
const KINDS = Object.freeze([QUESTIONS, IMAGES, ...SLOTS.map(modelKind)]);
const PERIODS = Object.freeze(["day", "month"]);
const DEFAULTS = Object.freeze({ enabled: false, warnPercent: 80, message: "" });

// status 400: geweigerde invoer. status 503: wat op de server staat is onbruikbaar.
class LimitConfigError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
const fail = (message, status) => { throw new LimitConfigError(message, status); };
const object = value => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const canonical = id => (UUID.test(id) ? id.toLowerCase() : id);
const onlyKeys = (value, keys, label) => { if (!object(value) || Object.keys(value).some(key => !keys.includes(key))) fail(`${label}: alleen ${keys.join(", ")} toegestaan`); };

function boolean(value, label) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return fail(`${label} moet true of false zijn`);
}
function whole(value, label, min = 0, max = MAX_LIMIT) {
  const number = typeof value === "number" ? value : typeof value === "string" && /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : NaN;
  if (!Number.isInteger(number) || number < min || number > max) fail(`${label} moet een heel getal van ${min} tot en met ${max} zijn`);
  return number;
}
// Een limiet die ontbreekt of null is, volgt de standaard; 0 betekent geen limiet.
const optional = (value, label) => (value === undefined || value === null || value === "" ? null : whole(value, label));
function plainText(value, label, max) {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > max || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}<>]/u.test(text)) fail(`${label} is platte tekst van maximaal ${max} tekens`);
  return text;
}

const KIND_NAMES = Object.freeze({ [QUESTIONS]: "vragen", [IMAGES]: "afbeeldingen" });
const kindName = kind => KIND_NAMES[kind] || `vragen aan ${kind.slice(6)}`;

// Limieten per persoon: { questions: {day, month}, images: {day, month}, models: { sol: {day, month} } }.
// Intern één rij per soort: { "questions": {day, month}, "model:sol": {day, month} }.
function validatePersonal(value, label) {
  const out = Object.fromEntries(KINDS.map(kind => [kind, { day: null, month: null }]));
  if (value === undefined || value === null) return out;
  onlyKeys(value, [QUESTIONS, IMAGES, "models"], label);
  const pair = (entry, kind) => {
    if (entry === undefined || entry === null) return;
    onlyKeys(entry, PERIODS, `${label}, ${kindName(kind)}`);
    out[kind] = { day: optional(entry.day, `${label}: ${kindName(kind)} per dag`), month: optional(entry.month, `${label}: ${kindName(kind)} per maand`) };
  };
  pair(value[QUESTIONS], QUESTIONS);
  pair(value[IMAGES], IMAGES);
  if (value.models !== undefined && value.models !== null) {
    onlyKeys(value.models, SLOTS, `${label}, modellen`);
    for (const slot of SLOTS) pair(value.models[slot], modelKind(slot));
  }
  return out;
}
// Limieten voor een groep samen, per maand: { questions, images, models: { sol } }.
function validateTotals(value, label) {
  const out = Object.fromEntries(KINDS.map(kind => [kind, null]));
  if (value === undefined || value === null) return out;
  onlyKeys(value, [QUESTIONS, IMAGES, "models"], label);
  out[QUESTIONS] = optional(value[QUESTIONS], `${label}: vragen per maand voor de groep samen`);
  out[IMAGES] = optional(value[IMAGES], `${label}: afbeeldingen per maand voor de groep samen`);
  if (value.models !== undefined && value.models !== null) {
    onlyKeys(value.models, SLOTS, `${label}, modellen`);
    for (const slot of SLOTS) out[modelKind(slot)] = optional(value.models[slot], `${label}: vragen aan ${slot} per maand voor de groep samen`);
  }
  return out;
}
const hasPersonal = personal => KINDS.some(kind => personal[kind].day !== null || personal[kind].month !== null);
const hasTotals = totals => KINDS.some(kind => totals[kind] !== null);

/** Terug naar de vorm van de instellingen, zonder lege velden. */
function personalOut(personal) {
  const out = {}, models = {};
  for (const kind of KINDS) {
    const { day, month } = personal[kind];
    if (day === null && month === null) continue;
    const entry = { ...(day !== null ? { day } : {}), ...(month !== null ? { month } : {}) };
    if (kind.startsWith("model:")) models[kind.slice(6)] = entry; else out[kind] = entry;
  }
  return Object.keys(models).length ? { ...out, models } : out;
}
function totalsOut(totals) {
  const out = {}, models = {};
  for (const kind of KINDS) {
    if (totals[kind] === null) continue;
    if (kind.startsWith("model:")) models[kind.slice(6)] = totals[kind]; else out[kind] = totals[kind];
  }
  return Object.keys(models).length ? { ...out, models } : out;
}

function validateGroups(value) {
  if (!Array.isArray(value) || value.length > MAX_GROUPS) fail(`Maximaal ${MAX_GROUPS} groepen met een limiet`);
  const seen = new Set(), groups = [];
  for (const entry of value) {
    onlyKeys(entry, ["id", "name", "user", "total"], "Een groep");
    if (typeof entry.id !== "string" || !GROUP_ID.test(entry.id.trim())) fail("Het kenmerk van een groep is 1 tot 128 tekens: letters, cijfers, punt, streepje, dubbele punt of underscore");
    const id = canonical(entry.id.trim());
    if (seen.has(id)) fail(`Groep ${id} staat er dubbel in`);
    seen.add(id);
    const name = plainText(entry.name, "Een groepsnaam", 100);
    const label = name || id;
    const group = { id, name, user: validatePersonal(entry.user, label), total: validateTotals(entry.total, label) };
    if (!hasPersonal(group.user) && !hasTotals(group.total)) fail(`Vul bij ${label} minstens één limiet in, of verwijder de groep`);
    groups.push(group);
  }
  return groups;
}

function validateUsers(value) {
  if (!Array.isArray(value) || value.length > MAX_USERS) fail(`Maximaal ${MAX_USERS} uitzonderingen per e-mailadres`);
  const seen = new Set(), users = [];
  for (const entry of value) {
    onlyKeys(entry, ["email", "user"], "Een uitzondering");
    const email = typeof entry.email === "string" ? entry.email.trim().toLowerCase() : "";
    if (!EMAIL.test(email) || email.length > 254) fail("Ongeldig e-mailadres bij de uitzonderingen");
    if (seen.has(email)) fail(`${email} staat er dubbel in`);
    seen.add(email);
    const user = { email, user: validatePersonal(entry.user, email) };
    if (!hasPersonal(user.user)) fail(`Vul bij ${email} minstens één limiet in, of verwijder de uitzondering`);
    users.push(user);
  }
  return users;
}

/** Controleert de instellingen. Het resultaat heeft per soort een rij (intern). */
function validateSettings(value) {
  onlyKeys(value, ["enabled", "warnPercent", "message", "user", "groups", "users"], "Limieten");
  const pick = (key, parse) => (value[key] === undefined || value[key] === null ? DEFAULTS[key] : parse(value[key]));
  return {
    enabled: pick("enabled", v => boolean(v, "Limieten aan of uit")),
    warnPercent: pick("warnPercent", v => whole(v, "Waarschuwen bij (procent)", 0, 100)),
    message: pick("message", v => plainText(v, "De extra tekst bij de melding", MAX_MESSAGE)),
    user: validatePersonal(value.user, "Standaard"),
    groups: validateGroups(value.groups ?? []),
    users: validateUsers(value.users ?? []),
  };
}
/** De instellingen in de vorm waarin ze worden opgeslagen en getoond. */
function publicSettings(settings) {
  return { enabled: settings.enabled, warnPercent: settings.warnPercent, message: settings.message, user: personalOut(settings.user),
    groups: settings.groups.map(group => ({ id: group.id, name: group.name, user: personalOut(group.user), total: totalsOut(group.total) })),
    users: settings.users.map(user => ({ email: user.email, user: personalOut(user.user) })) };
}

function environmentSettings(env = process.env) {
  const raw = name => String(env[name] ?? "").trim();
  const json = name => { try { return JSON.parse(raw(name)); } catch { return fail(`${name} is geen geldige JSON`, 503); } };
  const input = {}, user = {};
  const pair = (kind, dayName, monthName) => {
    const entry = { ...(raw(dayName) ? { day: raw(dayName) } : {}), ...(raw(monthName) ? { month: raw(monthName) } : {}) };
    if (Object.keys(entry).length) user[kind] = entry;
  };
  if (raw("GOVCHAT_LIMITS_ENABLED")) input.enabled = raw("GOVCHAT_LIMITS_ENABLED");
  if (raw("GOVCHAT_LIMITS_WARN_PERCENT")) input.warnPercent = raw("GOVCHAT_LIMITS_WARN_PERCENT");
  if (raw("GOVCHAT_LIMITS_MESSAGE")) input.message = raw("GOVCHAT_LIMITS_MESSAGE");
  pair(QUESTIONS, "GOVCHAT_LIMITS_USER_DAILY", "GOVCHAT_LIMITS_USER_MONTHLY");
  pair(IMAGES, "GOVCHAT_LIMITS_IMAGES_DAILY", "GOVCHAT_LIMITS_IMAGES_MONTHLY");
  // Een foute waarde op de server is geen invoer van de beheerder in het paneel.
  try {
    if (raw("GOVCHAT_LIMITS_MODELS")) user.models = json("GOVCHAT_LIMITS_MODELS");
    if (Object.keys(user).length) input.user = user;
    if (raw("GOVCHAT_LIMITS_GROUPS")) input.groups = json("GOVCHAT_LIMITS_GROUPS");
    if (raw("GOVCHAT_LIMITS_USERS")) input.users = json("GOVCHAT_LIMITS_USERS");
    return { ...validateSettings(input), source: Object.keys(input).length ? "environment" : "default" };
  } catch (error) { return fail(`Serverinstellingen voor limieten (GOVCHAT_LIMITS_*): ${error.message}`, 503); }
}


function atomicWrite(directory, name, value) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const temporary = path.join(directory, `.${name}-${crypto.randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temporary, JSON.stringify(value), { encoding: "utf8", mode: 0o600, flag: "wx" });
    fs.renameSync(temporary, path.join(directory, name));
  } finally { fs.rmSync(temporary, { force: true }); }
}
const readJson = file => JSON.parse(fs.readFileSync(file, { encoding: "utf8", flag: fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW }));

function createLimitsStore({ dataDir, env = process.env }) {
  const directory = path.resolve(dataDir, "private");
  const filename = path.join(directory, SETTINGS_FILE);
  let cached = null;
  function load() {
    try {
      const stored = readJson(filename);
      if (!object(stored) || stored.version !== 1) throw new Error("Ongeldige opslag");
      const { version, ...rest } = stored;
      return { ...validateSettings(rest), source: "admin" };
    } catch (error) {
      if (error.code !== "ENOENT") throw new LimitConfigError("Opgeslagen limieten zijn ongeldig of onleesbaar; herstel of reset vereist", 503);
      return environmentSettings(env);
    }
  }
  /** Intern: per soort een rij. Niet wijzigen; elke lezing deelt hetzelfde object. */
  function read() {
    if (!cached) cached = load();
    return cached;
  }
  /** Zoals opgeslagen en getoond in het beheerpaneel. */
  function describe() {
    const settings = read();
    return { version: 1, source: settings.source, ...publicSettings(settings) };
  }
  function environment() {
    try { const settings = environmentSettings(env); return { ...publicSettings(settings), configured: settings.source === "environment" }; }
    catch (error) { return { error: error.message }; }
  }
  function save(value) {
    const settings = validateSettings(value);
    atomicWrite(directory, SETTINGS_FILE, { version: 1, ...publicSettings(settings) });
    cached = null;
    return describe();
  }
  function reset() {
    fs.rmSync(filename, { force: true });
    cached = null;
    return describe();
  }
  return { read, describe, save, reset, environment, filename };
}

// ── Dag en maand in Nederlandse tijd ────────────────────────────────

function dayKey(ms) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));
}
const MONTHS = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
/** "1 januari" voor de maand na de gegeven maand (JJJJ-MM). */
function nextMonthStart(month) { return `1 ${MONTHS[Number(month.slice(5, 7)) % 12]}`; }
function monthLabel(month) { return `${MONTHS[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`; }


// ── Tellingen ───────────────────────────────────────────────────────

// Op schijf per soort een paar [vandaag, deze maand]: voor het totaal, per groep
// met een limiet en per gebruiker (onder een HMAC, zie boven).
function createLimitCounters({ dataDir, now = () => Date.now(), saveDelayMs = 15_000, logger = console }) {
  const directory = path.resolve(dataDir, "private");
  const file = path.join(directory, COUNTERS_FILE);
  let state = null, timer = null;
  const fresh = (day) => ({ version: 1, day, month: day.slice(0, 7), key: crypto.randomBytes(32).toString("base64"),
    total: {}, users: {}, groups: {}, refused: { d: {}, m: {} }, history: {} });
  function valid(stored) {
    return object(stored) && stored.version === 1 && /^\d{4}-\d{2}-\d{2}$/.test(stored.day) && stored.month === String(stored.day).slice(0, 7) && typeof stored.key === "string"
      && object(stored.users) && object(stored.groups) && object(stored.total) && object(stored.refused) && object(stored.refused.d) && object(stored.refused.m) && object(stored.history);
  }
  function schedule() {
    if (timer || saveDelayMs < 0) return;
    timer = setTimeout(flush, saveDelayMs);
    timer.unref?.();
  }
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    if (!state) return;
    try { atomicWrite(directory, COUNTERS_FILE, state); } catch (error) { logger.error(`[limieten] Tellingen konden niet worden opgeslagen: ${error.code || error.message}`); }
  }
  const monthOf = cells => Object.fromEntries(Object.entries(cells).map(([kind, pair]) => [kind, pair[1]]));
  // Nieuwe dag: de dagtellingen vervallen. Nieuwe maand: alles vervalt, ook de
  // sleutel, zodat tellingen van verschillende maanden niet te koppelen zijn.
  // Van de vorige maanden blijven alleen totalen over, zonder gebruikers.
  function current() {
    const day = dayKey(now());
    if (!state) {
      try { const stored = readJson(file); state = valid(stored) ? stored : fresh(day); }
      catch (error) { if (error.code !== "ENOENT") logger.error("[limieten] Tellingen waren onleesbaar en beginnen opnieuw"); state = fresh(day); }
    }
    if (state.day === day) return state;
    if (state.month !== day.slice(0, 7)) {
      const history = { ...state.history, [state.month]: { total: monthOf(state.total), refused: { ...state.refused.m }, users: Object.keys(state.users).length,
        groups: Object.fromEntries(Object.entries(state.groups).map(([id, cells]) => [id, monthOf(cells)])) } };
      for (const month of Object.keys(history).sort().slice(0, -HISTORY_MONTHS)) delete history[month];
      state = { ...fresh(day), history };
    } else {
      state.day = day;
      state.refused.d = {};
      for (const pair of Object.values(state.total)) pair[0] = 0;
      for (const cell of Object.values(state.users)) { for (const pair of Object.values(cell.c)) pair[0] = 0; delete cell.bd; }
      for (const cells of Object.values(state.groups)) for (const pair of Object.values(cells)) pair[0] = 0;
    }
    schedule();
    return state;
  }
  const hash = (s, userId) => crypto.createHmac("sha256", Buffer.from(s.key, "base64")).update(String(userId)).digest("base64url").slice(0, 22);
  const read = pair => ({ day: pair?.[0] || 0, month: pair?.[1] || 0 });
  const bump = (cells, kind, by) => {
    const pair = cells[kind] || (cells[kind] = [0, 0]);
    pair[0] = Math.max(0, pair[0] + by); pair[1] = Math.max(0, pair[1] + by);
  };
  function user(userId, kind) {
    const s = current();
    return read(s.users[hash(s, userId)]?.c[kind]);
  }
  function group(id, kind) { return read(current().groups[id]?.[kind]); }
  /** Telt mee (by = 1) of geeft een eerder getelde vraag terug (by = -1). */
  function add(userId, groupIds, kind, by = 1) {
    const s = current(), key = hash(s, userId);
    const cell = s.users[key] || (s.users[key] = { c: {} });
    bump(cell.c, kind, by);
    bump(s.total, kind, by);
    for (const id of new Set(groupIds)) bump(s.groups[id] || (s.groups[id] = {}), kind, by);
    schedule();
  }
  function refuse(userId, kind) {
    const s = current(), key = hash(s, userId);
    const cell = s.users[key] || (s.users[key] = { c: {} });
    s.refused.d[kind] = (s.refused.d[kind] || 0) + 1;
    s.refused.m[kind] = (s.refused.m[kind] || 0) + 1;
    cell.bd = 1; cell.bm = 1;
    schedule();
  }
  function summary() {
    const s = current(), cells = Object.values(s.users);
    const pairs = source => Object.fromEntries(KINDS.map(kind => [kind, read(source[kind])]));
    return {
      day: s.day, month: s.month, total: pairs(s.total),
      users: { month: cells.length, day: cells.filter(cell => Object.values(cell.c).some(pair => pair[0] > 0)).length,
        refusedDay: cells.filter(cell => cell.bd).length, refusedMonth: cells.filter(cell => cell.bm).length },
      refused: { day: { ...s.refused.d }, month: { ...s.refused.m } },
      groups: Object.fromEntries(Object.entries(s.groups).map(([id, source]) => [id, pairs(source)])),
      history: Object.entries(s.history).sort(([a], [b]) => (a < b ? 1 : -1)).map(([month, row]) => ({ month, ...row })),
    };
  }
  return { user, group, add, refuse, summary, flush, file };
}

// ── De beslissing ───────────────────────────────────────────────────

// Per soort en per periode: een uitzondering per e-mailadres gaat voor, dan de
// ruimste limiet van de groepen waar iemand in zit, dan de standaard. 0 is geen limiet.
function personalLimits(settings, member, kind) {
  const exception = member.email ? settings.users.find(user => user.email === member.email) : null;
  const groups = settings.groups.filter(group => member.ids.has(group.id));
  const resolve = period => {
    if (exception && exception.user[kind][period] !== null) return exception.user[kind][period];
    const values = groups.map(group => group.user[kind][period]).filter(value => value !== null);
    if (values.length) return values.includes(0) ? 0 : Math.max(...values);
    return settings.user[kind][period] || 0;
  };
  return { day: resolve("day"), month: resolve("month"), groups };
}

const number = value => new Intl.NumberFormat("nl-NL").format(value);
/** De melding voor de gebruiker. `scope` is day, month of group; `label` de naam van het model. */
function refusalMessage({ kind, scope, limit, month, label = "", groupName = "", extra = "" }) {
  const model = kind.startsWith("model:");
  const one = limit === 1;
  const what = kind === IMAGES ? (one ? "afbeelding" : "afbeeldingen") : `${one ? "vraag" : "vragen"}${model ? ` aan ${label || kind.slice(6)}` : ""}`;
  const again = kind === IMAGES ? "weer afbeeldingen maken" : model ? `${label || kind.slice(6)} weer gebruiken` : "weer verder";
  const when = scope === "day" ? "Morgen" : `Vanaf ${nextMonthStart(month)}`;
  const base = scope === "group"
    ? `De limiet van ${number(limit)} ${what} per maand voor ${groupName ? `de groep ${groupName}` : "je groep"} is bereikt. ${when} kunnen jullie ${again}.`
    : `Je hebt je limiet van ${number(limit)} ${what} per ${scope === "day" ? "dag" : "maand"} bereikt. ${when} kun je ${again}.`;
  const hint = model ? " Kies tot die tijd een ander model." : "";
  return `${base}${hint}${extra ? ` ${extra}` : ""}`;
}

/**
 * `member` is { id, email, ids } met ids de groepen en rollen uit het token.
 * `consume` telt mee als het is toegestaan; `peek` telt niets; `refund` geeft
 * een getelde vraag terug (als de vraag daarna alsnog is geweigerd).
 */
function createUsageLimits({ store, counters, modelLabels = () => ({}), now = () => Date.now(), logger = console }) {
  function settings() {
    try { return store.read(); } catch (error) { logger.error(`[limieten] ${error.message}; limieten gelden niet tot dit is hersteld`); return null; }
  }
  const labelOf = kind => { try { return modelLabels()[kind.slice(6)] || ""; } catch { return ""; } };
  function decide(member, kind, count) {
    const config = settings();
    // Kapotte instellingen houden niemand tegen: een limiet is een rem op kosten, geen toegangscontrole.
    if (!config || !config.enabled || !member?.id || !KINDS.includes(kind)) return { allowed: true, enforced: false };
    const month = dayKey(now()).slice(0, 7);
    const limits = personalLimits(config, member, kind);
    const used = counters.user(member.id, kind);
    const refuse = (scope, limit, groupName) => {
      if (count) counters.refuse(member.id, kind);
      return { allowed: false, enforced: true, code: "LIMIT_REACHED", kind, scope, limit,
        message: refusalMessage({ kind, scope, limit, month, groupName, label: kind.startsWith("model:") ? labelOf(kind) : "", extra: config.message }) };
    };
    if (limits.day && used.day >= limits.day) return refuse("day", limits.day);
    if (limits.month && used.month >= limits.month) return refuse("month", limits.month);
    for (const group of limits.groups) {
      const cap = group.total[kind];
      if (cap && counters.group(group.id, kind).month >= cap) return refuse("group", cap, group.name);
    }
    if (count) counters.add(member.id, limits.groups.map(group => group.id), kind);
    const left = (limit, value) => (limit ? Math.max(0, limit - value - (count ? 1 : 0)) : null);
    return { allowed: true, enforced: true, kind, limits: { day: limits.day, month: limits.month }, remaining: { day: left(limits.day, used.day), month: left(limits.month, used.month) } };
  }
  function refund(member, kind) {
    const config = settings();
    if (!config || !config.enabled || !member?.id || !KINDS.includes(kind)) return;
    counters.add(member.id, config.groups.filter(group => member.ids.has(group.id)).map(group => group.id), kind, -1);
  }
  /** Stand voor de beheerpagina: tellingen naast de ingestelde limieten, zonder personen. */
  function overview() {
    const config = settings();
    const summary = counters.summary();
    const warn = config?.warnPercent ?? 0;
    const groups = (config?.groups || []).map(group => {
      const rows = KINDS.map(kind => {
        const used = summary.groups[group.id]?.[kind] || { day: 0, month: 0 };
        const limit = group.total[kind] || null;
        const percent = limit ? Math.round((used.month / limit) * 1000) / 10 : null;
        return { kind, used: used.month, usedToday: used.day, limit, percent, state: percent === null ? "geen" : percent >= 100 ? "op" : warn && percent >= warn ? "bijna" : "ok" };
      }).filter(row => row.limit || row.used);
      const worst = rows.some(row => row.state === "op") ? "op" : rows.some(row => row.state === "bijna") ? "bijna" : rows.some(row => row.limit) ? "ok" : "geen";
      return { id: group.id, name: group.name, state: worst, rows };
    });
    const sum = cells => Object.values(cells || {}).reduce((total, n) => total + n, 0);
    return { enabled: Boolean(config?.enabled), day: summary.day, month: summary.month, monthLabel: monthLabel(summary.month), total: summary.total, users: summary.users,
      refused: { day: sum(summary.refused.day), month: sum(summary.refused.month), perKind: summary.refused.month }, groups, warnPercent: warn,
      history: summary.history.map(row => ({ month: row.month, label: monthLabel(row.month), total: row.total || {}, users: row.users || 0, refused: sum(row.refused) })) };
  }
  return { consume: (member, kind = QUESTIONS) => decide(member, kind, true), peek: (member, kind = QUESTIONS) => decide(member, kind, false), refund, overview };
}

module.exports = { SETTINGS_FILE, COUNTERS_FILE, KINDS, QUESTIONS, IMAGES, modelKind, DEFAULTS, LimitConfigError, validateSettings, publicSettings, environmentSettings,
  createLimitsStore, createLimitCounters, createUsageLimits, personalLimits, refusalMessage, dayKey, nextMonthStart, monthLabel };
