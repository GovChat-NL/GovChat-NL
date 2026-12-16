"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { unzipSync, strFromU8 } = require("fflate");
const { createPrivacyQueue } = require("../../services/admin-overlay/admin/lib/privacy-queue");
const { createPrivacySources } = require("../../services/admin-overlay/admin/lib/privacy-sources");
const { readableConversations, registerPrivacyRoutes, subjectCode } = require("../../services/admin-overlay/admin/lib/privacy-routes");

const ANNA = "aaaaaaaaaaaaaaaaaaaaaaaa";

// Plays the part of the worker govchat-retention: answers every request in the queue folder.
function fakeWorker(dir, { complete = true } = {}) {
  const requests = path.join(dir, "requests");
  const results = path.join(dir, "results");
  fs.mkdirSync(requests, { recursive: true });
  fs.mkdirSync(results, { recursive: true });
  const handled = [];
  const beat = () => fs.writeFileSync(path.join(dir, "worker.json"), JSON.stringify({ at: new Date().toISOString() }));
  beat();
  const timer = setInterval(() => {
    beat();
    for (const name of fs.readdirSync(requests).filter(n => n.endsWith(".json"))) {
      const request = JSON.parse(fs.readFileSync(path.join(requests, name), "utf8"));
      fs.rmSync(path.join(requests, name));
      handled.push(request);
      const out = path.join(results, request.id);
      fs.mkdirSync(out, { recursive: true });
      const user = { id: ANNA, name: "Anna Voorbeeld", email: "anna@example.test" };
      let result;
      if (request.action === "search") result = { users: request.query.includes("anna") ? [user] : [] };
      else if (request.action === "inventory") result = { user, owned: [{ model: "Conversation", collection: "conversations", count: 1 }], references: [], memberships: [], storage: [] };
      else if (request.action === "export") {
        fs.mkdirSync(path.join(out, "collections"));
        fs.mkdirSync(path.join(out, "files"));
        fs.writeFileSync(path.join(out, "collections", "Conversation.json"), JSON.stringify([{ conversationId: "c1", title: "Vraag over verlof", createdAt: "2026-03-01T10:00:00.000Z" }]));
        fs.writeFileSync(path.join(out, "collections", "Message.json"), JSON.stringify([
          { conversationId: "c1", isCreatedByUser: true, text: "Hoeveel verlofdagen heb ik?", createdAt: "2026-03-01T10:00:00.000Z" },
          { conversationId: "c1", sender: "GovChat", content: [{ type: "text", text: "Dat staat in je rooster." }], createdAt: "2026-03-01T10:00:05.000Z" },
        ]));
        fs.writeFileSync(path.join(out, "files", "f1-notitie.txt"), "inhoud");
        result = { found: true, user, account: { email: user.email }, collections: [{ model: "Conversation", collection: "conversations", count: 1 }, { model: "Message", collection: "messages", count: 2 }],
          files: [{ filename: "notitie.txt", path: "bestanden/f1-notitie.txt" }, { filename: "groot.pdf", niet_meegenomen: "bestand te groot voor de export" }] };
      } else result = { steps: [{ step: "account", ok: true, count: 1 }], complete, remaining: complete ? [] : [{ model: "File", collection: "files", count: 1 }], storage: [], memberships: [], references: [] };
      fs.writeFileSync(path.join(out, "result.json"), JSON.stringify({ id: request.id, action: request.action, ok: true, ...result }));
    }
  }, 20);
  return { handled, stop: () => clearInterval(timer) };
}

function memorySource(items) {
  const data = new Map(Object.entries(items));
  return {
    privacyCount: user => (data.get(user) || []).length,
    privacyExport: user => (data.get(user) || []).map((text, i) => ({ name: `item-${i}.json`, data: text })),
    privacyRemove: user => { const n = (data.get(user) || []).length; data.delete(user); return n; },
  };
}

async function start(t, { complete = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-avg-routes-"));
  const worker = fakeWorker(root, { complete });
  const audits = [];
  const app = express();
  registerPrivacyRoutes(app, {
    queue: createPrivacyQueue({ dir: root, pollMs: 10 }),
    sources: createPrivacySources({ vertaler: memorySource({ [ANNA]: ['{"tekst":"vertaling van Anna"}'] }), rondleiding: memorySource({ [ANNA]: ["{}"], other: ["{}"] }) }),
    isAuthenticated: req => req.get("x-test-session") === "ok",
    requireAdminPage: (req, res, next) => next(),
    sendView: (res, name) => res.send(name),
    audit: entry => audits.push(entry),
    sessionOf: () => "abcd1234",
    actorOf: () => "Testbeheerder",
    mayUse: req => req.get("x-test-role") !== "lezen",
  });
  const server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(() => { worker.stop(); server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const call = async (route, body, headers = {}) => {
    const response = await fetch(base + route, body === undefined ? { headers: { "x-test-session": "ok", ...headers } } : {
      method: "POST", headers: { "x-test-session": "ok", "content-type": "application/json", ...headers }, body: JSON.stringify(body),
    });
    return response;
  };
  const waitJob = async (id) => {
    for (let i = 0; i < 200; i++) {
      const job = await (await call(`/api/admin/privacy/jobs/${id}`)).json();
      if (job.status !== "bezig") return job;
      await new Promise(r => setTimeout(r, 20));
    }
    throw new Error("job did not finish");
  };
  return { base, call, waitJob, worker, audits, root };
}

test("only an administrator session can use the routes, and writes must come from the same site", async (t) => {
  const { base, call } = await start(t);
  assert.equal((await fetch(`${base}/api/admin/privacy/status`)).status, 401);
  // Een rol zonder volledig beheer (ook alleen lezen) ziet en doet niets met persoonsgegevens.
  assert.equal((await call("/api/admin/privacy/status", undefined, { "x-test-role": "lezen" })).status, 403);
  assert.equal((await call("/api/admin/privacy/search", { query: "anna" }, { "x-test-role": "lezen" })).status, 403);
  assert.equal((await call("/api/admin/privacy/search", { query: "anna" }, { "sec-fetch-site": "cross-site" })).status, 403);
  const status = await (await call("/api/admin/privacy/status")).json();
  assert.equal(status.worker.active, true);
  assert.deepEqual(status.sources.map(s => s.id), ["vertaler", "rondleiding"]);
  assert.ok(status.outside.some(item => item.id === "backups"));
});

test("search and overview combine the chat and the apps", async (t) => {
  const { call } = await start(t);
  assert.equal((await call("/api/admin/privacy/search", { query: "a" })).status, 400);
  const { users } = await (await call("/api/admin/privacy/search", { query: "anna" })).json();
  assert.deepEqual(users.map(u => u.id), [ANNA]);
  assert.equal((await call("/api/admin/privacy/overview", { userId: "../x" })).status, 400);
  const overview = await (await call("/api/admin/privacy/overview", { userId: ANNA })).json();
  assert.deepEqual(overview.chat, [{ model: "Conversation", collection: "conversations", count: 1, label: "Gesprekken" }]);
  assert.deepEqual(overview.apps.map(a => `${a.id}:${a.count}`), ["vertaler:1", "rondleiding:1"]);
});

test("the export is one ZIP with the chat, readable conversations, files and the apps; it is gone after downloading", async (t) => {
  const { call, waitJob, audits, root } = await start(t);
  const started = await call("/api/admin/privacy/export", { userId: ANNA });
  assert.equal(started.status, 202);
  const { job } = await started.json();
  const done = await waitJob(job);
  assert.equal(done.status, "klaar");
  const download = await call(`/api/admin/privacy/jobs/${job}/download`);
  assert.equal(download.status, 200);
  assert.match(download.headers.get("content-disposition"), new RegExp(`avg-export-${subjectCode(ANNA)}-`));
  assert.doesNotMatch(download.headers.get("content-disposition"), /anna/i, "no name in the file name");
  const files = unzipSync(new Uint8Array(await download.arrayBuffer()));
  const names = Object.keys(files).sort();
  assert.ok(names.includes("LEESMIJ.txt"));
  assert.ok(names.includes("chat/Conversation.json"));
  assert.ok(names.includes("chat/bestanden/f1-notitie.txt"));
  assert.ok(names.includes("apps/vertaler/item-0.json"));
  const readable = strFromU8(files["chat/gesprekken/2026-03-01 Vraag over verlof.md"]);
  assert.match(readable, /Hoeveel verlofdagen heb ik\?/);
  assert.match(readable, /Dat staat in je rooster\./);
  const summary = JSON.parse(strFromU8(files["overzicht.json"]));
  assert.deepEqual(summary.bestandenNietMeegenomen, [{ bestand: "groot.pdf", reden: "bestand te groot voor de export" }]);
  assert.ok(summary.nietInDezeExport.includes("Back-ups en momentopnamen"));
  assert.deepEqual(audits.map(a => [a.event, a.detail]), [["AVG-inzage", `gebruiker ${subjectCode(ANNA)}, export gedownload`]]);
  assert.deepEqual(fs.readdirSync(path.join(root, "results")), [], "the worker result is removed after the download");
  assert.equal((await call(`/api/admin/privacy/jobs/${job}/download`)).status, 404);
});

test("delete needs the e-mail address as confirmation, removes the apps and reports a complete check", async (t) => {
  const { call, waitJob, audits, worker } = await start(t);
  const refused = await call("/api/admin/privacy/delete", { userId: ANNA, confirm: "iemand@example.test" });
  assert.equal(refused.status, 400);
  assert.equal(worker.handled.some(r => r.action === "delete"), false);
  const started = await call("/api/admin/privacy/delete", { userId: ANNA, confirm: " Anna@Example.test " });
  assert.equal(started.status, 202);
  const done = await waitJob((await started.json()).job);
  assert.equal(done.complete, true);
  assert.deepEqual(done.appsLeft, []);
  assert.deepEqual(done.apps.map(a => `${a.id}:${a.removed}`), ["vertaler:1", "rondleiding:1"]);
  const overview = await (await call("/api/admin/privacy/overview", { userId: ANNA })).json();
  assert.ok(overview.apps.every(a => a.count === 0));
  assert.deepEqual(audits.map(a => [a.event, a.detail, a.status]), [["AVG-verwijdering", `gebruiker ${subjectCode(ANNA)}, volledig`, 200]]);
});

test("a delete that leaves something behind is reported as not complete", async (t) => {
  const { call, waitJob, audits } = await start(t, { complete: false });
  const { job } = await (await call("/api/admin/privacy/delete", { userId: ANNA, confirm: "anna@example.test" })).json();
  const done = await waitJob(job);
  assert.equal(done.complete, false);
  assert.deepEqual(done.chat.remaining.map(r => r.label), ["Geüploade bestanden"]);
  assert.match(audits[0].detail, /niet volledig/);
  assert.equal(audits[0].actor, "Testbeheerder");
});

test("without a running worker nothing is deleted", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-avg-noworker-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  let removed = 0;
  const app = express();
  registerPrivacyRoutes(app, {
    queue: createPrivacyQueue({ dir: root, pollMs: 10 }),
    sources: createPrivacySources({ vertaler: { privacyCount: () => 1, privacyExport: () => [], privacyRemove: () => { removed++; return 1; } } }),
    isAuthenticated: () => true,
  });
  const server = await new Promise(resolve => { const s = app.listen(0, "127.0.0.1", () => resolve(s)); });
  t.after(() => server.close());
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/privacy/delete`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ userId: ANNA, confirm: "anna@example.test" }),
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /govchat-retention/);
  assert.equal(removed, 0);
});

test("readable conversations get unique, safe file names", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-avg-readable-"));
  fs.writeFileSync(path.join(dir, "Conversation.json"), JSON.stringify([
    { conversationId: "a", title: "../../etc/passwd", createdAt: "2026-01-01T00:00:00Z" },
    { conversationId: "b", title: "../../etc/passwd", createdAt: "2026-01-01T00:00:00Z" },
  ]));
  fs.writeFileSync(path.join(dir, "Message.json"), "[]");
  const names = readableConversations(dir).map(entry => entry.name);
  assert.equal(names.length, 2);
  assert.ok(names.every(name => !name.includes("/")));
  assert.notEqual(names[0], names[1]);
  fs.rmSync(dir, { recursive: true, force: true });
});
