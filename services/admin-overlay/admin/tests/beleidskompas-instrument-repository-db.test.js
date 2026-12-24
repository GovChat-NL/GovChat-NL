"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { connectionSettings, applyMigrations, listMigrations } = require("../db/connection");
const { createTemplateRepository } = require("../lib/beleidskompas/templates/template-repository");
const { createInstrumentRepository } = require("../lib/beleidskompas/instruments/instrument-repository");
const { createTemplateService } = require("../lib/beleidskompas/templates/template-service");
const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");
const defaultInstruments = require("../lib/beleidskompas/instruments/default-instruments.json");

const enabled = process.env.BELEIDSKOMPAS_DB_TEST === "true" && connectionSettings().host;

const PROFILE = {
  intervention_reasons: { marktfalen: 70, publiek_goed_dienst: 60, sociale_rechtvaardigheid: 55, externe_effecten: 65, bescherming_burgers: 30 },
  roles: ["stimuleren"],
  steering: 40,
  legal_basis: "bovenwettelijk",
  stakeholders: ["inwoners"],
};

const FLOW = { title: "Test", steps: [{ id: "stap1", prompt: "Rol", substeps: [{ id: "1.1", prompt: "Werk uit" }] }] };

function instrument(instrumentId, { name = instrumentId.toUpperCase(), files = [] } = {}) {
  const sections = files.length ? [{ title: "Proces", label: "C", pieces: files.map((file) => ({ type: "image", file, caption: "" })), sections: [] }] : [];
  return { instrument_id: instrumentId, name, category: "", profile: PROFILE, sections };
}

const base64 = (text) => Buffer.from(text).toString("base64");

const skip = !enabled && "set BELEIDSKOMPAS_DB_TEST=true and the BELEIDSKOMPAS_DB_* settings";

/** A pool on a schema of its own, dropped when the test ends. */
async function schemaPool(t, prefix) {
  const { Pool } = require("pg");
  const schema = `${prefix}_${process.pid}_${Date.now()}`;
  const admin = new Pool(connectionSettings());
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ ...connectionSettings(), options: `-c search_path=${schema},public`, max: 5 });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  return pool;
}

async function migrateTo(pool, migrations = listMigrations()) {
  const client = await pool.connect();
  try { await applyMigrations((sql, params) => client.query(sql, params), migrations); } finally { client.release(); }
}

test("migration 0015 links what 0014 stored to every version of the template", { skip }, async (t) => {
  const pool = await schemaPool(t, "instruments_migration_test");
  const migrations = listMigrations();
  await migrateTo(pool, migrations.filter((m) => m.name < "0015"));
  const templateId = (await pool.query("INSERT INTO templates (name) VALUES ('Oud') RETURNING id")).rows[0].id;
  const versionIds = (await pool.query("INSERT INTO template_versions (template_id, version, snapshot) VALUES ($1, 1, '{}'), ($1, 2, '{}') RETURNING id", [templateId])).rows.map((r) => r.id);
  // Stored out of order, so the order can only come from `position`.
  for (const [key, position] of [["c", 2], ["a", 0], ["b", 1]]) {
    await pool.query("INSERT INTO instruments (template_id, instrument_id, name, position, profile) VALUES ($1, $2, $3, $4, $5::jsonb)", [templateId, key, key.toUpperCase(), position, JSON.stringify(PROFILE)]);
  }
  const imageId = (await pool.query("INSERT INTO instrument_images (template_id, filename, content_type, size, content) VALUES ($1, 'p.png', 'image/png', 3, $2) RETURNING id", [templateId, Buffer.from("abc")])).rows[0].id;

  await migrateTo(pool, migrations);

  for (const versionId of versionIds) {
    const linked = (await pool.query("SELECT i.instrument_id, vi.position FROM version_instruments vi JOIN instruments i ON i.id = vi.instrument WHERE vi.version_id = $1 ORDER BY vi.position", [versionId])).rows;
    assert.deepEqual(linked, [{ instrument_id: "a", position: 0 }, { instrument_id: "b", position: 1 }, { instrument_id: "c", position: 2 }]);
    const images = (await pool.query("SELECT image FROM version_instrument_images WHERE version_id = $1", [versionId])).rows;
    assert.deepEqual(images, [{ image: imageId }]);
  }
});

test("the instrumentenkoffer in PostgreSQL", { skip }, async (t) => {
  const pool = await schemaPool(t, "instruments_test");
  await migrateTo(pool);
  // Migration 0013 puts a seed template "SiS 4.0" live; the tests below start from an empty database.
  await pool.query("DELETE FROM live; DELETE FROM prompts; DELETE FROM template_versions; DELETE FROM templates");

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

  await t.test("liveInstrumentInfo gives the instrument with exactly that name, and otherwise names to choose from", async () => {
    const names = defaultInstruments.instruments.map((i) => i.name);
    const exact = await instruments.liveInstrumentInfo("  FINANCIELE   prikkel ");
    assert.deepEqual(exact.instruments.map((i) => i.name), ["Financiële prikkel"]);
    assert.ok(exact.found && exact.instruments[0].text);
    assert.equal("profile" in exact.instruments[0], false);

    // Part of a name gives no content, only the names that contain it.
    assert.deepEqual(await instruments.liveInstrumentInfo("Subsidie"), { found: false, names: ["Subsidies"] });
    assert.deepEqual(await instruments.liveInstrumentInfo("cooperatie"), { found: false, names: ["Coöperatie en onderlinge waarborgmaatschappij"] });
    // A word of four or more letters of a longer question counts; "de" and "van" do not.
    assert.deepEqual(await instruments.liveInstrumentInfo("de subsidies van de provincie"), { found: false, names: names.filter((n) => /subsidies|provincie/i.test(n)) });
    const uitgifte = await instruments.liveInstrumentInfo("uitgifte");
    assert.equal(uitgifte.found, false);
    assert.equal(uitgifte.names.length, 2);

    assert.deepEqual(await instruments.liveInstrumentInfo("bestaat niet"), { found: false, names });

    // An instrument that only a later, not live version has is not found, and not listed.
    const saved = await templates.saveVersion(sis.id, FLOW, "Niet live", { instruments: [instrument("alleen-later", { name: "Alleen later" })], image_ids: [] });
    assert.ok(saved.id);
    assert.deepEqual(await instruments.liveInstrumentInfo("Alleen later"), { found: false, names });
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

  await t.test("a save refuses a key twice, an id that does not exist and a file name twice, and stores nothing of it", async () => {
    const tpl = await templates.createTemplate("Weigeringen", FLOW);
    const upload = (content) => instruments.uploadImage(tpl.id, { filename: "d.png", mime_type: "image/png", content_base64: base64(content) });
    const [one, two] = [await upload("een"), await upload("twee")];
    const refused = (koffer, message) => assert.rejects(templates.saveVersion(tpl.id, FLOW, "Weigering", koffer), message);
    await refused({ instruments: [instrument("a", { name: "Een" }), instrument("a", { name: "Twee" })], image_ids: [] }, /Instrument a staat meer dan één keer in deze versie/);
    await refused({ instruments: [{ id: "999999" }], image_ids: [] }, /Instrument met id 999999 bestaat niet/);
    await refused({ instruments: [instrument("b")], image_ids: [one.id, two.id] }, /Afbeelding d\.png staat meer dan één keer in deze versie/);
    assert.equal((await templates.getTemplate(tpl.id)).versions.length, 1);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM instruments WHERE template_id = $1", [tpl.id])).rows[0].n, 0, "the rows of a refused save are rolled back");
  });

  await t.test("a save refuses two instruments with the same name, and a new instrument gets a key made from its name, category and a number", async () => {
    const tpl = await templates.createTemplate("Namen", FLOW);
    const save = (list) => templates.saveVersion(tpl.id, FLOW, "Namen", { instruments: list, image_ids: [] });
    const keyless = (name, category = "") => {
      const { instrument_id, ...body } = instrument("x", { name });
      return { ...body, category };
    };
    await assert.rejects(save([keyless("Test"), keyless(" TEST ")]), /Er staan twee instrumenten met de naam "TEST" in de instrumentenkoffer/);
    await assert.rejects(save([instrument("a", { name: "Test" }), instrument("b", { name: "Test" })]), /Er staan twee instrumenten met de naam "Test"/);

    await save([keyless("Test", "Test"), keyless("Ander", "Test")]);
    const first = await instruments.versionInstruments((await templates.getTemplate(tpl.id)).versions[0].id);
    assert.deepEqual(first.map((i) => i.instrument_id), ["test_test_1", "ander_test_1"]);

    // A stored row and a new instrument with the same name are refused too; a rename keeps the key.
    await assert.rejects(save([{ id: first[0].id }, keyless("test")]), /Er staan twee instrumenten met de naam "test"/);
    const renamed = { ...instrument("test_test_1", { name: "Hernoemd" }), category: "Test" };
    await save([renamed, { id: first[1].id }, keyless("Test", "Test")]);
    const second = await instruments.versionInstruments((await templates.getTemplate(tpl.id)).versions[0].id);
    assert.deepEqual(second.map((i) => [i.name, i.instrument_id]), [["Hernoemd", "test_test_1"], ["Ander", "ander_test_1"], ["Test", "test_test_2"]]);
  });

  let source, sourceVersion;
  await t.test("a new template made from rows of another template links copies and leaves the source rows as they were", async () => {
    source = await templates.createTemplate("Bron", FLOW);
    const image = await instruments.uploadImage(source.id, { filename: "b.png", mime_type: "image/png", content_base64: base64("bytes") });
    sourceVersion = (await templates.saveVersion(source.id, FLOW, "Bron", {
      instruments: [instrument("x", { files: ["b.png"] }), instrument("z")],
      image_ids: [image.id],
    })).id;
    const rows = (await instruments.versionInstruments(sourceVersion)).map((row) => ({ id: row.id }));
    const rowsBefore = (await pool.query("SELECT * FROM instruments WHERE template_id = $1 ORDER BY id", [source.id])).rows;

    const copy = await templates.createTemplate("Kopie", FLOW, { instruments: rows, image_ids: [image.id] });
    const copyVersion = copy.versions[0].id;
    const copied = await instruments.versionInstruments(copyVersion);
    assert.deepEqual(copied.map((i) => i.instrument_id), ["x", "z"]);
    assert.ok(copied.every((c) => !rows.some((r) => r.id === c.id)), "copies, not the rows of the source");
    assert.deepEqual((await pool.query("SELECT DISTINCT template_id::text AS template_id FROM instruments WHERE id = ANY($1::int[])", [copied.map((i) => i.id)])).rows, [{ template_id: copy.id }]);
    assert.deepEqual(await instruments.exportInstrumentenkoffer(copyVersion), await instruments.exportInstrumentenkoffer(sourceVersion));
    assert.deepEqual(await instruments.exportImages(copyVersion), await instruments.exportImages(sourceVersion));
    const copiedImage = (await instruments.versionImages(copyVersion))[0];
    assert.notEqual(copiedImage.id, image.id);
    assert.equal((await pool.query("SELECT template_id::text AS template_id FROM instrument_images WHERE id = $1", [copiedImage.id])).rows[0].template_id, copy.id);

    assert.deepEqual((await pool.query("SELECT * FROM instruments WHERE template_id = $1 ORDER BY id", [source.id])).rows, rowsBefore);
    assert.deepEqual((await instruments.versionImages(sourceVersion)).map((i) => i.id), [image.id]);
  });

  await t.test("exporting a template and importing the file gives a new template with the same instruments and images", async () => {
    const service = createTemplateService({ pool, templates, documents: createDocumentRepository(pool), instruments });
    const file = JSON.parse(JSON.stringify(await service.exportTemplate(source.id, sourceVersion)));
    assert.deepEqual(file.instruments.map((i) => i.instrument_id), ["x", "z"]);
    assert.deepEqual(file.instrument_images.map((i) => [i.filename, i.mime_type, i.content_base64]), [["b.png", "image/png", base64("bytes")]]);

    const imported = await service.importTemplate({ ...file, name: "Geïmporteerd" });
    assert.equal(imported.versions.length, 1);
    const versionId = imported.versions[0].id;
    assert.deepEqual((await instruments.versionInstruments(versionId)).map((i) => i.instrument_id), ["x", "z"]);
    assert.deepEqual(await instruments.exportInstrumentenkoffer(versionId), await instruments.exportInstrumentenkoffer(sourceVersion));
    assert.deepEqual(await instruments.exportImages(versionId), file.instrument_images);
    assert.equal((await pool.query("SELECT count(*)::int AS n FROM instrument_images WHERE template_id = $1", [imported.id])).rows[0].n, 1, "the image is a row of the new template");

    const bare = await service.importTemplate({ name: "Kaal", flow: FLOW });
    assert.deepEqual(await instruments.versionInstruments(bare.versions[0].id), []);
    assert.deepEqual(await instruments.versionImages(bare.versions[0].id), []);
  });

  await t.test("deleting a template removes its instrument rows, image rows and links", async () => {
    const gone = await templates.createTemplate("Weg", FLOW);
    const image = await instruments.uploadImage(gone.id, { filename: "w.png", mime_type: "image/png", content_base64: base64("w") });
    await templates.saveVersion(gone.id, FLOW, "Met koffer", { instruments: [instrument("w")], image_ids: [image.id] });
    const versionIds = (await templates.getTemplate(gone.id)).versions.map((v) => v.id);
    const counts = async () => (await pool.query(
      `SELECT (SELECT count(*)::int FROM instruments WHERE template_id = $1) AS instruments,
              (SELECT count(*)::int FROM instrument_images WHERE template_id = $1) AS images,
              (SELECT count(*)::int FROM version_instruments WHERE version_id = ANY($2::int[])) AS instrument_links,
              (SELECT count(*)::int FROM version_instrument_images WHERE version_id = ANY($2::int[])) AS image_links`,
      [gone.id, versionIds],
    )).rows[0];
    assert.deepEqual(await counts(), { instruments: 1, images: 1, instrument_links: 1, image_links: 1 });
    await templates.deleteTemplate(gone.id);
    assert.deepEqual(await counts(), { instruments: 0, images: 0, instrument_links: 0, image_links: 0 });
  });
});
