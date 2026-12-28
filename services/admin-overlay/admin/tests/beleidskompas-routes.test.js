"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createBeleidskompasHandlers } = require("../lib/beleidskompas/cases/case-routes");
const { HttpError } = require("../lib/beleidskompas/shared/errors");

/** A repository that records what it was asked and answers what the test says. */
function fakeRepository(answers = {}) {
  const calls = [];
  const make = (name) => async (args) => {
    calls.push({ name, args });
    const answer = answers[name];
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer(args) : answer;
  };
  return { calls, listCases: make("listCases"), getState: make("getState"), ensureCase: make("ensureCase"), setCaseText: make("setCaseText"), setTitle: make("setTitle"), setStarred: make("setStarred"), deleteCase: make("deleteCase"), addReport: make("addReport"), addTurn: make("addTurn"), setFactsheet: make("setFactsheet") };
}

const TOKEN = "store-secret";
const withToken = (req) => ({ headers: { authorization: `Bearer ${TOKEN}` }, params: {}, query: {}, body: {}, ...req });

test("every endpoint needs the store token, as bearer or in x-govchat-token", async () => {
  const handlers = createBeleidskompasHandlers({ repository: fakeRepository({ listCases: [] }), internalToken: TOKEN });
  assert.equal((await handlers.listCases({ headers: {}, query: { user_id: "u" } })).status, 401);
  assert.equal((await handlers.listCases({ headers: { authorization: "Bearer wrong" }, query: { user_id: "u" } })).status, 401);
  assert.equal((await handlers.listCases({ headers: { "x-govchat-token": TOKEN }, query: { user_id: "u" } })).status, 200);
  assert.equal((await handlers.listCases(withToken({ query: { user_id: "u" } }))).status, 200);
});

test("the page adds a document to its own case only, and removes one through the document repository", async () => {
  const asked = [];
  const documents = {
    uploadDocument: async (doc) => { asked.push(["upload", doc]); return { id: "7", filename: doc.filename, index_status: "pending" }; },
    deleteCaseDocument: async (args) => { asked.push(["delete", args]); },
  };
  const repository = fakeRepository({ getState: ({ caseId }) => (caseId === "conv-1" ? { id: "conv-1" } : null) });
  const handlers = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => ({ id: "user-a" }), getDocuments: () => documents });
  const body = { filename: "nota.pdf", mime_type: "application/pdf", content_base64: "QQ==", case_id: "conv-9" };

  // The case in the address counts, not one named in the body.
  assert.deepEqual(await handlers.addMyDocument({ headers: {}, params: { id: "conv-1" }, body }), { status: 200, body: { id: "7", filename: "nota.pdf", index_status: "pending" } });
  assert.deepEqual(asked, [["upload", { ...body, case_id: "conv-1" }]]);

  assert.equal((await handlers.addMyDocument({ headers: {}, params: { id: "conv-9" }, body })).status, 404);
  assert.equal(asked.length, 1);

  assert.deepEqual(await handlers.removeMyDocument({ headers: {}, params: { id: "conv-1", docId: "7" } }), { status: 200, body: { ok: true } });
  assert.deepEqual(asked[1], ["delete", { caseId: "conv-1", userId: "user-a", documentId: "7" }]);

  const loggedOut = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => null, getDocuments: () => documents });
  assert.equal((await loggedOut.addMyDocument({ headers: {}, params: { id: "conv-1" }, body })).status, 401);
});

test("the page stars its own case and takes the star away", async () => {
  const repository = fakeRepository({ setStarred: undefined });
  const handlers = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => ({ id: "user-a" }) });

  assert.deepEqual(await handlers.setMyStar({ headers: {}, params: { id: "conv-1" }, body: { starred: true, user_id: "user-b" } }), { status: 200, body: { starred: true } });
  assert.deepEqual(await handlers.setMyStar({ headers: {}, params: { id: "conv-1" }, body: {} }), { status: 200, body: { starred: false } });
  assert.deepEqual(repository.calls.map((c) => c.args), [{ caseId: "conv-1", userId: "user-a", starred: true }, { caseId: "conv-1", userId: "user-a", starred: false }]);

  const loggedOut = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => null });
  assert.equal((await loggedOut.setMyStar({ headers: {}, params: { id: "conv-1" }, body: { starred: true } })).status, 401);
});

test("the page deletes its own case, and a logged-out call is refused", async () => {
  const repository = fakeRepository({ deleteCase: undefined });
  const handlers = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => ({ id: "user-a" }) });
  assert.deepEqual(await handlers.deleteMyCase({ headers: {}, params: { id: "conv-1" } }), { status: 200, body: { ok: true } });
  assert.deepEqual(repository.calls.map((c) => c.args), [{ caseId: "conv-1", userId: "user-a" }]);
  const loggedOut = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => null });
  assert.equal((await loggedOut.deleteMyCase({ headers: {}, params: { id: "conv-1" } })).status, 401);
});

test("the page renames its own case, and an empty name is refused", async () => {
  const repository = fakeRepository({ setTitle: undefined });
  const handlers = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => ({ id: "user-a" }) });

  // The user comes from the login, not from the body.
  assert.deepEqual(await handlers.setMyTitle({ headers: {}, params: { id: "conv-1" }, body: { title: "  Speeltuin\n  Daalhof ", user_id: "user-b" } }), { status: 200, body: { title: "Speeltuin Daalhof" } });
  assert.deepEqual(repository.calls, [{ name: "setTitle", args: { caseId: "conv-1", userId: "user-a", title: "Speeltuin Daalhof" } }]);

  assert.equal((await handlers.setMyTitle({ headers: {}, params: { id: "conv-1" }, body: { title: " \n " } })).status, 400);
  assert.equal(repository.calls.length, 1);

  // A long name is cut at 60 characters.
  const long = await handlers.setMyTitle({ headers: {}, params: { id: "conv-1" }, body: { title: "a".repeat(59) + " bcd" } });
  assert.equal(long.body.title, "a".repeat(59));

  const loggedOut = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser: () => null });
  assert.equal((await loggedOut.setMyTitle({ headers: {}, params: { id: "conv-1" }, body: { title: "x" } })).status, 401);
});

test("without a repository or a token the endpoints answer 503, not 401", async () => {
  const noRepository = createBeleidskompasHandlers({ repository: null, internalToken: TOKEN });
  assert.equal((await noRepository.listCases(withToken({}))).status, 503);
  const noToken = createBeleidskompasHandlers({ repository: fakeRepository(), internalToken: "" });
  assert.equal((await noToken.listCases(withToken({}))).status, 503);
});

test("the live template needs the token but no repository", async () => {
  const getLive = async () => ({ version_id: "1", flow: { title: "T" }, settings: { default_model: "m" } });
  const handlers = createBeleidskompasHandlers({ repository: null, internalToken: TOKEN, getLive });
  assert.equal((await handlers.live({ headers: {} })).status, 401);
  assert.deepEqual(await handlers.live(withToken({})), { status: 200, body: await getLive() });
  assert.equal((await createBeleidskompasHandlers({ repository: null, internalToken: "", getLive }).live(withToken({}))).status, 503);
});

test("getCase passes the case, the user from the query and the turn limit to the repository, and answers an empty state for an unknown case", async () => {
  const repository = fakeRepository({ getState: (args) => (args.caseId === "conv-1" ? { id: "conv-1", reports: {} } : null) });
  const handlers = createBeleidskompasHandlers({ repository, internalToken: TOKEN });
  const found = await handlers.getCase(withToken({ params: { id: "conv-1" }, query: { user_id: "user-a", max_turns: "20" } }));
  assert.deepEqual(found, { status: 200, body: { id: "conv-1", reports: {} } });
  assert.deepEqual(repository.calls[0], { name: "getState", args: { caseId: "conv-1", userId: "user-a", maxTurns: "20" } });
  const missing = await handlers.getCase(withToken({ params: { id: "conv-9" }, query: { user_id: "user-a" } }));
  assert.deepEqual(missing, { status: 200, body: { id: "conv-9", case_text: null, reports: {}, turns: [] } });
});

test("the writes take the user and the fields from the body", async () => {
  const repository = fakeRepository({ setCaseText: { version: 1, unchanged: false }, addReport: { version: 2 }, addTurn: { seq: 3 }, setTitle: undefined });
  // Stands in for the citations: it puts a marker in place of the reference.
  const storeCitations = async ({ caseId, stepId, text }) => ({ text: `${text.replace(' [5: "Zin."]', "")} [^1] (${caseId}, ${stepId})` });
  const handlers = createBeleidskompasHandlers({ repository, internalToken: TOKEN, storeCitations });

  assert.deepEqual(await handlers.setText(withToken({ params: { id: "conv-1" }, body: { user_id: "user-a", text: "De casus." } })), { status: 200, body: { version: 1, unchanged: false } });
  assert.deepEqual(repository.calls[0].args, { caseId: "conv-1", userId: "user-a", text: "De casus." });

  // A report is stored with markers in place of its references, after its
  // case was made, and the answer has the text as it was stored.
  const report = await handlers.addReport(withToken({ params: { id: "conv-1" }, body: { user_id: "user-a", step_id: "stap1", substep_id: "1.1", text: 'Rapport [5: "Zin."]', retrieval_trace: { x: 1 } } }));
  assert.deepEqual(report, { status: 200, body: { version: 2, text: "Rapport [^1] (conv-1, stap1)" } });
  assert.deepEqual(repository.calls[1], { name: "ensureCase", args: { id: "conv-1", userId: "user-a" } });
  assert.deepEqual(repository.calls[2].args, { caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "Rapport [^1] (conv-1, stap1)", retrievalTrace: { x: 1 } });

  const turn = await handlers.addTurn(withToken({ params: { id: "conv-1" }, body: { user_id: "user-a", role: "assistant", step_id: "stap3", asked_from: "1.1", new_information: ["1.1"], kind: "instrumenten", data: { instruments: [] }, text: "Antwoord" } }));
  assert.deepEqual(turn, { status: 200, body: { seq: 3 } });
  assert.deepEqual(repository.calls[3].args, { caseId: "conv-1", userId: "user-a", role: "assistant", stepId: "stap3", askedFrom: "1.1", newInformation: ["1.1"], kind: "instrumenten", data: { instruments: [] }, text: "Antwoord" });

  assert.deepEqual(await handlers.setTitle(withToken({ params: { id: "conv-1" }, body: { user_id: "user-a", title: "Laadpalen" } })), { status: 200, body: { ok: true } });
});

test("an HttpError becomes its status, any other error a 500 without details", async () => {
  const handlers = createBeleidskompasHandlers({
    repository: fakeRepository({ addReport: new HttpError(400, "report text is required"), addTurn: new Error("connection refused: secret host") }),
    internalToken: TOKEN,
    storeCitations: async ({ text }) => ({ text }),
  });
  assert.deepEqual(await handlers.addReport(withToken({ params: { id: "conv-1" }, body: { user_id: "u" } })), { status: 400, body: { error: "report text is required" } });
  const original = console.error;
  console.error = () => {};
  try {
    assert.deepEqual(await handlers.addTurn(withToken({ params: { id: "conv-1" }, body: { user_id: "u", role: "user", text: "x" } })), { status: 500, body: { error: "Beleidskompas store error" } });
  } finally {
    console.error = original;
  }
});

test("the page's endpoints take the user from the LibreChat login, never from the request", async () => {
  const repository = fakeRepository({ listCases: [{ id: "conv-1" }], getState: (args) => (args.userId === "user-a" && args.caseId === "conv-1" ? { id: "conv-1" } : null) });
  const resolveUser = (req) => (req.cookies && req.cookies.refreshToken === "good" ? { id: "user-a" } : null);
  const handlers = createBeleidskompasHandlers({ repository, internalToken: TOKEN, resolveUser });

  // Not logged in: 401, also with a user_id in the query and a store token.
  assert.equal((await handlers.myCases({ headers: { authorization: `Bearer ${TOKEN}` }, query: { user_id: "user-a" }, cookies: {} })).status, 401);

  const logged = { headers: {}, cookies: { refreshToken: "good" }, query: { user_id: "user-b" }, params: {} };
  assert.deepEqual(await handlers.myCases(logged), { status: 200, body: [{ id: "conv-1" }] });
  assert.equal(repository.calls[0].args.userId, "user-a", "the user comes from the login, not from the query");

  assert.deepEqual(await handlers.myCase({ ...logged, params: { id: "conv-1" } }), { status: 200, body: { id: "conv-1" } });
  assert.deepEqual(await handlers.myCase({ ...logged, params: { id: "conv-9" } }), { status: 404, body: { error: "Unknown case" } });
});

test("the page's endpoints answer 503 without a repository", async () => {
  const handlers = createBeleidskompasHandlers({ repository: null, internalToken: TOKEN, resolveUser: () => ({ id: "user-a" }) });
  assert.equal((await handlers.myCases({ headers: {}, cookies: {} })).status, 503);
});

test("activity records explicit opens and the first report completing a substep", async (t) => {
  const events = [];
  t.mock.method(console, "log", (line) => events.push(JSON.parse(line)));
  let version = 0;
  const repository = fakeRepository({ getState: { id: "c" }, addReport: () => ({ version: ++version }) });
  const handlers = createBeleidskompasHandlers({
    repository, internalToken: TOKEN, resolveUser: () => ({ id: "owner" }),
    storeCitations: async () => ({ text: "private report" }),
  });
  const req = withToken({ params: { id: "c" }, body: { user_id: "owner", substep_id: "s1" } });
  await handlers.newCaseOpened(req);
  await handlers.myCase(req);
  await handlers.myCase({ ...req, query: { view: "open" }, body: { user_id: "someone-else" } });
  await handlers.getCase({ ...req, query: { report_substep: "s1" } });
  await handlers.addReport(req);
  await handlers.addReport(req);
  repository.addReport = async () => { throw new HttpError(503, "Store unavailable"); };
  assert.equal((await handlers.addReport(req)).status, 503);
  assert.deepEqual(events.map((e) => e.action), ["case.opened", "case.selected", "report.requested", "report.saved", "substep.completed", "report.saved", "report.save_failed"]);
  assert.equal(events[0].actor_id, "owner");
  assert.equal(events[0].case_id, undefined);
  assert.equal(events[1].case_id, "c");
  assert.equal(events[4].actor_role, "service");
  assert.ok(!JSON.stringify(events).includes("private report"));
});

test("the factsheet of a step is made from the reports of all its substeps and replaces the old one", async () => {
  const flow = { steps: [{ id: "stap1", nr: 1, title: "Probleem", factsheet_prompt: "Vat samen.", substeps: [{ id: "1.1", title: "A" }, { id: "1.2", title: "B" }, { id: "1.3", title: "C" }] }] };
  let reports = { "1.1": { text: "Een [^1]." }, "1.2": { text: "Twee." } };
  const repository = fakeRepository({
    getState: ({ caseId }) => (caseId === "conv-1" ? { id: "conv-1", reports } : null),
    setFactsheet: ({ stepId, text }) => ({ step_id: stepId, text, created_at: "t1" }),
  });
  const asked = [];
  const handlers = createBeleidskompasHandlers({
    repository,
    resolveUser: () => ({ id: "user-a" }),
    getLive: async () => ({ flow, settings: { default_model: "model-x" } }),
    storeCitations: async ({ text }) => ({ text: text.replace(" [^9]", "") }),
    writeFactsheet: async (args) => { asked.push(args); return "Kort [^1]. Verzonnen [^9]."; },
  });
  const make = (caseId, stepId) => handlers.makeMyFactsheet({ headers: {}, params: { id: caseId, stepId }, query: {}, body: {} });

  // A step with a substep without a report gets no factsheet, and the model is not asked.
  assert.deepEqual(await make("conv-1", "stap1"), { status: 400, body: { error: "Werk eerst deelstap 1.3 uit." } });
  assert.equal(asked.length, 0);
  assert.equal((await make("conv-1", "stap9")).status, 404);
  assert.equal((await make("conv-2", "stap1")).status, 404);

  reports = { ...reports, "1.3": { text: "Drie." } };
  assert.deepEqual(await make("conv-1", "stap1"), { status: 200, body: { step_id: "stap1", text: "Kort [^1]. Verzonnen.", created_at: "t1" } });
  assert.deepEqual(asked[0].reports, { "1.1": "Een [^1].", "1.2": "Twee.", "1.3": "Drie." });
  assert.equal(asked[0].model, "model-x");
  assert.equal(asked[0].step.factsheet_prompt, "Vat samen.");
  assert.deepEqual(repository.calls.at(-1), { name: "setFactsheet", args: { caseId: "conv-1", userId: "user-a", stepId: "stap1", text: "Kort [^1]. Verzonnen." } });
});

test("making a factsheet needs a LibreChat login, and a failing model stores nothing", async () => {
  const repository = fakeRepository({ getState: { id: "conv-1", reports: { "1.1": { text: "Een." } } } });
  const handlers = createBeleidskompasHandlers({
    repository,
    resolveUser: (req) => (req.headers.user ? { id: req.headers.user } : null),
    getLive: async () => ({ flow: { steps: [{ id: "stap1", nr: 1, title: "P", substeps: [{ id: "1.1", title: "A" }] }] }, settings: {} }),
    storeCitations: async ({ text }) => ({ text }),
    writeFactsheet: async () => { throw new Error("The chat model answered with status 500"); },
  });
  const req = (headers) => ({ headers, params: { id: "conv-1", stepId: "stap1" }, query: {}, body: {} });
  assert.equal((await handlers.makeMyFactsheet(req({}))).status, 401);
  assert.equal((await handlers.makeMyFactsheet(req({ user: "user-a" }))).status, 500);
  assert.ok(!repository.calls.some((c) => c.name === "setFactsheet"));
});

test("the page exports the Rapport or the Factsheet of its own case as Word or PDF", async () => {
  const repository = fakeRepository({ getState: ({ caseId }) => (caseId === "conv-1" ? { id: "conv-1", title: "T", reports: {}, factsheets: {}, turns: [] } : null) });
  const handlers = createBeleidskompasHandlers({
    repository,
    resolveUser: () => ({ id: "user-a" }),
    getLive: async () => ({ flow: { steps: [{ id: "stap1", nr: 1, title: "P", substeps: [{ id: "a", title: "A" }] }] } }),
    getCitations: async () => [],
  });
  const exportOf = (id, kind, format) => handlers.exportMyCase({ headers: {}, params: { id, kind, format }, query: {}, body: {} });
  const answer = await exportOf("conv-1", "factsheet", "pdf");
  assert.equal(answer.status, 200);
  assert.equal(answer.body.file.filename, "T - Factsheet.pdf");
  for (const format of ["pdf", "docx"]) {
    const both = await exportOf("conv-1", "both", format);
    assert.equal(both.status, 200);
    assert.equal(both.body.file.mime, "application/zip");
    assert.equal(both.body.file.filename, "T - Rapport en Factsheet.zip");
    const entries = require("fflate").unzipSync(both.body.file.content);
    assert.deepEqual(Object.keys(entries).sort(), [`Factsheet.${format}`, `Rapport.${format}`]);
    for (const entry of Object.values(entries)) {
      const signature = format === "pdf" ? "%PDF-" : "PK";
      assert.equal(Buffer.from(entry.subarray(0, signature.length)).toString(), signature);
    }
  }
  assert.equal((await exportOf("conv-1", "rapport", "txt")).status, 404);
  assert.equal((await exportOf("conv-1", "samenvatting", "pdf")).status, 404);
  assert.equal((await exportOf("conv-2", "rapport", "docx")).status, 404);
  assert.equal((await exportOf("conv-1", "gesprek", "pdf")).status, 200);
  assert.deepEqual(repository.calls.at(-1).args, { caseId: "conv-1", userId: "user-a", maxTurns: null });
  assert.equal((await exportOf("conv-2", "gesprek", "pdf")).status, 404);
});
