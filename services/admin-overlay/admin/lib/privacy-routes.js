"use strict";

// AVG-verzoeken in het beheerpaneel: een gebruiker opzoeken, zien wat
// GovChat-NL van die persoon bewaart, alles exporteren of alles verwijderen.
// LibreChat-gegevens lopen via de werker (lib/privacy-queue.js), gegevens van
// de apps in dit paneel via lib/privacy-sources.js. Zie docs/avg-verzoeken.md.

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const rateLimit = require("express-rate-limit");
const { Zip, ZipDeflate } = require("fflate");
const { sameOriginWrite } = require("./admin-security");
const { LIBRECHAT_LABELS, OUTSIDE_SCOPE } = require("./privacy-sources");

const USER_ID = /^[a-f0-9]{24}$/i;
const JOB_ID = /^[a-f0-9-]{36}$/;
const JOB_TTL_MS = 60 * 60 * 1000;

/** Korte, niet terug te rekenen code voor een gebruiker in het logboek. */
function subjectCode(userId) {
  return crypto.createHash("sha256").update(`govchat-avg\n${userId}`).digest("hex").slice(0, 8);
}

function safeSegment(value, fallback) {
  const text = String(value || "").normalize("NFKC").replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 80);
  return text.replace(/^\.+/, "") || fallback;
}

function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function messageText(message) {
  if (typeof message.text === "string" && message.text.trim()) return message.text;
  if (Array.isArray(message.content)) {
    return message.content.map(part => (part && part.type === "text" && typeof part.text === "string") ? part.text : (part && part.type ? `[${part.type}]` : "")).filter(Boolean).join("\n");
  }
  return "";
}

/** Een leesbare versie van elk gesprek, naast de volledige JSON. */
function readableConversations(collectionsDir) {
  const conversations = readJsonFile(path.join(collectionsDir, "Conversation.json")) || [];
  const messages = readJsonFile(path.join(collectionsDir, "Message.json")) || [];
  const byConversation = new Map();
  for (const message of messages) {
    const list = byConversation.get(message.conversationId) || [];
    list.push(message);
    byConversation.set(message.conversationId, list);
  }
  const used = new Set();
  const out = [];
  for (const conversation of conversations) {
    const list = (byConversation.get(conversation.conversationId) || []).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const date = String(conversation.createdAt || "").slice(0, 10) || "onbekend";
    let name = `${date} ${safeSegment(conversation.title, "Gesprek")}`;
    for (let i = 2; used.has(name); i++) name = `${date} ${safeSegment(conversation.title, "Gesprek")} (${i})`;
    used.add(name);
    const lines = [`# ${conversation.title || "Gesprek"}`, "", `Gestart: ${conversation.createdAt || "onbekend"}`, ""];
    for (const message of list) {
      lines.push(`## ${message.isCreatedByUser ? "Gebruiker" : (message.sender || "Assistent")} (${message.createdAt || ""})`, "", messageText(message), "");
    }
    out.push({ name: `${name}.md`, data: lines.join("\n") });
  }
  return out;
}

function readme({ user, exportedAt, outside }) {
  return [
    "Export van persoonsgegevens uit GovChat-NL",
    "==========================================",
    "",
    `Gemaakt op: ${exportedAt}`,
    `Account: ${user?.name || ""} <${user?.email || ""}>`,
    "",
    "Indeling",
    "--------",
    "chat/account.json            Het account, zonder wachtwoord en beveiligingscodes.",
    "chat/<onderdeel>.json        Alles uit de chat per onderdeel, zoals gesprekken en berichten.",
    "chat/gesprekken/             Elk gesprek als leesbare tekst.",
    "chat/bestanden/              Bestanden die zijn geüpload of gemaakt.",
    "apps/<app>/                  Gegevens uit de apps, zoals Transcriptie en Vertaler.",
    "overzicht.json               Wat er in deze export zit, en wat niet kon worden meegenomen.",
    "",
    "Van sleutels en aanmeldsessies staat alleen vermeld dat ze bestaan, niet de waarde.",
    "",
    "Niet in deze export",
    "-------------------",
    ...outside.map(item => `- ${item.label}: ${item.description}`),
    "",
  ].join("\n");
}

function registerPrivacyRoutes(app, { queue, sources, isAuthenticated, requireAdminPage, sendView, audit = () => {}, sessionOf = () => "", actorOf = () => "", mayUse = () => true, now = () => Date.now() }) {
  const base = "/api/admin/privacy";
  const jobs = new Map();
  const limiter = rateLimit({ windowMs: 60_000, limit: 120, standardHeaders: "draft-7", legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: "Te veel verzoeken; probeer het zo opnieuw" } });

  if (requireAdminPage && sendView) app.get("/avg-verzoeken", requireAdminPage, (req, res) => sendView(res, "avg-verzoeken.html", {}));
  app.use(base, limiter, (req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (!isAuthenticated(req)) return res.status(401).json({ error: "Beheerderssessie vereist" });
    // Inzage en verwijdering raken persoonsgegevens: alleen volledig beheer, ook voor lezen.
    if (!mayUse(req)) return res.status(403).json({ error: "Alleen een beheerder met volledig beheer kan AVG-verzoeken afhandelen" });
    if (req.method !== "GET" && !sameOriginWrite(req)) return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
    next();
  }, express.json({ limit: "4kb", strict: true }));
  app.use(base, (err, req, res, next) => (err ? res.status(400).json({ error: "Ongeldige invoer" }) : next()));

  const fail = (res, error) => res.status(error.status || 500).json({ error: error.message || "Er ging iets mis", code: error.code || "FAILED" });
  const userIdOf = (req, res) => {
    const id = String(req.body?.userId || "").trim();
    if (!USER_ID.test(id)) { res.status(400).json({ error: "Kies eerst een gebruiker" }); return null; }
    return id.toLowerCase();
  };
  function prune() {
    for (const [id, job] of jobs) if (now() - job.createdAt > JOB_TTL_MS) { if (job.workerId) queue.discard(job.workerId); jobs.delete(id); }
  }
  function newJob(fields) {
    prune();
    const job = { id: crypto.randomUUID(), createdAt: now(), ...fields };
    jobs.set(job.id, job);
    return job;
  }
  function jobOf(req, res) {
    const job = JOB_ID.test(req.params.id) ? jobs.get(req.params.id) : null;
    if (!job) res.status(404).json({ error: "Dit verzoek is niet (meer) bekend. Start het opnieuw." });
    return job;
  }

  app.get(`${base}/status`, (req, res) => {
    res.json({ worker: queue.workerStatus(), sources: sources.sources.map(({ id, label, description }) => ({ id, label, description })), outside: OUTSIDE_SCOPE });
  });

  app.post(`${base}/search`, async (req, res) => {
    const query = String(req.body?.query || "").trim();
    if (query.length < 2 || query.length > 200) return res.status(400).json({ error: "Vul minstens twee tekens in" });
    try { res.json({ users: (await queue.ask("search", { query })).users || [] }); }
    catch (error) { fail(res, error); }
  });

  app.post(`${base}/overview`, async (req, res) => {
    const userId = userIdOf(req, res);
    if (!userId) return;
    try {
      const found = await queue.ask("inventory", { userId });
      res.json({
        user: found.user,
        chat: found.owned.map(item => ({ ...item, label: LIBRECHAT_LABELS[item.model] || item.model })),
        memberships: found.memberships || [],
        references: found.references || [],
        storage: found.storage || [],
        apps: sources.count(userId),
        outside: OUTSIDE_SCOPE,
      });
    } catch (error) { fail(res, error); }
  });

  app.post(`${base}/export`, async (req, res) => {
    const userId = userIdOf(req, res);
    if (!userId) return;
    try {
      if (!queue.workerStatus().active) throw Object.assign(new Error("De werker govchat-retention is niet actief; een export kan nu niet worden gemaakt."), { status: 503, code: "WORKER_UNAVAILABLE" });
      const job = newJob({ kind: "export", userId, workerId: queue.submit("export", { userId }) });
      res.status(202).json({ job: job.id });
    } catch (error) { fail(res, error); }
  });

  app.post(`${base}/delete`, async (req, res) => {
    const userId = userIdOf(req, res);
    if (!userId) return;
    try {
      if (!queue.workerStatus().active) throw Object.assign(new Error("De werker govchat-retention is niet actief; er is niets verwijderd."), { status: 503, code: "WORKER_UNAVAILABLE" });
      const found = await queue.ask("inventory", { userId });
      const expected = String(found.user?.email || userId).trim().toLowerCase();
      if (String(req.body?.confirm || "").trim().toLowerCase() !== expected) {
        return res.status(400).json({ error: "Typ ter bevestiging het e-mailadres van de gebruiker over.", code: "CONFIRM_MISMATCH" });
      }
      // Eerst de chat, dan de apps: zo stopt een mislukte start van de werker alles.
      const job = newJob({ kind: "delete", userId, workerId: queue.submit("delete", { userId }), session: sessionOf(req), actor: actorOf(req), ip: req.ip });
      job.apps = await sources.removeAll(userId);
      res.status(202).json({ job: job.id });
    } catch (error) { fail(res, error); }
  });

  app.get(`${base}/jobs/:id`, (req, res) => {
    const job = jobOf(req, res);
    if (!job) return;
    const result = queue.read(job.workerId);
    if (!result) return res.json({ id: job.id, kind: job.kind, status: "bezig" });
    if (!result.ok) return res.json({ id: job.id, kind: job.kind, status: "mislukt", error: result.error?.message || "Het verzoek is mislukt" });
    if (job.kind === "export") {
      return res.json({ id: job.id, kind: job.kind, status: result.found === false ? "mislukt" : "klaar", error: result.found === false ? "Deze gebruiker bestaat niet (meer)." : undefined,
        collections: result.collections?.length || 0, files: result.files?.length || 0 });
    }
    const appsLeft = sources.count(job.userId).filter(item => item.count !== 0);
    const appsOk = (job.apps || []).every(item => item.ok) && appsLeft.length === 0;
    const complete = Boolean(result.complete) && appsOk;
    if (!job.audited) {
      job.audited = true;
      audit({ event: "AVG-verwijdering", detail: `gebruiker ${subjectCode(job.userId)}, ${complete ? "volledig" : "niet volledig"}`, status: complete ? 200 : 500, session: job.session, actor: job.actor, ip: job.ip });
    }
    res.json({
      id: job.id, kind: job.kind, status: "klaar", complete,
      chat: { steps: result.steps || [], remaining: (result.remaining || []).map(item => ({ ...item, label: LIBRECHAT_LABELS[item.model] || item.model })), storage: result.storage || [], memberships: result.memberships || [], references: result.references || [] },
      apps: job.apps || [], appsLeft,
      outside: OUTSIDE_SCOPE,
    });
  });

  app.get(`${base}/jobs/:id/download`, async (req, res) => {
    const job = jobOf(req, res);
    if (!job) return;
    const result = job.kind === "export" ? queue.read(job.workerId) : null;
    if (!result?.ok || result.found === false) return res.status(409).json({ error: "De export is nog niet klaar" });
    const exportedAt = new Date(now()).toISOString();
    const resultDir = queue.resultDir(job.workerId);
    const apps = await sources.exportAll(job.userId);
    const name = `avg-export-${subjectCode(job.userId)}-${exportedAt.slice(0, 10)}.zip`;
    res.set("Content-Type", "application/zip");
    res.set("Content-Disposition", `attachment; filename="${name}"`);
    let failed = false;
    const zip = new Zip((error, chunk, final) => {
      if (error) { failed = true; res.destroy(error); return; }
      res.write(Buffer.from(chunk));
      if (final) res.end();
    });
    const add = (entryName, data) => {
      const file = new ZipDeflate(entryName, { level: 6 });
      zip.add(file);
      file.push(typeof data === "string" ? Buffer.from(data, "utf8") : data, true);
    };
    try {
      add("LEESMIJ.txt", readme({ user: result.user, exportedAt, outside: OUTSIDE_SCOPE }));
      add("chat/account.json", JSON.stringify(result.account || {}, null, 2));
      const collectionsDir = path.join(resultDir, "collections");
      for (const item of result.collections || []) add(`chat/${safeSegment(item.model, "onderdeel")}.json`, fs.readFileSync(path.join(collectionsDir, `${item.model}.json`)));
      for (const entry of readableConversations(collectionsDir)) add(`chat/gesprekken/${entry.name}`, entry.data);
      for (const file of result.files || []) {
        if (file.path) add(`chat/${file.path}`, fs.readFileSync(path.join(resultDir, "files", path.basename(file.path))));
      }
      for (const source of apps) for (const entry of source.entries) add(`apps/${source.id}/${String(entry.name).split("/").map(part => safeSegment(part, "bestand")).join("/")}`, entry.data);
      add("overzicht.json", JSON.stringify({
        gemaaktOp: exportedAt,
        account: result.user,
        chat: (result.collections || []).map(item => ({ onderdeel: LIBRECHAT_LABELS[item.model] || item.model, collectie: item.collection, aantal: item.count })),
        bestandenNietMeegenomen: (result.files || []).filter(file => !file.path).map(file => ({ bestand: file.filename, reden: file.niet_meegenomen })),
        apps: apps.map(source => ({ app: source.label, bestanden: source.entries.length, ...(source.error ? { fout: source.error } : {}) })),
        nietInDezeExport: OUTSIDE_SCOPE.map(item => item.label),
      }, null, 2));
      zip.end();
    } catch (error) {
      failed = true;
      zip.terminate();
      if (!res.headersSent) return res.status(500).json({ error: "De export kon niet worden samengesteld" });
      res.destroy(error);
    }
    if (!failed) {
      audit({ event: "AVG-inzage", detail: `gebruiker ${subjectCode(job.userId)}, export gedownload`, status: 200, session: sessionOf(req), actor: actorOf(req), ip: req.ip });
      queue.discard(job.workerId);
      jobs.delete(job.id);
    }
  });

  return { jobs };
}

module.exports = { readableConversations, registerPrivacyRoutes, subjectCode };
