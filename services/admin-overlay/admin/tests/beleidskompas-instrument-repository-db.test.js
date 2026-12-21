"use strict";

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

const FLOW = { title: "Test", steps: [{ id: "stap1", substeps: [{ id: "1.1", prompt: "Werk uit" }] }] };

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

  let sis;
  await t.test("loadDefaults fills SiS 4.0 with the 55 default instruments once", async () => {
    assert.equal(await instruments.loadDefaults(defaultInstruments), 0, "there is no SiS 4.0 yet");
    sis = await templates.createTemplate("SiS 4.0", FLOW);
    assert.equal(await instruments.loadDefaults(defaultInstruments), 55);
    assert.equal(await instruments.loadDefaults(defaultInstruments), 0);
    const versionId = sis.versions[0].id;
    const list = await instruments.versionInstruments(versionId);
    assert.deepEqual(list.map((i) => i.instrument_id), defaultInstruments.instruments.map((i) => i.instrument_id));
  });

  await t.test("liveProfiles uses the instruments of the live version", async () => {
    await templates.deployVersion(sis.id, sis.versions[0].id, async () => {});
    const profiles = await instruments.liveProfiles();
    assert.equal(profiles.length, 55);
    assert.equal(profiles[0].instrument, defaultInstruments.instruments[0].name);
  });

  await t.test("saveVersion links unchanged instruments and adds new rows for changes", async () => {
    const versionId = sis.versions[0].id;
    const first = await instruments.versionInstruments(versionId);
    const full = await instruments.exportInstrumentenkoffer(versionId);
    const saved = await templates.saveVersion(sis.id, FLOW, "Koffer", {
      instruments: [{ id: first[0].id }, instrument("nieuw")],
      image_ids: [],
    });
    const next = await instruments.versionInstruments(saved.id);
    assert.equal(next.length, 2);
    assert.equal(next[0].id, first[0].id);
    assert.equal(next[1].instrument_id, "nieuw");
    const exportNext = await instruments.exportInstrumentenkoffer(saved.id);
    assert.equal(exportNext.instruments.length, 2);
    assert.deepEqual(exportNext.instruments[0], full.instruments[0]);
  });

  let target;
  await t.test("images upload immediately and link on save", async () => {
    target = await templates.createTemplate("Import", FLOW);
    const uploaded = await instruments.uploadImage(target.id, { filename: "p.png", mime_type: "image/png", content_base64: base64("one") });
    const second = await instruments.uploadImage(target.id, { filename: "q.png", mime_type: "image/png", content_base64: base64("two") });
    await templates.saveVersion(target.id, FLOW, "Met plaatje", {
      instruments: [instrument("y", { files: ["p.png"] })],
      image_ids: [uploaded.id],
    });
    const versionId = (await templates.getTemplate(target.id)).versions[0].id;
    assert.deepEqual((await instruments.versionImages(versionId)).map((i) => i.filename), ["p.png"]);
    await templates.saveVersion(target.id, FLOW, "Twee plaatjes", {
      instruments: [{ id: (await instruments.versionInstruments(versionId))[0].id }],
      image_ids: [uploaded.id, second.id],
    });
    const v2 = (await templates.getTemplate(target.id)).versions[0].id;
    assert.deepEqual((await instruments.versionImages(v2)).map((i) => i.filename).sort(), ["p.png", "q.png"]);
  });

  await t.test("readInstrument gives image ids for uploaded files in the description", async () => {
    const tpl = await templates.getTemplate(target.id);
    const row = (await instruments.versionInstruments(tpl.versions[0].id)).find((i) => i.instrument_id === "y");
    const read = await instruments.readInstrument(row.id);
    const pId = (await instruments.versionImages(tpl.versions[0].id)).find((image) => image.filename === "p.png").id;
    assert.equal(read.sections[0].pieces[0].image_id, pId);
    assert.equal(read.sections[0].pieces[0].file, "p.png");
  });

  await t.test("export matches check format and round-trips through a new version", async () => {
    const tpl = await templates.getTemplate(target.id);
    const versionId = tpl.versions[0].id;
    const file = await instruments.exportInstrumentenkoffer(versionId);
    const before = await instruments.versionInstruments(versionId);
    await templates.saveVersion(target.id, FLOW, "Roundtrip", {
      instruments: file.instruments.map((body, i) => ({ id: before[i].id })),
      image_ids: (await instruments.versionImages(versionId)).map((i) => i.id),
    });
    const after = await instruments.versionInstruments((await templates.getTemplate(target.id)).versions[0].id);
    assert.deepEqual(after.map((i) => i.instrument_id), before.map((i) => i.instrument_id));
  });
});