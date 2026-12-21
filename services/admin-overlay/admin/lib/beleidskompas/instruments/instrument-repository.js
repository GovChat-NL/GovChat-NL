"use strict";

/**
 * The instrumentenkoffer in the database: the instruments of each template
 * and the images their descriptions show. The functions come in four groups:
 * - the instruments of a template: listing, adding, replacing, removing,
 *   ordering, and importing a library file;
 * - the images of a template: listing, uploading, the file, removing;
 * - for the end-user page: one instrument with its description;
 * - for the scoring: the profiles of the instruments of the live template.
 *
 * Every instrument that comes in goes through checkInstrument or
 * checkLibrary of instrument-format.js first.
 */

const { HttpError, FOREIGN_KEY_VIOLATION } = require("../shared/errors");
const { requireId } = require("../shared/ids");
const { inTransaction } = require("../shared/transaction");
const { checkInstrument, checkLibrary } = require("./instrument-format");

// Postgres raises this code when a row would take a key that another row has.
const UNIQUE_VIOLATION = "23505";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

const listColumns = "id::text, instrument_id, name, category, jsonb_array_length(sections) > 0 AS has_description";
const instrumentColumns = "id::text, template_id::text, instrument_id, name, category, profile, sections";
const imageColumns = "id::text, filename, content_type AS mime_type, size";

/** The file names of the images in `sections`, and in their sections. */
function imageFiles(sections) {
  return sections.flatMap((section) => [
    ...section.pieces.filter((piece) => piece.type === "image").map((piece) => piece.file),
    ...imageFiles(section.sections),
  ]);
}

/** `sections` with the id of the uploaded image on every image piece, or
 *  null when no image has that file name. `imageIds` maps file name to id. */
function withImageIds(sections, imageIds) {
  return sections.map((section) => ({
    ...section,
    pieces: section.pieces.map((piece) => (piece.type === "image" ? { ...piece, image_id: imageIds.get(piece.file) ?? null } : piece)),
    sections: withImageIds(section.sections, imageIds),
  }));
}

/** Turns a clash on the instrument_id into a 409. */
function clash(err, instrument) {
  if (err.code === UNIQUE_VIOLATION) throw new HttpError(409, `Er is al een instrument met instrument_id ${instrument.instrument_id} in dit template`);
  throw err;
}

function createInstrumentRepository(pool) {
  /** Locks the template, so instruments are added one after the other and
   *  each gets its own place at the end. */
  async function lockTemplate(db, templateId) {
    const { rows } = await db.query("SELECT id FROM templates WHERE id = $1 FOR UPDATE", [requireId(templateId)]);
    if (!rows[0]) throw new HttpError(404, "Template niet gevonden");
    return rows[0].id;
  }

  async function insertInstrument(db, templateId, instrument) {
    try {
      const { rows } = await db.query(
        `INSERT INTO instruments (template_id, instrument_id, name, category, position, profile, sections)
         SELECT $1, $2, $3, $4, COALESCE(MAX(position), 0) + 1, $5::jsonb, $6::jsonb FROM instruments WHERE template_id = $1
         RETURNING id::text`,
        [templateId, instrument.instrument_id, instrument.name, instrument.category, JSON.stringify(instrument.profile), JSON.stringify(instrument.sections)],
      );
      return rows[0].id;
    } catch (err) {
      return clash(err, instrument);
    }
  }

  async function listInstruments(templateId) {
    return (await pool.query(`SELECT ${listColumns} FROM instruments WHERE template_id = $1 ORDER BY position, id`, [requireId(templateId)])).rows;
  }

  async function getInstrument(id) {
    const { rows } = await pool.query(`SELECT ${instrumentColumns} FROM instruments WHERE id = $1`, [requireId(id)]);
    if (!rows[0]) throw new HttpError(404, "Instrument niet gevonden");
    return rows[0];
  }

  async function addInstrument(templateId, input) {
    const instrument = checkInstrument(input);
    const id = await inTransaction(pool, async (db) => insertInstrument(db, await lockTemplate(db, templateId), instrument));
    return getInstrument(id);
  }

  async function replaceInstrument(id, input) {
    const instrument = checkInstrument(input);
    try {
      const { rows } = await pool.query(
        "UPDATE instruments SET instrument_id = $2, name = $3, category = $4, profile = $5::jsonb, sections = $6::jsonb WHERE id = $1 RETURNING id",
        [requireId(id), instrument.instrument_id, instrument.name, instrument.category, JSON.stringify(instrument.profile), JSON.stringify(instrument.sections)],
      );
      if (!rows[0]) throw new HttpError(404, "Instrument niet gevonden");
    } catch (err) {
      clash(err, instrument);
    }
    return getInstrument(id);
  }

  async function removeInstrument(id) {
    const { rows } = await pool.query("DELETE FROM instruments WHERE id = $1 RETURNING id", [requireId(id)]);
    if (!rows[0]) throw new HttpError(404, "Instrument niet gevonden");
  }

  /** Puts the instruments of a template in the order of `ids`. */
  async function setOrder(templateId, ids) {
    if (!Array.isArray(ids)) throw new HttpError(400, "ids moet een lijst zijn");
    const order = ids.map(requireId);
    await inTransaction(pool, async (db) => {
      const { rows } = await db.query("SELECT id::text FROM instruments WHERE template_id = $1 FOR UPDATE", [await lockTemplate(db, templateId)]);
      const current = new Set(rows.map((row) => row.id));
      if (new Set(order).size !== order.length || order.length !== current.size || order.some((id) => !current.has(id))) {
        throw new HttpError(400, "De volgorde moet precies de instrumenten van dit template bevatten");
      }
      await db.query(
        "UPDATE instruments SET position = o.position FROM unnest($1::int[]) WITH ORDINALITY AS o(id, position) WHERE instruments.id = o.id",
        [order],
      );
    });
  }

  /** Imports a library file into a template: an instrument with an
   *  instrument_id the template has replaces that instrument and keeps its
   *  place, a new one comes at the end in the order of the file, and the
   *  instruments that are not in the file stay as they are. Pass `db`, a
   *  client inside a transaction, only when the import has to be part of
   *  that transaction. */
  async function importLibrary(templateId, library, db) {
    const { instruments } = checkLibrary(library);
    const run = async (db) => {
      const id = await lockTemplate(db, templateId);
      let added = 0;
      let replaced = 0;
      for (const instrument of instruments) {
        const { rowCount } = await db.query(
          "UPDATE instruments SET name = $3, category = $4, profile = $5::jsonb, sections = $6::jsonb WHERE template_id = $1 AND instrument_id = $2",
          [id, instrument.instrument_id, instrument.name, instrument.category, JSON.stringify(instrument.profile), JSON.stringify(instrument.sections)],
        );
        if (rowCount) replaced += 1;
        else {
          await insertInstrument(db, id, instrument);
          added += 1;
        }
      }
      const files = [...new Set(instruments.flatMap((instrument) => imageFiles(instrument.sections)))];
      const { rows } = await db.query("SELECT filename FROM instrument_images WHERE template_id = $1 AND filename = ANY($2::text[])", [id, files]);
      const uploaded = new Set(rows.map((row) => row.filename));
      return { added, replaced, missing_images: files.filter((file) => !uploaded.has(file)).sort() };
    };
    return db ? run(db) : inTransaction(pool, run);
  }

  async function listImages(templateId) {
    return (await pool.query(`SELECT ${imageColumns} FROM instrument_images WHERE template_id = $1 ORDER BY filename`, [requireId(templateId)])).rows;
  }

  /** Stores an image. An image with the same file name in the template gets the new file. */
  async function uploadImage(templateId, image) {
    const filename = String(image.filename || "").trim();
    if (!filename) throw new HttpError(400, "Bestandsnaam is verplicht");
    if (!IMAGE_TYPES.includes(image.mime_type)) throw new HttpError(400, "Alleen afbeeldingen van het type PNG, JPEG, GIF of WebP kunnen worden geüpload");
    const content = Buffer.from(String(image.content_base64 || ""), "base64");
    try {
      return (await pool.query(
        `INSERT INTO instrument_images (template_id, filename, content_type, size, content) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (template_id, filename) DO UPDATE SET content_type = EXCLUDED.content_type, size = EXCLUDED.size, content = EXCLUDED.content
         RETURNING ${imageColumns}`,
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

  async function removeImage(id) {
    const { rows } = await pool.query("DELETE FROM instrument_images WHERE id = $1 RETURNING id", [requireId(id)]);
    if (!rows[0]) throw new HttpError(404, "Afbeelding niet gevonden");
  }

  /** An instrument as the end-user page shows it on its card. */
  async function readInstrument(id) {
    const { rows } = await pool.query("SELECT id::text, template_id, name, category, sections FROM instruments WHERE id = $1", [requireId(id)]);
    if (!rows[0]) throw new HttpError(404, "Instrument niet gevonden");
    const { template_id: templateId, sections, ...instrument } = rows[0];
    const images = await pool.query("SELECT id::text, filename FROM instrument_images WHERE template_id = $1", [templateId]);
    return { ...instrument, sections: withImageIds(sections, new Map(images.rows.map((image) => [image.filename, image.id]))) };
  }

  /** The instruments of the live template as the scoring takes them. */
  async function liveProfiles() {
    const { rows } = await pool.query(
      `SELECT i.id::text, jsonb_array_length(i.sections) > 0 AS has_description, i.instrument_id, i.name, i.category, i.profile
       FROM instruments i JOIN live ON live.template_id = i.template_id
       ORDER BY i.position, i.id`,
    );
    return rows.map((row) => ({
      id: row.id, has_description: row.has_description, instrument_id: row.instrument_id, instrument: row.name, category: row.category,
      ...row.profile,
    }));
  }

  /** Fills the instrumentenkoffer of the template "SiS 4.0" with `library`
   *  when no template has instruments yet, which is at the first start.
   *  Returns how many instruments it added. */
  async function loadDefaults(library) {
    return inTransaction(pool, async (db) => {
      if ((await db.query("SELECT 1 FROM instruments LIMIT 1")).rows[0]) return 0;
      const { rows } = await db.query("SELECT id FROM templates WHERE name = 'SiS 4.0' ORDER BY id LIMIT 1");
      if (!rows[0]) return 0;
      return (await importLibrary(rows[0].id, library, db)).added;
    });
  }

  return {
    listInstruments, getInstrument, addInstrument, replaceInstrument, removeInstrument, setOrder, importLibrary,
    listImages, uploadImage, getImage, removeImage, readInstrument, liveProfiles, loadDefaults,
  };
}

module.exports = { createInstrumentRepository };
