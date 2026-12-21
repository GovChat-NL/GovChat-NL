"use strict";

// Runs against a real Postgres, like beleidskompas-templates-db.test.js:
// `make test-beleidskompas-db`. Without the settings the test is skipped.

const test = require("node:test");
const assert = require("node:assert/strict");

const { connectionSettings, applyMigrations } = require("../db/connection");
const { createTemplateRepository } = require("../lib/beleidskompas/templates/template-repository");
const { createInstrumentRepository } = require("../lib/beleidskompas/instruments/instrument-repository");
const defaultInstruments = require("../lib/beleidskompas/instruments/default-instruments.json");

const enabled = process.env.BELEIDSKOMPAS_DB_TEST === "true" && connectionSettings().host;

const PROFILE = {
  intervention_reasons: { marktfalen: 70, publiek_goed_dienst: 60, sociale_rechtvaardigheid: 55, externe_effecten: 65, bescherming_burgers: 30 },
  roles: ["stimuleren"],
  steering: 40,
  legal_basis: "bovenwettelijk",
  stakeholders: ["inwoners"],
};

// A flow that can go live: one step with one substep that has instructions.
const FLOW = { title: "Test", steps: [{ id: "stap1", substeps: [{ id: "1.1", prompt: "Werk uit" }] }] };

/** An instrument in the library format; `files` are the images its description shows. */
function instrument(instrumentId, { name = instrumentId.toUpperCase(), files = [] } = {}) {
  const sections = files.length ? [{ title: "Proces", label: "C", pieces: files.map((file) => ({ type: "image", file, caption: "" })), sections: [] }] : [];
  return { instrument_id: instrumentId, name, category: "", profile: PROFILE, sections };
}

const base64 = (text) => Buffer.from(text).toString("base64");

test("the instrumentenkoffer in PostgreSQL", { skip: !enabled && "set BELEIDSKOMPAS_DB_TEST=true and the BELEIDSKOMPAS_DB_* settings" }, async (t) => {
  const { Pool } = require("pg");
  const schema = `instruments_test_${process.pid}_${Date.now()}`;
  const admin = new Pool(connectionSettings());
  await admin.query(`CREATE SCHEMA ${schema}`);
  // public stays on the path for the pgvector types.
  const pool = new Pool({ ...connectionSettings(), options: `-c search_path=${schema},public`, max: 5 });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  const client = await pool.connect();
  try { await applyMigrations((sql, params) => client.query(sql, params)); } finally { client.release(); }

  const templates = createTemplateRepository(pool);
  const instruments = createInstrumentRepository(pool);
  const count = async (table, templateId) => (await pool.query(`SELECT count(*)::int AS n FROM ${table} WHERE template_id = $1`, [templateId])).rows[0].n;

  let sis;
  await t.test("loadDefaults fills SiS 4.0 with the 55 default instruments once", async () => {
    assert.equal(await instruments.loadDefaults(defaultInstruments), 0, "there is no SiS 4.0 yet");
    sis = await templates.createTemplate("SiS 4.0", FLOW);
    assert.equal(await instruments.loadDefaults(defaultInstruments), 55);
    assert.equal(await instruments.loadDefaults(defaultInstruments), 0);
    const list = await instruments.listInstruments(sis.id);
    assert.deepEqual(list.map((i) => i.instrument_id), defaultInstruments.instruments.map((i) => i.instrument_id));
    assert.ok(list.every((i) => typeof i.id === "string" && i.has_description === false));
  });

  await t.test("liveProfiles gives the instruments of the live template as the scoring takes them", async () => {
    assert.deepEqual(await instruments.liveProfiles(), [], "nothing is live yet");
    await templates.deployVersion(sis.id, sis.versions[0].id, async () => {});
    const profiles = await instruments.liveProfiles();
    assert.deepEqual(
      profiles.map(({ id, has_description, ...profile }) => profile),
      defaultInstruments.instruments.map((i) => ({ instrument_id: i.instrument_id, instrument: i.name, category: i.category, ...i.profile })),
    );
    assert.deepEqual(profiles.map((p) => p.id), (await instruments.listInstruments(sis.id)).map((i) => i.id));
    assert.ok(profiles.every((p) => p.has_description === false));
  });

  await t.test("instruments are added, replaced, ordered and removed per template", async () => {
    const other = await templates.createTemplate("Ander", FLOW);
    const a = await instruments.addInstrument(other.id, instrument("a"));
    assert.deepEqual(a, { id: a.id, template_id: other.id, instrument_id: "a", name: "A", category: "", profile: PROFILE, sections: [] });
    const b = await instruments.addInstrument(other.id, instrument("b", { files: ["b.png"] }));
    assert.deepEqual((await instruments.listInstruments(other.id)).map((i) => [i.instrument_id, i.has_description]), [["a", false], ["b", true]]);

    await assert.rejects(instruments.addInstrument(other.id, instrument("a")), { status: 409 });
    await assert.rejects(instruments.addInstrument("999999", instrument("c")), { status: 404 });
    await assert.rejects(instruments.addInstrument(other.id, { ...instrument("c"), profile: { ...PROFILE, steering: 101 } }), { status: 400 });
    // The same instrument_id in another template is another instrument.
    const third = await templates.createTemplate("Derde", FLOW);
    await instruments.addInstrument(third.id, instrument("a", { name: "A anders" }));
    assert.equal((await instruments.getInstrument(a.id)).name, "A");

    const replaced = await instruments.replaceInstrument(b.id, instrument("b2", { name: "B twee" }));
    assert.deepEqual([replaced.id, replaced.instrument_id, replaced.name, replaced.sections], [b.id, "b2", "B twee", []]);
    await assert.rejects(instruments.replaceInstrument(b.id, instrument("a")), { status: 409 });
    await assert.rejects(instruments.replaceInstrument("999999", instrument("z")), { status: 404 });

    await instruments.setOrder(other.id, [b.id, a.id]);
    assert.deepEqual((await instruments.listInstruments(other.id)).map((i) => i.instrument_id), ["b2", "a"]);
    await assert.rejects(instruments.setOrder(other.id, [a.id]), { status: 400 });
    await assert.rejects(instruments.setOrder(other.id, [a.id, a.id]), { status: 400 });
    await assert.rejects(instruments.setOrder(other.id, "a"), { status: 400 });

    await instruments.removeInstrument(a.id);
    assert.deepEqual((await instruments.listInstruments(other.id)).map((i) => i.instrument_id), ["b2"]);
    await assert.rejects(instruments.removeInstrument(a.id), { status: 404 });
    await assert.rejects(instruments.getInstrument(a.id), { status: 404 });
  });

  let target, uploaded;
  await t.test("images are stored per template, and the same file name replaces the file", async () => {
    target = await templates.createTemplate("Import", FLOW);
    uploaded = await instruments.uploadImage(target.id, { filename: "p.png", mime_type: "image/png", content_base64: base64("one") });
    assert.deepEqual(uploaded, { id: uploaded.id, filename: "p.png", mime_type: "image/png", size: 3 });
    const again = await instruments.uploadImage(target.id, { filename: "p.png", mime_type: "image/jpeg", content_base64: base64("second") });
    assert.deepEqual(again, { id: uploaded.id, filename: "p.png", mime_type: "image/jpeg", size: 6 });
    assert.deepEqual(await instruments.listImages(target.id), [again]);
    const file = await instruments.getImage(uploaded.id);
    assert.deepEqual([file.filename, file.mime_type, file.content.toString()], ["p.png", "image/jpeg", "second"]);

    await assert.rejects(instruments.uploadImage(target.id, { filename: "s.svg", mime_type: "image/svg+xml", content_base64: base64("<svg/>") }), { status: 400 });
    await assert.rejects(instruments.uploadImage(target.id, { filename: " ", mime_type: "image/png", content_base64: base64("x") }), { status: 400 });
    await assert.rejects(instruments.uploadImage("999999", { filename: "p.png", mime_type: "image/png", content_base64: base64("x") }), { status: 404 });
    const gone = await instruments.uploadImage(target.id, { filename: "weg.png", mime_type: "image/png", content_base64: base64("x") });
    await instruments.removeImage(gone.id);
    await assert.rejects(instruments.getImage(gone.id), { status: 404 });
    await assert.rejects(instruments.removeImage(gone.id), { status: 404 });
  });

  await t.test("an import replaces instruments on instrument_id in place, adds new ones at the end and leaves the others", async () => {
    for (const id of ["x", "y", "z"]) await instruments.addInstrument(target.id, instrument(id));
    const result = await instruments.importLibrary(target.id, {
      instruments: [instrument("y", { name: "Y nieuw", files: ["p.png", "q.png"] }), instrument("n1", { files: ["q.png"] }), instrument("n2")],
    });
    assert.deepEqual(result, { added: 2, replaced: 1, missing_images: ["q.png"] });
    assert.deepEqual((await instruments.listInstruments(target.id)).map((i) => [i.instrument_id, i.name]), [["x", "X"], ["y", "Y nieuw"], ["z", "Z"], ["n1", "N1"], ["n2", "N2"]]);

    // A file that breaks the format changes nothing.
    await assert.rejects(instruments.importLibrary(target.id, { instruments: [instrument("x", { name: "X nieuw" }), instrument("x")] }), { status: 400 });
    await assert.rejects(instruments.importLibrary(target.id, { instruments: [instrument("x", { name: "X nieuw" }), { ...instrument("w"), sections: [{ pieces: [] }] }] }), { status: 400 });
    assert.equal((await instruments.listInstruments(target.id))[0].name, "X");
    await assert.rejects(instruments.importLibrary("999999", { instruments: [] }), { status: 404 });
  });

  await t.test("readInstrument gives the card with the id of each uploaded image", async () => {
    const y = (await instruments.listInstruments(target.id)).find((i) => i.instrument_id === "y");
    assert.deepEqual(await instruments.readInstrument(y.id), {
      id: y.id, name: "Y nieuw", category: "",
      sections: [{
        title: "Proces", label: "C", sections: [],
        pieces: [
          { type: "image", file: "p.png", caption: "", image_id: uploaded.id },
          { type: "image", file: "q.png", caption: "", image_id: null },
        ],
      }],
    });
    await assert.rejects(instruments.readInstrument("999999"), { status: 404 });
  });

  await t.test("deleting a template deletes its instruments and images", async () => {
    await templates.deleteTemplate(target.id);
    assert.equal(await count("instruments", target.id), 0);
    assert.equal(await count("instrument_images", target.id), 0);
    assert.equal(await count("instruments", sis.id), 55);
  });
});
