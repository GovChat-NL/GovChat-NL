"use strict";

// Persoonlijke beheerdersaccounts en rollen in GovChat Admin.
//
// Een beheerder meldt aan via de identiteitsprovider van de organisatie
// (OpenID Connect, zie lib/admin-oidc.js) en krijgt een of meer rollen op grond
// van de groepen in zijn token. Welke groep welke rol geeft, staat in de
// omgevingsvariabelen GOVCHAT_ADMIN_GROUPS_*; wat een beheerder in het paneel
// opslaat gaat daarvoor, net als bij de orkestratornaam. Het gedeelde
// wachtwoord (GOVCHAT_ADMIN_PASSWORD) blijft mogelijk voor kleine installaties
// en geeft altijd volledig beheer.
//
// Een rol bepaalt welke pagina's iemand ziet en wat hij mag wijzigen. De
// indeling in onderdelen staat hier op één plek; server.js controleert elke
// aanvraag met een beheerderssessie tegen deze tabel, vóór de routes.

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const FILENAME = "admin-accounts.json";

// Onderdelen van het paneel. "algemeen" ziet iedere beheerder.
const AREAS = Object.freeze(["algemeen", "teksten", "apps", "beheer"]);

const ROLES = Object.freeze([
  Object.freeze({ key: "beheer", env: "GOVCHAT_ADMIN_GROUPS_BEHEER", label: "Volledig beheer",
    description: "Ziet en wijzigt alles, ook de beheerders en rollen.", view: AREAS, edit: AREAS }),
  Object.freeze({ key: "teksten", env: "GOVCHAT_ADMIN_GROUPS_TEKSTEN", label: "Teksten en mededelingen",
    description: "Wijzigt de handleiding, de rondleiding en de mededeling.", view: ["algemeen", "teksten"], edit: ["teksten"] }),
  Object.freeze({ key: "apps", env: "GOVCHAT_ADMIN_GROUPS_APPS", label: "Apps en toegang",
    description: "Wijzigt de apps, het startscherm en wie welke app mag gebruiken.", view: ["algemeen", "apps"], edit: ["apps"] }),
  Object.freeze({ key: "lezen", env: "GOVCHAT_ADMIN_GROUPS_LEZEN", label: "Alleen lezen",
    description: "Ziet alle pagina's, maar kan niets wijzigen.", view: AREAS, edit: [] }),
]);
const ROLE_BY_KEY = new Map(ROLES.map(role => [role.key, role]));

// Pagina → onderdeel. Een pagina die hier niet staat, hoort bij "beheer".
const PAGE_AREAS = Object.freeze({
  dashboard: "algemeen",
  status: "algemeen",
  "help-editor": "teksten",
  "help-editor-assets": "teksten",
  "tour-editor": "teksten",
  "mededeling-editor": "teksten",
  "apps-editor": "apps",
  "app-access-editor": "apps",
});

// Wijzigingen (alles behalve lezen) per onderdeel. Een route die hier niet
// staat, vraagt volledig beheer: een nieuwe beheerroute is zo nooit per
// ongeluk open voor een beperkte rol.
const WRITE_AREAS = Object.freeze([
  { prefix: "/api/admin/manual", area: "teksten" },
  { prefix: "/api/config/help-content", area: "teksten" },
  { prefix: "/api/tour", area: "teksten" },
  { prefix: "/api/admin/announcement", area: "teksten" },
  { prefix: "/api/config/apps", area: "apps" },
  { prefix: "/api/admin/app-access", area: "apps" },
]);

// Routes voor chatgebruikers en interne diensten. Ze hebben hun eigen
// controle; een beheerderssessie in dezelfde browser verandert daar niets aan.
const NOT_ADMIN_WRITES = Object.freeze([
  "/login", "/logout", "/auth",
  "/api/internal", "/api/crawler/internal", "/api/image-jobs", "/api/tour-progress",
  "/api/beleidskompas-feedback", "/api/transcriptie", "/api/vertaler", "/api/anonimiseren", "/api/alt-teksten", "/api/vergelijken",
  "/api/versimpelaar", "/api/office/tools", "/api/document-library", "/api/error-references", "/api/archief",
]);

function underPrefix(route, prefix) {
  return route === prefix || route.startsWith(prefix + "/") || route.startsWith(prefix + "?");
}

function routeOnly(value) {
  return String(value || "").split("?")[0].replace(/\/{2,}/g, "/") || "/";
}

function pageArea(route) {
  const first = routeOnly(route).split("/").filter(Boolean)[0] || "";
  return PAGE_AREAS[first] || "beheer";
}

function writeArea(route) {
  const clean = routeOnly(route);
  if (NOT_ADMIN_WRITES.some(prefix => underPrefix(clean, prefix))) return null;
  const match = WRITE_AREAS.find(row => underPrefix(clean, row.prefix));
  return match ? match.area : "beheer";
}

function knownRoles(roles) {
  return Array.isArray(roles) ? roles.filter(role => ROLE_BY_KEY.has(role)) : [];
}

function canView(roles, area) {
  return knownRoles(roles).some(role => ROLE_BY_KEY.get(role).view.includes(area));
}

function canEdit(roles, area) {
  return knownRoles(roles).some(role => ROLE_BY_KEY.get(role).edit.includes(area));
}

function roleLabels(roles) {
  return knownRoles(roles).map(role => ROLE_BY_KEY.get(role).label);
}

// ── Instellingen: groepen per rol en het gedeelde wachtwoord ────────

const MAX_GROUPS = 50;
const MAX_GROUP_LENGTH = 256;
// Geen stuurtekens, komma's of puntkomma's in een groepsnaam: die scheiden de lijst.
const UNSAFE_GROUP = /[\u0000-\u001f\u007f,;]/;

function parseGroups(value) {
  const list = Array.isArray(value) ? value : String(value ?? "").split(/[,;\n]/);
  const out = [];
  for (const item of list) {
    if (typeof item !== "string") throw badRequest("Een groep moet tekst zijn");
    const group = item.trim();
    if (!group) continue;
    if (group.length > MAX_GROUP_LENGTH) throw badRequest(`Een groep mag hooguit ${MAX_GROUP_LENGTH} tekens hebben`);
    if (UNSAFE_GROUP.test(group)) throw badRequest("Een groep mag geen komma, puntkomma of stuurteken bevatten");
    if (!out.includes(group)) out.push(group);
  }
  if (out.length > MAX_GROUPS) throw badRequest(`Hooguit ${MAX_GROUPS} groepen per rol`);
  return out;
}

function parseBoolean(value, name) {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  throw badRequest(`${name} moet true of false zijn`);
}

function badRequest(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function createAdminAccounts({ dataDir, env = process.env, passwordUsable = false, oidcConfigured = false }) {
  const file = path.join(dataDir, FILENAME);

  function environment() {
    const groups = {}, sources = {};
    for (const role of ROLES) {
      const raw = env[role.env];
      groups[role.key] = parseGroupsSafe(raw, role.env);
      sources[role.key] = raw !== undefined && String(raw).trim() !== "" ? "environment" : "default";
    }
    const rawPassword = env.GOVCHAT_ADMIN_PASSWORD_LOGIN;
    let passwordLogin = true, passwordSource = "default";
    if (rawPassword !== undefined && String(rawPassword).trim() !== "") {
      try { passwordLogin = parseBoolean(String(rawPassword).trim().toLowerCase(), "GOVCHAT_ADMIN_PASSWORD_LOGIN"); passwordSource = "environment"; }
      catch { console.warn("[govchat-admin] GOVCHAT_ADMIN_PASSWORD_LOGIN moet true of false zijn; de standaard (aan) geldt."); }
    }
    return { groups, sources, passwordLogin, passwordSource };
  }

  function parseGroupsSafe(raw, name) {
    try { return parseGroups(raw); }
    catch (error) { console.warn(`[govchat-admin] ${name} genegeerd: ${error.message}`); return []; }
  }

  function readOverrides() {
    let text;
    try { text = fs.readFileSync(file, "utf8"); } catch { return {}; }
    try {
      const data = JSON.parse(text);
      const out = {};
      if (data && typeof data === "object" && data.groups && typeof data.groups === "object") {
        out.groups = {};
        for (const role of ROLES) {
          if (Object.prototype.hasOwnProperty.call(data.groups, role.key)) out.groups[role.key] = parseGroups(data.groups[role.key]);
        }
      }
      if (data && typeof data.passwordLogin === "boolean") out.passwordLogin = data.passwordLogin;
      return out;
    } catch (error) {
      console.error(`[govchat-admin] ${FILENAME} is ongeldig en wordt genegeerd: ${error.message}`);
      return {};
    }
  }

  function effective() {
    const base = environment();
    const overrides = readOverrides();
    const groups = {}, sources = {};
    for (const role of ROLES) {
      if (overrides.groups && Object.prototype.hasOwnProperty.call(overrides.groups, role.key)) {
        groups[role.key] = overrides.groups[role.key];
        sources[role.key] = "admin";
      } else {
        groups[role.key] = base.groups[role.key];
        sources[role.key] = base.sources[role.key];
      }
    }
    const passwordSetting = typeof overrides.passwordLogin === "boolean" ? overrides.passwordLogin : base.passwordLogin;
    return {
      groups, sources, environmentGroups: base.groups,
      passwordLoginSetting: passwordSetting,
      passwordLoginEnvironment: base.passwordLogin,
      passwordLoginSource: typeof overrides.passwordLogin === "boolean" ? "admin" : base.passwordSource,
      // Het wachtwoord werkt alleen als het ook bruikbaar is ingesteld.
      // Zonder aanmelding via de identiteitsprovider blijft het altijd aan:
      // anders kan niemand meer aanmelden.
      passwordLogin: passwordUsable && (passwordSetting || !oidcConfigured),
    };
  }

  function rolesForGroups(groups) {
    const have = new Set((Array.isArray(groups) ? groups : []).map(String));
    const mapping = effective().groups;
    return ROLES.filter(role => mapping[role.key].some(group => have.has(group))).map(role => role.key);
  }

  function writeOverrides(next) {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  // `session` is de sessie van wie opslaat. Een wijziging die de opslaander
  // zelf buitensluit, of het paneel zonder volledig beheer laat, wordt geweigerd.
  function save(input, session) {
    if (!input || typeof input !== "object" || Array.isArray(input)) throw badRequest("Ongeldige invoer");
    const current = readOverrides();
    const next = { groups: { ...(current.groups || {}) } };
    if (typeof current.passwordLogin === "boolean") next.passwordLogin = current.passwordLogin;
    if (input.groups !== undefined) {
      if (!input.groups || typeof input.groups !== "object" || Array.isArray(input.groups)) throw badRequest("groups moet een object zijn");
      for (const [key, value] of Object.entries(input.groups)) {
        if (!ROLE_BY_KEY.has(key)) throw badRequest(`Onbekende rol: ${key}`);
        // null zet de rol terug naar de waarde uit de serverinstellingen.
        if (value === null) delete next.groups[key];
        else next.groups[key] = parseGroups(value);
      }
    }
    if (input.passwordLogin !== undefined) {
      if (input.passwordLogin === null) delete next.passwordLogin;
      else next.passwordLogin = parseBoolean(input.passwordLogin, "passwordLogin");
    }
    if (!Object.keys(next.groups).length) delete next.groups;

    // Controle vooraf, met de nieuwe waarden.
    const base = environment();
    const groupsAfter = {};
    for (const role of ROLES) groupsAfter[role.key] = next.groups && next.groups[role.key] ? next.groups[role.key] : base.groups[role.key];
    const passwordAfter = typeof next.passwordLogin === "boolean" ? next.passwordLogin : base.passwordLogin;
    if (!passwordAfter) {
      if (!oidcConfigured) throw badRequest("Het wachtwoord kan pas uit als aanmelden via de identiteitsprovider is ingesteld.");
      if (!groupsAfter.beheer.length) throw badRequest("Zonder wachtwoord is minstens één groep met volledig beheer nodig.");
      if (!session || session.via !== "oidc") throw badRequest("Meld eerst zelf aan via de identiteitsprovider voordat je het wachtwoord uitzet. Zo weet je zeker dat die aanmelding werkt.");
    }
    if (session && session.via === "oidc") {
      const own = new Set(session.groups || []);
      if (!groupsAfter.beheer.some(group => own.has(group))) {
        throw badRequest("Je zou na deze wijziging zelf geen volledig beheer meer hebben. Laat een andere beheerder dit doen, of houd een van je eigen groepen in de rol Volledig beheer.");
      }
    }
    if (next.groups || typeof next.passwordLogin === "boolean") writeOverrides(next);
    else fs.rmSync(file, { force: true });
    return describe();
  }

  function describe() {
    const state = effective();
    return {
      roles: ROLES.map(role => ({
        key: role.key, label: role.label, description: role.description, env: role.env,
        groups: state.groups[role.key], source: state.sources[role.key], environmentGroups: state.environmentGroups[role.key],
      })),
      passwordLogin: {
        enabled: state.passwordLogin, setting: state.passwordLoginSetting, source: state.passwordLoginSource,
        environmentSetting: state.passwordLoginEnvironment,
        env: "GOVCHAT_ADMIN_PASSWORD_LOGIN", passwordConfigured: passwordUsable,
      },
      oidcConfigured,
    };
  }

  return { file, effective, describe, rolesForGroups, save };
}

module.exports = {
  AREAS, ROLES, PAGE_AREAS, WRITE_AREAS, NOT_ADMIN_WRITES,
  canEdit, canView, createAdminAccounts, knownRoles, pageArea, parseGroups, roleLabels, writeArea,
};
