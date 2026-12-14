"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { createAuthority, HEADER, REQUEST } = require("../../scripts/manual-request-authority");
const { wrapInvocationFetch } = require("../../scripts/librechat-manual-context-preload");

function fixture(options = {}) {
  const res = new EventEmitter();
  const req = { user: { id: "synthetic-user" }, headers: { authorization: "Bearer synthetic-access", cookie: "token_provider=openid; openid_user_id=synthetic.signed.selector" }, res };
  const authority = createAuthority({ token: "synthetic-service", context: { user: async read => {
    assert.equal(read.get("authorization"), req.headers.authorization);
    assert.equal(read.get("cookie"), req.headers.cookie);
    return { userId: req.user.id, capabilities: ["chat"], rights: [] };
  } }, ...options });
  const bind = proof => authority.operate("bind", proof, "Bearer synthetic-service");
  const resolve = proof => authority.operate("resolve", proof, "Bearer synthetic-service");
  return { authority, req, res, bind, resolve };
}

test("parallel native OpenAI chat and title attempts have separate single bindings and retain signed OpenID selectors", async () => {
  const { authority, req, res, bind, resolve } = fixture();
  const root = await authority.issue(req), proofs = [];
  const exported = require("openai"), OpenAI = exported.OpenAI || exported.default || exported;
  const headers = { [HEADER]: root.handle, [REQUEST]: root.request };
  const client = new OpenAI({ apiKey: "synthetic-key", baseURL: "http://n8n-openai-bridge:3333/v1", defaultHeaders: headers, maxRetries: 0,
    fetch: wrapInvocationFetch(async (_url, init) => {
      const h = new Headers(init.headers);
      const proof = { handle: h.get(HEADER), request: h.get(REQUEST), binding: (proofs.length ? "t" : "c").repeat(43) };
      proofs.push(proof);
      await new Promise(r => setImmediate(r));
      assert.deepEqual(await bind(proof), { ok: true });
      assert.equal((await resolve(proof)).context.userId, "synthetic-user");
      return new Response(JSON.stringify({ id: "synthetic", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content: "test" }, finish_reason: "stop" }] }), { status: 200, headers: { "content-type": "application/json" } });
    }, authority) });
  await Promise.all([client.chat.completions.create({ model: "synthetic", messages: [{ role: "user", content: "test" }] }), client.chat.completions.create({ model: "synthetic", messages: [{ role: "user", content: "title" }] })]);
  assert.equal(proofs.length, 2);
  assert.notEqual(proofs[0].handle, proofs[1].handle);
  for (const proof of proofs) { assert.notEqual(proof.handle, root.handle); assert.equal(await bind(proof), null); }
  assert.equal(headers[HEADER], root.handle);
  res.emit("close");
  for (const proof of proofs) assert.equal(await resolve(proof), null);
  assert.throws(() => authority.fork(root), /unavailable/);
  assert.equal(authority.size(), 0);
});

test("invocation fork preserves the original deadline, capacity and finite attempt budget", async () => {
  let clock = 0;
  const { authority, req, res, bind, resolve } = fixture({ now: () => clock });
  const root = await authority.issue(req);
  clock = 179999;
  const child = { ...authority.fork(root), binding: "b".repeat(43) };
  assert.deepEqual(await bind(child), { ok: true });
  assert.throws(() => authority.fork(child), /unavailable/);
  for (let n = 1; n < 64; n++) authority.fork(root);
  assert.throws(() => authority.fork(root), /unavailable/);
  clock = 180000;
  assert.equal(await resolve(child), null);
  assert.equal(authority.size(), 0);
  res.emit("close");
  const limited = fixture({ maximum: 1 });
  const limitedRoot = await limited.authority.issue(limited.req);
  assert.throws(() => limited.authority.fork(limitedRoot), /capacity/);
  limited.res.emit("close");
});

test("forged parents and wrong destinations fail closed; unrelated HTTP requests remain untouched", async () => {
  const { authority, req, res } = fixture();
  const root = await authority.issue(req);
  assert.throws(() => authority.fork({ ...root, request: "forged" }), /unavailable/);
  const send = wrapInvocationFetch((...args) => args, authority), init = { headers: { [HEADER]: root.handle, [REQUEST]: root.request } };
  assert.throws(() => send("https://untrusted.invalid/v1/chat/completions", init), /destination/);
  const ordinary = { headers: { "x-existing": "preserved" } };
  assert.equal(send("https://unrelated.invalid", ordinary)[1], ordinary);
  res.emit("close");
});

test("sibling model invocations share the original generation's total 64-read budget", async () => {
  const { authority, req, res, bind, resolve } = fixture();
  const root = await authority.issue(req);
  const a = { ...authority.fork(root), binding: "a".repeat(43) };
  const b = { ...authority.fork(root), binding: "b".repeat(43) };
  assert.deepEqual(await bind(a), { ok: true }); assert.deepEqual(await bind(b), { ok: true });
  for (let n = 0; n < 64; n++) assert.equal((await resolve(n % 2 ? a : b)).ok, true);
  assert.equal(await resolve(a), null); assert.equal(await resolve(b), null);
  res.emit("close");
});
