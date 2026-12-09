"use strict";

// Runs the repository against a real Postgres. Needs BELEIDSKOMPAS_DB_TEST=true
// and the same BELEIDSKOMPAS_DB_* settings as the service, so it is meant
// to run inside the admin container: `make test-beleidskompas-db`. Without
// those settings every test here is skipped. It works in a schema of its
// own that is dropped afterwards, so the data of the service stays as it is.

const test = require("node:test");
const assert = require("node:assert/strict");

const { connectionSettings, applyMigrations } = require("../db/connection");
const { createCaseRepository } = require("../lib/beleidskompas/cases/case-repository");

const enabled = String(process.env.BELEIDSKOMPAS_DB_TEST || "").toLowerCase() === "true" && connectionSettings().host;

test("the repository against a real Postgres", { skip: !enabled && "set BELEIDSKOMPAS_DB_TEST=true and the BELEIDSKOMPAS_DB_* settings" }, async () => {
  const { Client } = require("pg");
  const client = new Client(connectionSettings());
  await client.connect();
  const schema = `test_${Date.now()}`;
  try {
    await client.query(`CREATE SCHEMA ${schema}`);
    // public stays on the path for the pgvector types.
    await client.query(`SET search_path TO ${schema}, public`);
    const query = (sql, params) => client.query(sql, params);

    const applied = await applyMigrations(query);
    assert.ok(applied.includes("0001-init.sql"));
    assert.deepEqual(await applyMigrations(query), [], "a second run has nothing left to apply");

    const repository = createCaseRepository(query);

    assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "De casus." }), { version: 1, unchanged: false });
    assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "De casus." }), { version: 1, unchanged: true });
    assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "De casus, aangevuld." }), { version: 2, unchanged: false });

    assert.deepEqual(await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "Rapport 1.1 v1" }), { version: 1 });
    assert.deepEqual(await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "Rapport 1.1 v2" }), { version: 2 });
    assert.deepEqual(await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.2", text: "Rapport 1.2" }), { version: 1 });

    // The factsheet of a substep is kept with the version of the report it was made of.
    assert.deepEqual(await repository.addFactsheet({ caseId: "conv-1", userId: "user-a", substepId: "1.1", reportVersion: 1, text: "Factsheet 1.1 v1" }), { report_version: 1 });
    assert.deepEqual(await repository.addFactsheet({ caseId: "conv-1", userId: "user-a", substepId: "1.1", reportVersion: 2, text: "Factsheet 1.1 v2" }), { report_version: 2 });
    await assert.rejects(repository.addFactsheet({ caseId: "conv-1", userId: "user-b", substepId: "1.1", reportVersion: 1, text: "x" }), (err) => err.status === 403);
    await assert.rejects(repository.addFactsheet({ caseId: "conv-1", userId: "user-a", substepId: "1.1", reportVersion: 9, text: "x" }), (err) => err.status === 404);

    assert.deepEqual(await repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "user", askedFrom: "1.1", text: "Welke instrumenten?" }), { seq: 1 });
    assert.deepEqual(await repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "assistant", stepId: "stap3", askedFrom: "1.1", text: "Subsidie of verordening." }), { seq: 2 });
    await repository.setTitle({ caseId: "conv-1", userId: "user-a", title: "Beleidskompas - Laadpalen" });

    const state = await repository.getState({ caseId: "conv-1", userId: "user-a" });
    assert.equal(state.title, "Beleidskompas - Laadpalen");
    assert.equal(state.case_text.version, 2);
    assert.equal(state.case_text.text, "De casus, aangevuld.");
    assert.deepEqual(Object.keys(state.reports).sort(), ["1.1", "1.2"]);
    assert.equal(state.reports["1.1"].version, 2, "the newest version of a report counts");
    assert.equal(state.reports["1.1"].text, "Rapport 1.1 v2");
    assert.deepEqual([state.reports["1.1"].factsheet, state.reports["1.2"].factsheet], ["Factsheet 1.1 v2", null]);
    // A report that is newer than the factsheet has no factsheet.
    await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "Rapport 1.1 v3" });
    assert.equal((await repository.getState({ caseId: "conv-1", userId: "user-a" })).reports["1.1"].factsheet, null);
    assert.deepEqual(state.turns.map((t) => [t.seq, t.role, t.step_id]), [[1, "user", null], [2, "assistant", "stap3"]]);

    const lastTurnOnly = await repository.getState({ caseId: "conv-1", userId: "user-a", maxTurns: 1 });
    assert.deepEqual(lastTurnOnly.turns.map((t) => t.seq), [2]);

    assert.equal(await repository.getState({ caseId: "conv-1", userId: "user-b" }), null, "another user cannot see the case");
    await assert.rejects(repository.ensureCase({ id: "conv-1", userId: "user-b" }), (err) => err.status === 403);
    await assert.rejects(repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "system", text: "x" }), (err) => err.status === 400);

    await repository.setCaseText({ caseId: "conv-2", userId: "user-a", text: "Tweede casus." });
    assert.deepEqual((await repository.listCases({ userId: "user-a" })).map((c) => c.id), ["conv-2", "conv-1"], "newest first");

    // A conversation from LibreChat's own chat starts with a question, without a case text.
    assert.deepEqual(await repository.addTurn({ caseId: "conv-3", userId: "user-a", role: "user", text: "Wat is Beleidskompas?" }), { seq: 1 });
    assert.equal((await repository.getState({ caseId: "conv-3", userId: "user-a" })).case_text, null);
    assert.deepEqual(await repository.listCases({ userId: "user-b" }), []);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client.end();
  }
});
