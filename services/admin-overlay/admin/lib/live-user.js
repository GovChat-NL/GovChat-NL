"use strict";

const crypto = require("node:crypto");

// Who is the user, according to LibreChat right now? The browser sends its
// short-lived LibreChat access token as a bearer token; LibreChat answers
// for it, so a logout, a deleted account or a ban takes effect within the
// cache time. A refresh-token cookie alone is not enough: its signature
// stays valid after a logout or a ban.
function createLiveUserCheck({ resolveUser, ttlMs = 60000, maxEntries = 5000, now = () => Date.now() }) {
  if (typeof resolveUser !== "function") throw new TypeError("resolveUser is required");
  const cache = new Map();
  return async function liveUser(req) {
    const auth = String(req.get?.("authorization") || req.headers?.authorization || "").trim();
    if (!/^Bearer \S+$/i.test(auth)) return null;
    // Only a hash of the token is kept, and only for a short while.
    const key = crypto.createHash("sha256").update(auth).digest("hex");
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.user;
    cache.delete(key);
    const user = await resolveUser(req);
    if (!user) return null;
    if (cache.size >= maxEntries) cache.clear();
    cache.set(key, { user, expires: now() + ttlMs });
    return user;
  };
}

module.exports = { createLiveUserCheck };
