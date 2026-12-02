"use strict";

const crypto = require("node:crypto");
const http = require("node:http");
const SHAPE = /^[A-Za-z0-9_-]{43}$/;
const HEADER = "x-govchat-manual-handle";
const REQUEST = "x-govchat-manual-request";
const BINDING = "x-govchat-manual-binding";
const same = (a, b) => typeof a === "string" && typeof b === "string" &&
  crypto.timingSafeEqual(crypto.createHash("sha256").update(a).digest(), crypto.createHash("sha256").update(b).digest());

// Only the native process holds original access tokens. Opaque transport handles
// cannot encode a role, token, user ID or a permission chosen by a tool/model.
function createAuthority({ context, token, now = Date.now, ttl = 180000, maximum = 2000 }) {
  const records = new Map();
  const random = () => crypto.randomBytes(32).toString("base64url");
  function revoke(handle) {
    const entry = records.get(handle);
    records.delete(handle);
    if (entry?.children) for (const child of entry.children) records.delete(child);
    if (entry?.parent) records.get(entry.parent)?.children.delete(handle);
  }
  function prune() { for (const [key, value] of records) if (value.expires <= now()) revoke(key); }
  async function issue(req) {
    if (!token || !req?.user || !/^Bearer [^\s]{1,8192}$/i.test(req.headers?.authorization || "")) return null;
    let closed = req.aborted === true || req.res?.destroyed === true, handle;
    const close = () => { closed = true; if (handle) revoke(handle); };
    req.res?.once?.("close", close);
    try {
      const trusted = await context.user({ get: name => req.headers[name.toLowerCase()] });
      const id = req.user.id?.toString?.() || req.user._id?.toString?.();
      if (!trusted || trusted.userId !== id) throw new Error("Manual identity verification failed");
      if (closed) return null;
      prune();
      if (records.size >= maximum) throw new Error("Manual request capacity exhausted");
      handle = random(); const request = random();
      // Retain the bounded native-signed identity JWT for every later native
      // revalidation. Omitting its dots/length breaks OpenID strategy selection
      // at bind/resolve even when the initial request was authenticated.
      const cookie = String(req.headers.cookie || "").slice(0, 8192).split(";").map(value => value.trim()).filter(value =>
        /^token_provider=[A-Za-z0-9_-]{1,100}$/.test(value) || /^openid_user_id=[A-Za-z0-9_.-]{1,2048}$/.test(value)
      ).join("; ");
      const rawUserAgent = String(req.headers["user-agent"] || "");
      const userAgent = rawUserAgent.length <= 512 && !/[\r\n]/.test(rawUserAgent) ? rawUserAgent : "";
      records.set(handle, { authorization: req.headers.authorization, cookie, userAgent, id, request, expires: now() + ttl, binding: null, reads: 0, children: new Set(), invocations: 0 });
      // Replays after the original native response closes are rejected, including
      // cancellation. Do not remove on request-body 'end': the answer is still running.
      return { handle, request };
    } finally {
      if (!handle) req.res?.removeListener?.("close", close);
    }
  }
  // Native-process-only minting, never exposed by the private HTTP server.
  // Each provider HTTP attempt gets one binding; all attempts retain the exact
  // original deadline and are revoked with their owned native generation.
  function fork(proof) {
    prune();
    const parent = records.get(proof?.handle);
    if (!parent || parent.parent || parent.binding !== null || !same(parent.request, proof?.request) || parent.invocations >= 64) throw new Error("Manual invocation authority unavailable");
    if (records.size >= maximum) throw new Error("Manual request capacity exhausted");
    const handle = random(), request = random();
    parent.invocations++;
    parent.children.add(handle);
    records.set(handle, { authorization: parent.authorization, cookie: parent.cookie, userAgent: parent.userAgent,
      id: parent.id, expires: parent.expires, request, binding: null, reads: 0, parent: proof.handle });
    return { handle, request };
  }
  async function operate(action, body, authorization) {
    if (!token || !same(authorization, "Bearer " + token)) return null;
    if (!body || Array.isArray(body) || Object.keys(body).some(k => !["handle", "request", "binding"].includes(k)) ||
        ![body.handle, body.request, body.binding].every(v => typeof v === "string" && SHAPE.test(v))) return null;
    prune();
    const entry = records.get(body.handle);
    if (!entry || !same(entry.request, body.request)) return null;
    if (action === "bind") {
      if (entry.binding !== null) return null; // exactly one bridge invocation
      entry.binding = body.binding;
    } else if (action !== "resolve" || !same(entry.binding, body.binding) || entry.reads++ >= 64) return null;
    if (action === "resolve" && entry.parent) {
      const parent = records.get(entry.parent);
      if (!parent || parent.reads++ >= 64) return null;
    }
    const trusted = await context.user({ get: name => name.toLowerCase() === "authorization" ? entry.authorization : name.toLowerCase() === "cookie" ? entry.cookie : name.toLowerCase() === "user-agent" ? entry.userAgent : undefined });
    // Verification is asynchronous: expiry or lifecycle revocation during that
    // read must not turn an already closed proof into a successful response.
    if (records.get(body.handle) !== entry || entry.expires <= now()) { revoke(body.handle); return null; }
    if (!trusted || trusted.userId !== entry.id) { revoke(body.handle); return null; }
    return action === "bind" ? { ok: true } : { ok: true, context: trusted };
  }
  function server() {
    return http.createServer(async (req, res) => {
      res.setHeader("cache-control", "private, no-store");
      res.setHeader("content-type", "application/json");
      res.setHeader("connection", "close");
      const deny = () => { res.statusCode = 401; res.end('{"ok":false}'); };
      if (req.method !== "POST" || !["/bind", "/resolve"].includes(req.url) || req.headers["content-type"] !== "application/json") return deny();
      let size = 0, chunks = [];
      try {
        for await (const chunk of req) { size += chunk.length; if (size > 1024) { res.statusCode = 413; res.end('{"ok":false}'); return; } chunks.push(chunk); }
        const answer = await operate(req.url.slice(1), JSON.parse(Buffer.concat(chunks).toString("utf8")), req.headers.authorization);
        if (!answer) return deny();
        res.end(JSON.stringify(answer));
      } catch { deny(); }
    });
  }
  return { issue, fork, operate, server, size: () => { prune(); return records.size; } };
}

async function contact(base, action, proof, token, fetchImpl = fetch) {
  if (!token || ![proof?.handle, proof?.request, proof?.binding].every(v => typeof v === "string" && SHAPE.test(v))) throw new Error("Manual request proof missing");
  const response = await fetchImpl(base.replace(/\/$/, "") + "/" + action, { method: "POST", redirect: "error",
    signal: AbortSignal.timeout(5000), headers: { authorization: "Bearer " + token, "content-type": "application/json" }, body: JSON.stringify(proof) });
  if (!response.ok) throw new Error("Manual request proof rejected");
  const text = await response.text(); if (text.length > 20000) throw new Error("Manual context oversized");
  const value = JSON.parse(text); if (value.ok !== true) throw new Error("Manual context rejected");
  return value;
}
module.exports = { createAuthority, contact, SHAPE, HEADER, REQUEST, BINDING };
