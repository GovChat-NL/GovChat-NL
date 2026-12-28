"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { createCaseRepository } = require("../lib/beleidskompas/cases/case-repository");
const { HttpError } = require("../lib/beleidskompas/shared/errors");

/** A stand-in for the database: answers each query from `answers`, keyed by
 *  a fragment of the SQL, and records every call. Whether the SQL itself is
 *  right is checked against a real Postgres in beleidskompas-db.test.js. */
function fakeDatabase(answers) {
  const calls = [];
  async function query(sql, params) {
    calls.push({ sql: sql.replace(/\s+/g, " ").trim(), params });
    const key = Object.keys(answers).find((fragment) => sql.includes(fragment));
    const answer = key ? answers[key] : [];
    return { rows: typeof answer === "function" ? answer(params) : answer };
  }
  return { query, calls };
}

const CASE = { id: "conv-1", user_id: "user-a", title: null, created_at: "t0", updated_at: "t0" };

/** Answers the owner lookup like the database would: the row only when the
 *  user matches. */
function ownedBy(row) {
  return (params) => (params[1] === row.user_id ? [row] : []);
}

test("ensureCase creates the case once and returns it", async () => {
  const db = fakeDatabase({ "FROM cases WHERE id": ownedBy(CASE) });
  const row = await createCaseRepository(db.query).ensureCase({ id: " conv-1 ", userId: "user-a" });
  assert.equal(row.id, "conv-1");
  assert.match(db.calls[0].sql, /INSERT INTO cases .* ON CONFLICT \(id\) DO NOTHING/);
  assert.deepEqual(db.calls[0].params, ["conv-1", "user-a"]);
});

test("a case id taken by another user cannot be written to, and reads as unknown", async () => {
  const db = fakeDatabase({ "FROM cases WHERE id": ownedBy(CASE) });
  const repository = createCaseRepository(db.query);
  await assert.rejects(repository.ensureCase({ id: "conv-1", userId: "user-b" }), (err) => err instanceof HttpError && err.status === 403);
  await assert.rejects(repository.addReport({ caseId: "conv-1", userId: "user-b", substepId: "1.1", text: "x" }), (err) => err.status === 403);
  await assert.rejects(repository.addTurn({ caseId: "conv-1", userId: "user-b", role: "user", text: "hoi" }), (err) => err.status === 403);
  await assert.rejects(repository.setTitle({ caseId: "conv-1", userId: "user-b", title: "x" }), (err) => err.status === 404);
  assert.equal(await repository.getState({ caseId: "conv-1", userId: "user-b" }), null);
  // The lookup itself filters on the user, so the database never hands out another user's row.
  assert.ok(db.calls.every((c) => !c.sql.includes("FROM cases WHERE id") || c.params[1] === "user-b"));
});

test("deleteCase only confirms a row deleted for its owner", async () => {
  const db = fakeDatabase({ "DELETE FROM cases WHERE id = $1 AND user_id = $2 RETURNING id": ownedBy(CASE) });
  const repository = createCaseRepository(db.query);
  await repository.deleteCase({ caseId: "conv-1", userId: "user-a" });
  await assert.rejects(repository.deleteCase({ caseId: "conv-1", userId: "user-b" }), (err) => err.status === 404);
});

test("setCaseText adds a version, but not when the text equals the newest version", async () => {
  const db = fakeDatabase({
    "FROM cases WHERE id": ownedBy(CASE),
    "SELECT version, text FROM case_texts": [{ version: 2, text: "De casus." }],
    "INSERT INTO case_texts": [{ version: 3 }],
  });
  const repository = createCaseRepository(db.query);
  assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "  De casus.  " }), { version: 2, unchanged: true });
  assert.ok(!db.calls.some((c) => c.sql.startsWith("INSERT INTO case_texts")));

  assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "Een andere casus." }), { version: 3, unchanged: false });
  const insert = db.calls.find((c) => c.sql.startsWith("INSERT INTO case_texts"));
  assert.match(insert.sql, /COALESCE\(MAX\(version\), 0\) \+ 1/);
  assert.deepEqual(insert.params, ["conv-1", "Een andere casus."]);
  assert.ok(db.calls.some((c) => c.sql.startsWith("UPDATE cases SET updated_at")));
});

test("addReport stores the text as a new version", async () => {
  const db = fakeDatabase({ "FROM cases WHERE id": ownedBy(CASE), "INSERT INTO reports": [{ version: 1 }] });
  const repository = createCaseRepository(db.query);
  const result = await repository.addReport({
    caseId: "conv-1",
    userId: "user-a",
    substepId: "1.1",
    text: "**Stap 1**",
    retrievalTrace: { algorithm: "needle" },
  });
  assert.deepEqual(result, { version: 1 });
  const insert = db.calls.find((c) => c.sql.startsWith("INSERT INTO reports"));
  assert.deepEqual(insert.params, ["conv-1", "1.1", "**Stap 1**", JSON.stringify({ algorithm: "needle" })]);
  await assert.rejects(repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "" }), (err) => err.status === 400);
});

test("an insert that collides on the version number is tried once more", async () => {
  let attempts = 0;
  const db = fakeDatabase({
    "FROM cases WHERE id": ownedBy(CASE),
    "INSERT INTO reports": () => {
      attempts += 1;
      if (attempts === 1) throw Object.assign(new Error("duplicate key"), { code: "23505" });
      return [{ version: 2 }];
    },
  });
  assert.deepEqual(await createCaseRepository(db.query).addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "x" }), { version: 2 });
  assert.equal(attempts, 2);
});

test("addTurn numbers the turns, creates the case when needed, and only accepts user and assistant", async () => {
  const db = fakeDatabase({ "FROM cases WHERE id": ownedBy(CASE), "INSERT INTO conversation_turns": [{ seq: 4 }] });
  const repository = createCaseRepository(db.query);
  assert.deepEqual(await repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "assistant", stepId: "stap3", askedFrom: "1.3", newInformation: ["1.1"], kind: "instrumenten", data: { instruments: [] }, text: "Antwoord." }), { seq: 4 });
  assert.match(db.calls[0].sql, /INSERT INTO cases .* ON CONFLICT \(id\) DO NOTHING/);
  const insert = db.calls.find((c) => c.sql.startsWith("INSERT INTO conversation_turns"));
  assert.deepEqual(insert.params, ["conv-1", "assistant", "stap3", "1.3", "Antwoord.", ["1.1"], "instrumenten", '{"instruments":[]}']);
  await assert.rejects(repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "system", text: "x" }), (err) => err.status === 400);
});

test("getState puts the newest case text, the newest report per substep and the turns together", async () => {
  const db = fakeDatabase({
    "FROM cases WHERE id": ownedBy({ ...CASE, title: "Beleidskompas - Laadpalen" }),
    "FROM case_texts": [{ version: 2, text: "De casus.", created_at: "t1" }],
    "FROM reports": [
      { substep_id: "1.1", version: 3, text: "Rapport 1.1", retrieval_trace: null, created_at: "t2" },
      { substep_id: "1.2", version: 1, text: "Rapport 1.2", retrieval_trace: { x: 1 }, created_at: "t3" },
    ],
    "FROM factsheets": [{ step_id: "stap1", text: "Kort.", created_at: "t6" }],
    "FROM conversation_turns": [
      { seq: 1, role: "user", step_id: null, asked_from: "1.1", text: "Vraag", created_at: "t4" },
      { seq: 2, role: "assistant", step_id: "stap3", asked_from: "1.1", text: "Antwoord", created_at: "t5" },
    ],
  });
  const state = await createCaseRepository(db.query).getState({ caseId: "conv-1", userId: "user-a", maxTurns: 50 });
  assert.equal(state.title, "Beleidskompas - Laadpalen");
  assert.deepEqual(state.case_text, { version: 2, text: "De casus.", created_at: "t1" });
  assert.deepEqual(Object.keys(state.reports), ["1.1", "1.2"]);
  assert.equal(state.reports["1.1"].version, 3);
  assert.deepEqual(state.reports["1.2"].retrieval_trace, { x: 1 });
  // Whether a report is behind on new information comes from the query; these rows do not say so.
  assert.equal(state.reports["1.1"].behind, false);
  assert.deepEqual(state.factsheets, { stap1: { text: "Kort.", created_at: "t6" } });
  assert.deepEqual(state.turns.map((t) => [t.seq, t.role, t.step_id]), [[1, "user", null], [2, "assistant", "stap3"]]);
  const turnsQuery = db.calls.find((c) => c.sql.includes("SELECT * FROM conversation_turns"));
  assert.deepEqual(turnsQuery.params, ["conv-1", 50]);
});

test("listCases returns the cases of one user, newest first, with a capped limit", async () => {
  const db = fakeDatabase({ "FROM cases WHERE user_id": [{ id: "conv-2", title: null, created_at: "t", updated_at: "t", starred: true, new_substeps: ["1.1"], template_version_id: 7, live_version_id: 9, reports: null }] });
  const cases = await createCaseRepository(db.query).listCases({ userId: "user-a", limit: 1000 });
  assert.deepEqual(cases, [{ id: "conv-2", title: null, created_at: "t", updated_at: "t", starred: true, new_substeps: ["1.1"], template_version_id: 7, live_version_id: 9, reports: {} }]);
  assert.deepEqual(db.calls[0].params, ["user-a", 200]);
});

test("setFactsheet stores the factsheet of a step of an own case, in place of the old one", async () => {
  const db = fakeDatabase({ "FROM cases WHERE id": ownedBy(CASE), "INSERT INTO factsheets": [{ step_id: "stap1", text: "Kort.", created_at: "t1" }] });
  const repository = createCaseRepository(db.query);
  assert.deepEqual(await repository.setFactsheet({ caseId: "conv-1", userId: "user-a", stepId: "stap1", text: "Kort." }), { step_id: "stap1", text: "Kort.", created_at: "t1" });
  const insert = db.calls.find((c) => c.sql.startsWith("INSERT INTO factsheets"));
  assert.match(insert.sql, /ON CONFLICT \(case_id, step_id\) DO UPDATE SET text = EXCLUDED.text, created_at = now\(\)/);
  assert.deepEqual(insert.params, ["conv-1", "stap1", "Kort."]);
  await assert.rejects(repository.setFactsheet({ caseId: "conv-1", userId: "user-b", stepId: "stap1", text: "x" }), (err) => err.status === 404);
});
