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

const { createMigrationRepository } = require("../lib/beleidskompas/cases/case-migration");
const { createBeleidskompasHandlers } = require("../lib/beleidskompas/cases/case-routes");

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
    await client.query("DELETE FROM live; DELETE FROM prompts; DELETE FROM template_versions; DELETE FROM templates");

    const repository = createCaseRepository(query);

    assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "De casus." }), { version: 1, unchanged: false });
    assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "De casus." }), { version: 1, unchanged: true });
    assert.deepEqual(await repository.setCaseText({ caseId: "conv-1", userId: "user-a", text: "De casus, aangevuld." }), { version: 2, unchanged: false });

    assert.deepEqual(await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "Rapport 1.1 v1" }), { version: 1 });
    assert.deepEqual(await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.1", text: "Rapport 1.1 v2" }), { version: 2 });
    assert.deepEqual(await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.2", text: "Rapport 1.2" }), { version: 1 });

    assert.deepEqual(await repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "user", askedFrom: "1.1", text: "Welke instrumenten?" }), { seq: 1 });
    assert.deepEqual(await repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "assistant", stepId: "stap3", askedFrom: "1.1", newInformation: ["1.2"], kind: "instrumenten", data: { instruments: [{ instrument: "Subsidies", score: 89 }] }, text: "Subsidie of verordening." }), { seq: 2 });
    await repository.setTitle({ caseId: "conv-1", userId: "user-a", title: "Beleidskompas - Laadpalen" });

    const state = await repository.getState({ caseId: "conv-1", userId: "user-a" });
    assert.equal(state.title, "Beleidskompas - Laadpalen");
    assert.equal(state.case_text.version, 2);
    assert.equal(state.case_text.text, "De casus, aangevuld.");
    assert.deepEqual(Object.keys(state.reports).sort(), ["1.1", "1.2"]);
    assert.equal(state.reports["1.1"].version, 2, "the newest version of a report counts");
    assert.equal(state.reports["1.1"].text, "Rapport 1.1 v2");
    assert.deepEqual(state.turns.map((t) => [t.seq, t.role, t.step_id]), [[1, "user", null], [2, "assistant", "stap3"]]);
    assert.deepEqual(state.turns.map((t) => [t.kind, t.data]), [[null, null], ["instrumenten", { instruments: [{ instrument: "Subsidies", score: 89 }] }]]);
    // The user gave new information about 1.2 after its report, so that report is behind; a new report is up to date again.
    assert.deepEqual([state.reports["1.1"].behind, state.reports["1.2"].behind], [false, true]);
    await repository.addReport({ caseId: "conv-1", userId: "user-a", substepId: "1.2", text: "Rapport 1.2, opnieuw" });
    assert.equal((await repository.getState({ caseId: "conv-1", userId: "user-a" })).reports["1.2"].behind, false);

    // A new factsheet of a step replaces the old one.
    const older = await repository.setFactsheet({ caseId: "conv-1", userId: "user-a", stepId: "stap1", text: "Kort." });
    const newer = await repository.setFactsheet({ caseId: "conv-1", userId: "user-a", stepId: "stap1", text: "Korter." });
    assert.ok(newer.created_at >= older.created_at);
    assert.deepEqual((await repository.getState({ caseId: "conv-1", userId: "user-a" })).factsheets, { stap1: { text: "Korter.", created_at: newer.created_at } });
    await assert.rejects(repository.setFactsheet({ caseId: "conv-1", userId: "user-b", stepId: "stap1", text: "x" }), (err) => err.status === 404);

    const lastTurnOnly = await repository.getState({ caseId: "conv-1", userId: "user-a", maxTurns: 1 });
    assert.deepEqual(lastTurnOnly.turns.map((t) => t.seq), [2]);

    assert.equal(await repository.getState({ caseId: "conv-1", userId: "user-b" }), null, "another user cannot see the case");
    await assert.rejects(repository.ensureCase({ id: "conv-1", userId: "user-b" }), (err) => err.status === 403);
    await assert.rejects(repository.setTitle({ caseId: "conv-1", userId: "user-b", title: "x" }), (err) => err.status === 404);
    await assert.rejects(repository.deleteCase({ caseId: "conv-1", userId: "user-b" }), (err) => err.status === 404);
    await assert.rejects(repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "system", text: "x" }), (err) => err.status === 400);

    await repository.setCaseText({ caseId: "conv-2", userId: "user-a", text: "Tweede casus." });
    assert.deepEqual((await repository.listCases({ userId: "user-a" })).map((c) => c.id), ["conv-2", "conv-1"], "newest first");

    // The list says per case how far every substep with a report is: the percentage of its newest report, and whether it is behind.
    await repository.addReport({ caseId: "conv-2", userId: "user-a", substepId: "2.1", text: "### Voortgang\n**Voortgang:** 50%" });
    await repository.addReport({ caseId: "conv-2", userId: "user-a", substepId: "2.1", text: "### Conclusie\nKlaar.\n\n### Voortgang\n**Voortgang:** 90%\n\n**Open vragen:**\n- geen" });
    await repository.addTurn({ caseId: "conv-1", userId: "user-a", role: "assistant", stepId: "stap1", newInformation: ["1.1"], text: "Genoteerd." });
    const listed = await repository.listCases({ userId: "user-a" });
    const first = listed.find((c) => c.id === "conv-1");
    const second = listed.find((c) => c.id === "conv-2");
    assert.deepEqual(first.reports, { "1.1": { progress: null, behind: true }, "1.2": { progress: null, behind: false } });
    assert.deepEqual(second.reports, { "2.1": { progress: "90", behind: false } });
    // The state of a case gives the same percentage with the report.
    assert.equal((await repository.getState({ caseId: "conv-2", userId: "user-a" })).reports["2.1"].progress, "90");

    // A starred case stands above the others, whenever it was last worked on; another user cannot star it.
    await repository.setStarred({ caseId: "conv-1", userId: "user-a", starred: true });
    await repository.addTurn({ caseId: "conv-2", userId: "user-a", role: "user", text: "Nog iets." });
    assert.deepEqual((await repository.listCases({ userId: "user-a" })).map((c) => [c.id, c.starred]), [["conv-1", true], ["conv-2", false]]);
    await assert.rejects(repository.setStarred({ caseId: "conv-1", userId: "user-b", starred: false }), (err) => err.status === 404);
    await repository.setStarred({ caseId: "conv-1", userId: "user-a", starred: false });
    assert.deepEqual((await repository.listCases({ userId: "user-a" })).map((c) => c.id), ["conv-2", "conv-1"]);

    // A substep is new when an answer about it came in after the user last looked at the case. Looking at
    // the case ends that; a message of the user makes nothing new, and another user cannot look for this one.
    const newSubsteps = async (id) => (await repository.listCases({ userId: "user-a" })).find((c) => c.id === id).new_substeps.sort();
    await repository.setCaseText({ caseId: "conv-5", userId: "user-a", text: "Vijfde casus." });
    await repository.addTurn({ caseId: "conv-5", userId: "user-a", role: "user", askedFrom: "1.2", text: "Een vraag." });
    assert.deepEqual(await newSubsteps("conv-5"), []);
    await repository.addTurn({ caseId: "conv-5", userId: "user-a", role: "assistant", stepId: "stap1", askedFrom: "1.2", text: "Een antwoord." });
    await repository.addTurn({ caseId: "conv-5", userId: "user-a", role: "assistant", stepId: "stap1", askedFrom: "1.2", text: "Nog een antwoord." });
    await repository.addTurn({ caseId: "conv-5", userId: "user-a", role: "assistant", stepId: "stap1", text: "Een antwoord zonder deelstap." });
    assert.deepEqual(await newSubsteps("conv-5"), ["", "1.2"]);
    await assert.rejects(repository.markSeen({ caseId: "conv-5", userId: "user-b" }), (err) => err.status === 404);
    await repository.markSeen({ caseId: "conv-5", userId: "user-a" });
    assert.deepEqual(await newSubsteps("conv-5"), []);

    // A report is new until the user has its substep on the screen: looking at the case, or at another
    // substep, leaves it new, and a newer report of a substep makes it new again.
    const newReports = async () => Object.entries((await repository.getState({ caseId: "conv-5", userId: "user-a" })).reports).filter(([, r]) => r.new).map(([id]) => id).sort();
    await repository.addReport({ caseId: "conv-5", userId: "user-a", substepId: "1.3", text: "Rapport 1.3." });
    await repository.addReport({ caseId: "conv-5", userId: "user-a", substepId: "3.1", text: "Rapport 3.1." });
    await repository.markSeen({ caseId: "conv-5", userId: "user-a" });
    assert.deepEqual(await newSubsteps("conv-5"), ["1.3", "3.1"]);
    await repository.markSeen({ caseId: "conv-5", userId: "user-a", substepId: "1.3" });
    assert.deepEqual(await newSubsteps("conv-5"), ["3.1"]);
    assert.deepEqual(await newReports(), ["3.1"]);
    await repository.addReport({ caseId: "conv-5", userId: "user-a", substepId: "1.3", text: "Rapport 1.3, opnieuw." });
    assert.deepEqual(await newReports(), ["1.3", "3.1"]);
    await repository.markSeen({ caseId: "conv-5", userId: "user-a", substepId: "1.3" });
    await repository.markSeen({ caseId: "conv-5", userId: "user-a", substepId: "3.1" });
    assert.deepEqual(await newSubsteps("conv-5"), []);

    // A new case records the template version that is live; without one it records none.
    assert.equal(first.template_version_id, null);
    await client.query("INSERT INTO templates (id, name) VALUES (1, 'T')");
    await client.query("INSERT INTO template_versions (id, template_id, version, snapshot) VALUES (7, 1, 1, '{}')");
    await client.query("INSERT INTO live (template_id, version_id) VALUES (1, 7)");
    await repository.ensureCase({ id: "conv-4", userId: "user-a" });
    assert.equal((await repository.listCases({ userId: "user-a" })).find((c) => c.id === "conv-4").template_version_id, 7);

    // Carry a legacy case to the live version. The LibreChat test double returns
    // a fresh conversation ID, while the export and import use the real database.
    const pool = { connect: async () => ({ query, release() {} }) };
    let copies = 0;
    const migrations = createMigrationRepository(pool, () => repository, async ({ sourceId }) => {
      assert.equal(sourceId, "conv-1");
      return `migrated-${++copies}`;
    });
    const handlers = createBeleidskompasHandlers({ repository: { ...repository, ...migrations }, resolveUser: () => ({ id: "user-a" }) });
    await query(`INSERT INTO conversation_turns (case_id, seq, role, asked_from, text)
                 SELECT 'conv-1', seq, 'user', 'removed-step', 'Vraag ' || seq FROM generate_series(100, 304) seq`);
    const exported = await handlers.exportMyCase({ params: { id: "conv-1", kind: "migratie", format: "json" } });
    const file = JSON.parse(exported.body.file.content);
    assert.ok(file.snapshot.turns.length > 200);
    const start = () => handlers.startMigration({ params: { id: "conv-1" }, body: { digest: file.digest } });
    const transfer = (destination, snapshot) => handlers.importMigration({ params: { id: "conv-1", destination }, body: { snapshot } });
    const draft = (await start()).body.id;
    assert.equal((await start()).body.id, draft);
    assert.equal(copies, 1);
    assert.equal(await repository.getState({ caseId: draft, userId: "user-a" }), null);
    assert.equal((await transfer(draft, { ...file.snapshot, title: "Gewijzigd" })).status, 400);

    await query("INSERT INTO template_versions (id, template_id, version, snapshot) VALUES (8, 1, 2, '{}')");
    await query("UPDATE live SET version_id = 8");
    assert.equal((await transfer(draft, file.snapshot)).status, 409);
    const target = (await start()).body.id;
    assert.equal((await transfer(target, file.snapshot)).status, 200);
    assert.equal((await transfer(target, file.snapshot)).status, 200);
    const reopened = await handlers.myCase({ params: { id: target }, query: { view: "open" } });
    const migrated = reopened.body;
    assert.deepEqual(JSON.parse(JSON.stringify(migrated.turns)), file.snapshot.turns);
    assert.equal(migrated.case_text.text, file.snapshot.case_text.text);
    assert.equal(migrated.template_version_id, 8);
    assert.equal(migrated.live_version_label, "T v2");
    assert.deepEqual(migrated.reports, {});
    assert.equal(await repository.getState({ caseId: target, userId: "user-b" }), null);
    await repository.addTurn({ caseId: target, userId: "user-a", role: "user", text: "Vervolgvraag" });
    assert.equal((await repository.getState({ caseId: target, userId: "user-a" })).turns.at(-1).text, "Vervolgvraag");
    assert.equal((await repository.getState({ caseId: "conv-1", userId: "user-a" })).turns.at(-1).text, "Vraag 304");
    const fresh = await repository.getState({ caseId: "conv-4", userId: "user-a" });
    assert.equal(fresh.template_version_label, "T v1");
    assert.equal(fresh.live_version_label, "T v2");

    // A conversation from LibreChat's own chat starts with a question, without a case text.
    assert.deepEqual(await repository.addTurn({ caseId: "conv-3", userId: "user-a", role: "user", text: "Wat is Beleidskompas?" }), { seq: 1 });
    assert.equal((await repository.getState({ caseId: "conv-3", userId: "user-a" })).case_text, null);
    assert.deepEqual(await repository.listCases({ userId: "user-b" }), []);
  } finally {
    await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await client.end();
  }
});
