"use strict";

// Startup handling of apps.json (the launcher and the start page).
//
// Until an administrator saves the Apps editor, the stored file follows the
// defaults that ship with the release, so that fixes to the defaults reach
// every installation. Once the editor has been saved, the stored file is the
// administrator's and is kept across restarts. Apps that a later release adds
// to the defaults are appended once; apps the administrator removed stay away.

const fs = require("node:fs");
const path = require("node:path");

const APPS_FILE = "apps.json";
const MARKER_FILE = "apps-customized.json";

function readJSON(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf-8"));
    return data && typeof data === "object" && !Array.isArray(data) ? data : null;
  } catch {
    return null;
  }
}

function writeJSON(file, data) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf-8");
  fs.renameSync(tmp, file);
}

function appIds(config) {
  const apps = Array.isArray(config?.apps) ? config.apps : [];
  return apps.map((app) => (app && typeof app.id === "string" ? app.id : "")).filter(Boolean);
}

function readMarker(dataDir) {
  const marker = readJSON(path.join(dataDir, MARKER_FILE));
  if (!marker || !Array.isArray(marker.knownIds)) return null;
  return { knownIds: marker.knownIds.filter((id) => typeof id === "string" && id) };
}

const TITLE_MAX = 80;
const SUBTITLE_MAX = 160;
const line = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f-\u009f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

// The apps that can be a tile on the start page: pages of their own, not
// the start page itself.
function landingCandidates(config) {
  const apps = Array.isArray(config?.apps) ? config.apps : [];
  return apps.filter((app) => app && typeof app.id === "string" && app.id && app.id !== "start"
    && app.target === "navigate" && typeof app.url === "string" && app.url).map((app) => app.id);
}

const SUGGESTION_MAX = 80;
const SUGGESTIONS_MAX = 6;

// The example questions under the question field: plain single-line texts,
// without doubles.
function suggestionList(value) {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.filter((text) => typeof text === "string").map((text) => line(text, SUGGESTION_MAX)).filter(Boolean))].slice(0, SUGGESTIONS_MAX);
}

const TOPICS_PROMPT_MAX = 300;
const TOPIC_PLACEHOLDER = "{onderwerp}";

// The question the chat gets for a followed topic. It needs a place for the
// topic; a text without one is dropped, so the start page uses its default.
function topicsPrompt(value) {
  const text = line(value, TOPICS_PROMPT_MAX);
  return text.includes(TOPIC_PLACEHOLDER) ? text : "";
}

// What the Apps editor may store under "landing": plain single-line texts,
// real booleans, and only tiles for apps that exist and open as a page.
// A config without "landing" stays without it.
function normalizeLanding(config) {
  if (!config || typeof config !== "object" || Array.isArray(config) || config.landing === undefined) return config;
  const landing = config.landing && typeof config.landing === "object" && !Array.isArray(config.landing) ? config.landing : {};
  const allowed = new Set(landingCandidates(config));
  const tiles = [...new Set((Array.isArray(landing.apps) ? landing.apps : []).filter((id) => allowed.has(id)))];
  return { ...config, landing: {
    enabled: landing.enabled !== false, greeting: landing.greeting !== false, title: line(landing.title, TITLE_MAX), subtitle: line(landing.subtitle, SUBTITLE_MAX),
    prompt: landing.prompt !== false, suggestions: suggestionList(landing.suggestions), savedPrompts: landing.savedPrompts === true,
    documents: landing.documents === true, actionLists: landing.actionLists === true, topics: landing.topics === true, topicsPrompt: topicsPrompt(landing.topicsPrompt),
    recent: landing.recent !== false, tools: landing.tools !== false, apps: tiles,
  } };
}

function envFlag(value) {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "true" ? true : raw === "false" ? false : undefined;
}

// Environment defaults for the start page (GOVCHAT_START_*). They apply as
// long as the stored file follows the defaults; a saved editor wins.
function applyLandingEnv(config, env = {}) {
  const enabled = envFlag(env.GOVCHAT_START_ENABLED);
  const greeting = envFlag(env.GOVCHAT_START_GREETING_ENABLED);
  const tools = envFlag(env.GOVCHAT_START_TOOLS_ENABLED);
  const prompt = envFlag(env.GOVCHAT_START_PROMPT_ENABLED);
  const recent = envFlag(env.GOVCHAT_START_RECENT_ENABLED);
  const savedPrompts = envFlag(env.GOVCHAT_START_SAVED_PROMPTS_ENABLED);
  const documents = envFlag(env.GOVCHAT_START_DOCUMENTS_ENABLED);
  const topics = envFlag(env.GOVCHAT_START_TOPICS_ENABLED);
  const actionLists = envFlag(env.GOVCHAT_START_ACTION_LISTS_ENABLED);
  const topicsText = topicsPrompt(env.GOVCHAT_START_TOPICS_PROMPT);
  const title = line(env.GOVCHAT_START_TITLE, TITLE_MAX);
  const subtitle = line(env.GOVCHAT_START_SUBTITLE, SUBTITLE_MAX);
  // Several examples in one variable, separated by "|".
  const suggestions = suggestionList(String(env.GOVCHAT_START_SUGGESTIONS ?? "").split("|"));
  if ([enabled, greeting, tools, prompt, recent, savedPrompts, documents, topics, actionLists].every((flag) => flag === undefined) && !title && !subtitle && !topicsText && suggestions.length === 0) return config;
  const current = config.landing && typeof config.landing === "object" ? config.landing : null;
  const landing = current ? { ...current } : { enabled: true, title: "", subtitle: "", apps: landingCandidates(config) };
  if (enabled !== undefined) landing.enabled = enabled;
  if (greeting !== undefined) landing.greeting = greeting;
  if (tools !== undefined) landing.tools = tools;
  if (prompt !== undefined) landing.prompt = prompt;
  if (recent !== undefined) landing.recent = recent;
  if (savedPrompts !== undefined) landing.savedPrompts = savedPrompts;
  if (documents !== undefined) landing.documents = documents;
  if (topics !== undefined) landing.topics = topics;
  if (actionLists !== undefined) landing.actionLists = actionLists;
  if (topicsText) landing.topicsPrompt = topicsText;
  if (title) landing.title = title;
  if (subtitle) landing.subtitle = subtitle;
  if (suggestions.length) landing.suggestions = suggestions;
  return { ...config, landing };
}

// The start page is on by default. A list without "landing" (an older
// defaults folder, or a file saved in the Apps editor before the start page
// existed) gets the start page of the defaults, or else this built-in one,
// with GOVCHAT_START_* on top. A start page an administrator saved, also a
// switched-off one, always has "landing" and is never touched.
const BUILTIN_LANDING = { enabled: true, title: "Waarmee kan ik je helpen?", subtitle: "", apps: ["versimpelaar", "beleidskompas", "transcriptie", "vertaler"] };

function withDefaultLanding(config, defaults, env = {}) {
  if (!config || typeof config !== "object" || config.landing !== undefined) return config;
  const candidates = landingCandidates(config);
  const source = defaults?.landing && typeof defaults.landing === "object" && !Array.isArray(defaults.landing) ? defaults.landing : BUILTIN_LANDING;
  let tiles = (Array.isArray(source.apps) ? source.apps : []).filter((id) => candidates.includes(id));
  if (tiles.length === 0) tiles = candidates.filter((id) => id !== "chat");
  if (tiles.length === 0) tiles = candidates;
  return normalizeLanding(applyLandingEnv({ ...config, landing: { ...source, apps: tiles } }, env));
}

// Called after the Apps editor saved `stored`. Remembers which apps existed
// at that moment, so that only apps from a later release count as new.
function markAppsCustomized({ dataDir, defaultsFile, stored }) {
  const knownIds = [...new Set([...appIds(readJSON(defaultsFile)), ...appIds(stored)])];
  writeJSON(path.join(dataDir, MARKER_FILE), { version: 1, knownIds });
}

// Removes the marker, so that the next start follows the defaults again.
function clearAppsCustomized({ dataDir }) {
  fs.rmSync(path.join(dataDir, MARKER_FILE), { force: true });
}

// Returns "defaults" (stored file replaced by the defaults), "kept" (the
// administrator's file is unchanged), "merged" (new default apps appended),
// "landing" (only the default start page added) or "missing" (no defaults
// file).
function syncAppsDefaults({ dataDir, defaultsFile, env = {} }) {
  if (!fs.existsSync(defaultsFile)) return "missing";
  const target = path.join(dataDir, APPS_FILE);
  const marker = readMarker(dataDir);
  const stored = marker ? readJSON(target) : null;
  const defaults = readJSON(defaultsFile);
  if (!marker || !stored || !Array.isArray(stored.apps)) {
    const withEnv = !defaults ? null
      : defaults.landing === undefined ? withDefaultLanding(defaults, defaults, env) : applyLandingEnv(defaults, env);
    if (withEnv && withEnv !== defaults) writeJSON(target, withEnv);
    else fs.copyFileSync(defaultsFile, target);
    return "defaults";
  }

  const known = new Set([...marker.knownIds, ...appIds(stored)]);
  const added = (Array.isArray(defaults?.apps) ? defaults.apps : []).filter(
    (app) => app && typeof app.id === "string" && app.id && !known.has(app.id),
  );
  if (added.length === 0) {
    if (stored.landing !== undefined) return "kept";
    writeJSON(target, withDefaultLanding(stored, defaults, env));
    return "landing";
  }

  const next = withDefaultLanding({ ...stored, apps: [...stored.apps, ...added] }, defaults, env);
  const defaultLanding = Array.isArray(defaults?.landing?.apps) ? defaults.landing.apps : [];
  if (stored.landing && Array.isArray(stored.landing.apps)) {
    const onLanding = added.map((app) => app.id).filter((id) => defaultLanding.includes(id));
    next.landing = { ...stored.landing, apps: [...stored.landing.apps, ...onLanding] };
  }
  writeJSON(target, next);
  writeJSON(path.join(dataDir, MARKER_FILE), {
    version: 1,
    knownIds: [...new Set([...known, ...added.map((app) => app.id)])],
  });
  return "merged";
}

module.exports = { syncAppsDefaults, markAppsCustomized, clearAppsCustomized, normalizeLanding, applyLandingEnv, withDefaultLanding, landingCandidates, APPS_FILE, MARKER_FILE };
