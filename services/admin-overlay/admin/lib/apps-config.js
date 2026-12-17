"use strict";

// apps.json is published for the browser and readable without signing in, so
// nothing secret may ever be in it. Settings whose name says they hold a
// secret are dropped, whatever an older version or a hand-edited file put there.
const SECRET_KEY = /token|secret|password|passwd|api[_-]?key|credential|authorization/i;
const UNSAFE_KEY = new Set(["__proto__", "constructor", "prototype"]);

// The built-in live transcription view was removed; the Transcriptie app at
// /transcriptie/ replaces it. A tile saved with the old target becomes a link.
const LEGACY_TRANSCRIPTION_TARGET = "transcriptie";
const TRANSCRIPTION_APP_URL = "/transcriptie/";

function withoutSecrets(value, depth = 0) {
  if (Array.isArray(value)) return depth > 8 ? [] : value.map((item) => withoutSecrets(item, depth + 1));
  if (!value || typeof value !== "object") return value;
  if (depth > 8) return {};
  // Built with Object.fromEntries: a key such as "__proto__" stays a plain
  // property and can never change the prototype of the result.
  return Object.fromEntries(Object.entries(value)
    .filter(([key]) => !SECRET_KEY.test(key) && !UNSAFE_KEY.has(key))
    .map(([key, entry]) => [key, withoutSecrets(entry, depth + 1)]));
}

function sanitizeApp(app) {
  if (!app || typeof app !== "object" || Array.isArray(app)) return app;
  const next = { ...app };
  if (next.target === LEGACY_TRANSCRIPTION_TARGET) {
    next.target = "navigate";
    next.url = TRANSCRIPTION_APP_URL;
    delete next.config;
  }
  if (next.config !== undefined) next.config = withoutSecrets(next.config);
  return next;
}

// Returns a copy that is safe to store and to publish.
function sanitizeAppsConfig(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return data;
  if (!Array.isArray(data.apps)) return { ...data };
  return { ...data, apps: data.apps.map(sanitizeApp) };
}

module.exports = { sanitizeAppsConfig };
