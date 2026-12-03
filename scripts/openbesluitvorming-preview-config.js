'use strict';

// Server-owned adapter settings, never inferred from model arguments or payload URLs.
function readPreviewConfig(env = {}) {
  const adapter = env.OBV_PREVIEW_ADAPTER || 'none';
  if (!['none', 'ibabs_public_portal'].includes(adapter)) throw new Error('OBV_PREVIEW_ADAPTER must be none or ibabs_public_portal');
  if (adapter === 'none') return { adapter, source_key: null, portal_url: null };
  const sourceKey = env.OBV_PREVIEW_SOURCE_KEY;
  const portalUrl = env.OBV_PREVIEW_PORTAL_URL;
  if (typeof sourceKey !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(sourceKey)) {
    throw new Error('OBV_PREVIEW_SOURCE_KEY requires 1-100 ASCII letters, digits, underscores or hyphens');
  }
  if (typeof portalUrl !== 'string' || !portalUrl.startsWith('https://')
      || !/^https:\/\/[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.bestuurlijkeinformatie\.nl\/?$/i.test(portalUrl)) {
    throw new Error('OBV_PREVIEW_PORTAL_URL requires https://<single-label>.bestuurlijkeinformatie.nl without credentials, port, path, query or fragment');
  }
  return { adapter, source_key: sourceKey, portal_url: portalUrl.replace(/\/$/, '').toLowerCase() };
}

module.exports = { readPreviewConfig };
