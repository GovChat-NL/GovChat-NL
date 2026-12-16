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
// administrator's file is unchanged), "merged" (new default apps appended) or
// "missing" (no defaults file).
function syncAppsDefaults({ dataDir, defaultsFile }) {
  if (!fs.existsSync(defaultsFile)) return "missing";
  const target = path.join(dataDir, APPS_FILE);
  const marker = readMarker(dataDir);
  const stored = marker ? readJSON(target) : null;
  if (!marker || !stored || !Array.isArray(stored.apps)) {
    fs.copyFileSync(defaultsFile, target);
    return "defaults";
  }

  const defaults = readJSON(defaultsFile);
  const known = new Set([...marker.knownIds, ...appIds(stored)]);
  const added = (Array.isArray(defaults?.apps) ? defaults.apps : []).filter(
    (app) => app && typeof app.id === "string" && app.id && !known.has(app.id),
  );
  if (added.length === 0) return "kept";

  const next = { ...stored, apps: [...stored.apps, ...added] };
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

module.exports = { syncAppsDefaults, markAppsCustomized, clearAppsCustomized, APPS_FILE, MARKER_FILE };
