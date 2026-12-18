'use strict';
// Apps with their own backend in GovChat Admin can be switched off with an
// environment variable or in the admin panel. A switched-off app answers 404,
// so its tile must not be offered either: not in the app launcher, not on the
// start page and not in the "continue in" menu. Those all read the published
// apps.json, so the tile is taken out there.
//
// A tile is recognised by the page or API it opens, not by its id, so a tile
// an administrator added or renamed in the apps editor is caught as well.

function pathOf(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  try {
    const parsed = new URL(value, 'http://govchat.invalid');
    return parsed.origin === 'http://govchat.invalid' ? parsed.pathname : '';
  } catch {
    return '';
  }
}

function under(path, prefix) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

// Which app a tile opens, or '' for a tile that is not one of these apps.
const APPS = [
  { id: 'transcriptie', matches: (app, path) => app.target === 'transcriptie' || under(path, '/transcriptie') },
  { id: 'versimpelaar', matches: (app, path) => app.target === 'versimpelaar' || under(path, '/versimpelaar') },
  { id: 'vertaler', matches: (app, path) => under(path, '/vertaler') },
  { id: 'afbeeldingen', matches: (app, path) => app.target === 'imagegen' || under(path, '/govchat-api/image-jobs')
    || under(pathOf(app.config?.image_jobs_api), '/govchat-api/image-jobs') },
];

function appOf(tile) {
  if (!tile || typeof tile !== 'object') return '';
  const path = pathOf(tile.url);
  const found = APPS.find((entry) => entry.matches(tile, path));
  return found ? found.id : '';
}

/**
 * The apps configuration without the tiles of apps that are switched off.
 * `available` maps an app ('transcriptie', 'versimpelaar', 'vertaler',
 * 'afbeeldingen') to true or false; an app that is not named stays.
 */
function withoutUnavailableApps(config, available = {}) {
  if (!config || typeof config !== 'object' || !Array.isArray(config.apps)) return config;
  const off = new Set(Object.keys(available).filter((id) => available[id] === false));
  if (!off.size) return config;
  const apps = config.apps.filter((tile) => !off.has(appOf(tile)));
  return apps.length === config.apps.length ? config : { ...config, apps };
}

module.exports = { appOf, withoutUnavailableApps };
