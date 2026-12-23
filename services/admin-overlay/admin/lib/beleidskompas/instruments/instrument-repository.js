"use strict";

/**
 * The instrumentenkoffer in the database: the instruments and the images
 * their descriptions show, which belong to a template version. A saved
 * instrument or image row is never changed again; a version links the rows
 * it uses (version_instruments, version_instrument_images), and the versions
 * of a template share the rows that stayed the same. The functions come in
 * four groups:
 * - a version: its instruments and images, linking them when the version is
 *   saved (linkVersion), and exporting them;
 * - one instrument, and the images: uploading, the file;
 * - for the end-user page: one instrument with its description;
 * - for the scoring: the profiles of the instruments of the live version;
 * - for the agents: the description of an instrument of the live version.
 *
 * Every instrument that comes in goes through checkInstrument or
 * checkInstrumentenkoffer of instrument-format.js first.
 */

const { HttpError, FOREIGN_KEY_VIOLATION } = require("../shared/errors");
const { requireId } = require("../shared/ids");
const { inTransaction } = require("../shared/transaction");
const { instrumentKey, plain, checkUniqueNames, checkInstrument, checkInstrumentenkoffer } = require("./instrument-format");
const { instrumentText } = require("./instrument-text");

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

const instrumentColumns = "id::text, template_id::text, instrument_id, name, category, profile, sections";
const imageColumns = "id::text, filename, content_type AS mime_type, size";

/** `sections` with the id of the uploaded image on every image piece, or
 *  null when no image has that file name. `imageIds` maps file name to id. */
function withImageIds(sections, imageIds) {
  return sections.map((section) => ({
    ...section,
    pieces: section.pieces.map((piece) => (piece.type === "image" ? { ...piece, image_id: imageIds.get(piece.file) ?? null } : piece)),
    sections: withImageIds(section.sections, imageIds),
  }));
}

/** Returns the id of the double in `values`, or undefined. */
const doubleOf = (values) => values.find((value, i) => values.indexOf(value) !== i);

async function insertInstrument(db, templateId, instrument) {
  const { rows } = await db.query(
    "INSERT INTO instruments (template_id, instrument_id, name, category, profile, sections) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) RETURNING id::text",
    [templateId, instrument.instrument_id, instrument.name, instrument.category, JSON.stringify(instrument.profile), JSON.stringify(instrument.sections)],
  );
  return rows[0].id;
}

/**
 * Links the instruments and images of a new version of `templateId`. `db`
 * is the client of the transaction that inserts the version.
 *
 * `instruments` is the list of the version, in order. An entry `{ id }` is a
 * stored row that did not change; any other entry is an instrument in the
 * import format, which becomes a new row. `imageIds` are the stored images
 * of the version. A row of another template, which is what a new template
 * made from an existing one gets, is copied into `templateId` and the copy
 * is linked, so a template only links rows it owns.
 *
 * Within a version a name, a key and a file name occur once: a name or a
 * key that occurs twice is refused. A new instrument without a key gets one
 * made from its name and category and the first free number from 1, e.g.
 * test_test_1; it stays the same when the instrument is renamed.
 */
async function linkVersion(db, { templateId, versionId, instruments, imageIds }) {
  const isRow = (entry) => Boolean(entry) && typeof entry === "object" && Object.keys(entry).join() === "id";
  const rowIds = instruments.filter(isRow).map((entry) => requireId(entry.id));
  const stored = new Map((await db.query(`SELECT ${instrumentColumns} FROM instruments WHERE id = ANY($1::int[])`, [rowIds])).rows.map((row) => [row.id, row]));
  const missing = rowIds.find((id) => !stored.has(id));
  if (missing) throw new HttpError(400, `Instrument met id ${missing} bestaat niet`);

  const list = instruments.map((entry) => (isRow(entry) ? { row: stored.get(requireId(entry.id)) } : { instrument: checkInstrument(entry) }));
  checkUniqueNames(list.map((item) => item.row || item.instrument));
  const given = list.map((item) => (item.row || item.instrument).instrument_id).filter(Boolean);
  const double = doubleOf(given);
  if (double) throw new HttpError(400, `Instrument ${double} staat meer dan één keer in deze versie`);
  const taken = new Set(given);
  for (const { instrument } of list) {
    if (!instrument || instrument.instrument_id) continue;
    const base = instrumentKey(`${instrument.name} ${instrument.category}`);
    let n = 1;
    while (taken.has(`${base}_${n}`)) n += 1;
    instrument.instrument_id = `${base}_${n}`;
    taken.add(instrument.instrument_id);
  }

  const bodyFromRow = (row) => ({
    instrument_id: row.instrument_id, name: row.name, category: row.category, profile: row.profile, sections: row.sections,
  });
  const linked = [];
  for (const { row, instrument } of list) {
    if (row?.template_id === String(templateId)) linked.push(row.id);
    else if (row) linked.push(await insertInstrument(db, templateId, bodyFromRow(row)));
    else linked.push(await insertInstrument(db, templateId, instrument));
  }
  await db.query(
    "INSERT INTO version_instruments (version_id, instrument, position) SELECT $1, id, n - 1 FROM unnest($2::int[]) WITH ORDINALITY AS t(id, n)",
    [versionId, linked],
  );

  const ids = imageIds.map(requireId);
  const images = new Map((await db.query("SELECT id::text, template_id::text, filename FROM instrument_images WHERE id = ANY($1::int[])", [ids])).rows.map((row) => [row.id, row]));
  const lost = ids.find((id) => !images.has(id));
  if (lost) throw new HttpError(400, `Afbeelding met id ${lost} bestaat niet`);
  const doubleFile = doubleOf(ids.map((id) => images.get(id).filename));
  if (doubleFile) throw new HttpError(400, `Afbeelding ${doubleFile} staat meer dan één keer in deze versie`);
  const own = [];
  for (const id of ids) {
    own.push(images.get(id).template_id === String(templateId) ? id : (await db.query(
      "INSERT INTO instrument_images (template_id, filename, content_type, size, content) SELECT $1, filename, content_type, size, content FROM instrument_images WHERE id = $2 RETURNING id::text",
      [templateId, id],
    )).rows[0].id);
  }
  await db.query("INSERT INTO version_instrument_images (version_id, image) SELECT $1, unnest($2::int[])", [versionId, own]);
}

function createInstrumentRepository(pool) {
  /** Answers 404 unless `versionId` is a version of `templateId`. */
  async function requireVersion(templateId, versionId) {
    const { rows } = await pool.query("SELECT 1 FROM template_versions WHERE id = $1 AND template_id = $2", [requireId(versionId), requireId(templateId)]);
    if (!rows[0]) throw new HttpError(404, "Versie niet gevonden voor dit template");
  }

  async function versionInstruments(versionId) {
    return (await pool.query(
      `SELECT i.id::text, i.instrument_id, i.name, i.category, jsonb_array_length(i.sections) > 0 AS has_description
       FROM version_instruments vi JOIN instruments i ON i.id = vi.instrument WHERE vi.version_id = $1 ORDER BY vi.position`,
      [requireId(versionId)],
    )).rows;
  }

  async function versionImages(versionId) {
    return (await pool.query(
      `SELECT ${imageColumns.replace(/(^|, )/g, "$1im.")} FROM version_instrument_images vi JOIN instrument_images im ON im.id = vi.image
       WHERE vi.version_id = $1 ORDER BY im.filename`,
      [requireId(versionId)],
    )).rows;
  }

  async function getInstrument(id) {
    const { rows } = await pool.query(`SELECT ${instrumentColumns} FROM instruments WHERE id = $1`, [requireId(id)]);
    if (!rows[0]) throw new HttpError(404, "Instrument niet gevonden");
    return rows[0];
  }

  /** The instruments of a version as an instrumentenkoffer file, in order.
   *  The images are not in it. */
  async function exportInstrumentenkoffer(versionId) {
    const { rows } = await pool.query(
      `SELECT i.instrument_id, i.name, i.category, i.profile, i.sections
       FROM version_instruments vi JOIN instruments i ON i.id = vi.instrument WHERE vi.version_id = $1 ORDER BY vi.position`,
      [requireId(versionId)],
    );
    return { instruments: rows };
  }

  /** The images of a version with their files, as a template export carries them. */
  async function exportImages(versionId) {
    const { rows } = await pool.query(
      `SELECT im.filename, im.content_type AS mime_type, im.content FROM version_instrument_images vi JOIN instrument_images im ON im.id = vi.image
       WHERE vi.version_id = $1 ORDER BY im.filename`,
      [requireId(versionId)],
    );
    return rows.map(({ content, ...image }) => ({ ...image, content_base64: content.toString("base64") }));
  }

  /** Stores an image as a new row of the template. It counts for a version
   *  once a saved version links it. Pass `db` only when the upload has to be
   *  part of a transaction. */
  async function uploadImage(templateId, image, db = pool) {
    const filename = String(image.filename || "").trim();
    if (!filename) throw new HttpError(400, "Bestandsnaam is verplicht");
    if (!IMAGE_TYPES.includes(image.mime_type)) throw new HttpError(400, "Alleen afbeeldingen van het type PNG, JPEG, GIF of WebP kunnen worden geüpload");
    const content = Buffer.from(String(image.content_base64 || ""), "base64");
    try {
      return (await db.query(
        `INSERT INTO instrument_images (template_id, filename, content_type, size, content) VALUES ($1, $2, $3, $4, $5) RETURNING ${imageColumns}`,
        [requireId(templateId), filename, image.mime_type, content.length, content],
      )).rows[0];
    } catch (err) {
      if (err.code === FOREIGN_KEY_VIOLATION) throw new HttpError(404, "Template niet gevonden");
      throw err;
    }
  }

  async function getImage(id) {
    const { rows } = await pool.query("SELECT filename, content_type AS mime_type, content FROM instrument_images WHERE id = $1", [requireId(id)]);
    if (!rows[0]) throw new HttpError(404, "Afbeelding niet gevonden");
    return rows[0];
  }

  /** An instrument as the end-user page shows it on its card. An image
   *  piece gets the image with its file name in the newest version that
   *  links the instrument. */
  async function readInstrument(id) {
    const { rows } = await pool.query("SELECT id::text, name, category, sections FROM instruments WHERE id = $1", [requireId(id)]);
    if (!rows[0]) throw new HttpError(404, "Instrument niet gevonden");
    const { sections, ...instrument } = rows[0];
    const images = await pool.query(
      `SELECT im.id::text, im.filename FROM version_instrument_images vi JOIN instrument_images im ON im.id = vi.image
       WHERE vi.version_id = (SELECT MAX(version_id) FROM version_instruments WHERE instrument = $1)`,
      [id],
    );
    return { ...instrument, sections: withImageIds(sections, new Map(images.rows.map((image) => [image.filename, image.id]))) };
  }

  /** The instruments of the live version as the scoring takes them. */
  async function liveProfiles() {
    const { rows } = await pool.query(
      `SELECT i.id::text, jsonb_array_length(i.sections) > 0 AS has_description, i.instrument_id, i.name, i.category, i.profile
       FROM live JOIN version_instruments vi ON vi.version_id = live.version_id JOIN instruments i ON i.id = vi.instrument
       ORDER BY vi.position`,
    );
    return rows.map((row) => ({
      id: row.id, has_description: row.has_description, instrument_id: row.instrument_id, instrument: row.name, category: row.category,
      ...row.profile,
    }));
  }

  /** The instrument of the live version whose name is `name` (case, accents
   *  and spaces do not count), as `{ found: true, instruments: [{ name,
   *  category, text }] }`. The profile values are not part of it.
   *  Without that name: `{ found: false, names }`, with the names that contain
   *  `name` or one of its words of four or more letters (shorter words such as
   *  "de" and "van" would match nearly every name), or else every name of
   *  the live version. The agent then asks again with one of those names. */
  async function liveInstrumentInfo(name) {
    const { rows } = await pool.query(
      `SELECT i.name, i.category, i.sections
       FROM live JOIN version_instruments vi ON vi.version_id = live.version_id JOIN instruments i ON i.id = vi.instrument
       ORDER BY vi.position`,
    );
    const wanted = plain(name);
    const exact = rows.filter((row) => plain(row.name) === wanted);
    if (exact.length) return { found: true, instruments: exact.map((row) => ({ name: row.name, category: row.category, text: instrumentText(row.sections) })) };
    const parts = [wanted, ...wanted.split(/[^\p{L}\p{N}]+/u).filter((word) => word.length >= 4)];
    const candidates = rows.filter((row) => parts.some((part) => plain(row.name).includes(part)));
    return { found: false, names: (candidates.length ? candidates : rows).map((row) => row.name) };
  }

  /** Fills the instrumentenkoffer of every version of the template "SiS 4.0"
   *  with the instrumentenkoffer file `defaults` when there are no
   *  instruments at all yet, which is at the first start. Returns how many
   *  instruments it added. */
  async function loadDefaults(defaults) {
    const { instruments } = checkInstrumentenkoffer(defaults);
    return inTransaction(pool, async (db) => {
      if ((await db.query("SELECT 1 FROM instruments LIMIT 1")).rows[0]) return 0;
      const { rows } = await db.query("SELECT id FROM templates WHERE name = 'SiS 4.0' ORDER BY id LIMIT 1");
      if (!rows[0]) return 0;
      const ids = [];
      for (const instrument of instruments) ids.push(await insertInstrument(db, rows[0].id, instrument));
      await db.query(
        `INSERT INTO version_instruments (version_id, instrument, position)
         SELECT v.id, t.id, t.n - 1 FROM template_versions v CROSS JOIN unnest($2::int[]) WITH ORDINALITY AS t(id, n) WHERE v.template_id = $1`,
        [rows[0].id, ids],
      );
      return ids.length;
    });
  }

  return {
    requireVersion, versionInstruments, versionImages, getInstrument, exportInstrumentenkoffer, exportImages,
    uploadImage, getImage, readInstrument, liveProfiles, liveInstrumentInfo, loadDefaults,
  };
}

module.exports = { createInstrumentRepository, linkVersion };
