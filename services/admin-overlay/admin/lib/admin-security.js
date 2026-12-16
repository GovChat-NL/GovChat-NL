"use strict";

const crypto = require("node:crypto");

// Shared protections for the admin pages and the older admin routes in server.js.

// Values that shipped as an example or fallback at some point: never a real password.
const KNOWN_DEFAULT_PASSWORDS = new Set(["changeme", "change-me", "change_me", "admin", "password", "geheim123", "mijnwachtwoord"]);

function adminPasswordUsable(password) {
  return typeof password === "string" && password.length > 0 && !KNOWN_DEFAULT_PASSWORDS.has(password.toLowerCase());
}

// Compares in constant time without hashing: both values are padded to the
// same length first, so the comparison time does not depend on the content.
function passwordMatches(supplied, expected) {
  if (typeof supplied !== "string" || typeof expected !== "string" || !expected) return false;
  const given = Buffer.from(supplied, "utf8");
  const wanted = Buffer.from(expected, "utf8");
  const size = Math.max(given.length, wanted.length);
  const left = Buffer.alloc(size);
  const right = Buffer.alloc(size);
  given.copy(left);
  wanted.copy(right);
  return crypto.timingSafeEqual(left, right) && given.length === wanted.length;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

// JSON placed inside a <script> element. "<" would let stored text close the
// element; the line separators are not allowed in older script parsers.
function seedJSON(value) {
  return JSON.stringify(value).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
}

// A browser sends Origin with every cross-origin write and Sec-Fetch-Site with
// every request. Tools without either header (curl, tests) carry no ambient cookie risk.
function sameOriginWrite(req) {
  const site = req.get("sec-fetch-site");
  if (site && !["same-origin", "none"].includes(site)) return false;
  const origin = req.get("origin");
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    // TLS may end at the proxy in front of the panel, so compare the host only.
    return ["http:", "https:"].includes(parsed.protocol) && parsed.origin === origin && parsed.host === req.get("host");
  } catch { return false; }
}

// Defaults for every response; a route with its own stricter policy keeps it.
function securityHeaders(req, res, next) {
  res.set("X-Content-Type-Options", "nosniff");
  res.set("X-Frame-Options", "SAMEORIGIN");
  res.set("Referrer-Policy", "same-origin");
  next();
}

module.exports = { adminPasswordUsable, escapeHtml, passwordMatches, sameOriginWrite, securityHeaders, seedJSON };
