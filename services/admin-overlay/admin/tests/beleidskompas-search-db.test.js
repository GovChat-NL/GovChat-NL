"use strict";

// Runs the search against a real Postgres, like beleidskompas-db.test.js:
// `make test-beleidskompas-db`. Without the settings the test is skipped.

const test = require("node:test");
const assert = require("node:assert/strict");

const { connectionSettings, applyMigrations, listMigrations } = require("../db/connection");
const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");
const { INDEX_VERSION } = require("../lib/beleidskompas/documents/index-documents");

const enabled = String(process.env.BELEIDSKOMPAS_DB_TEST || "").toLowerCase() === "true" && connectionSettings().host;

const DIMENSIONS = 3072;

/** An embedding that points along `axis`. Two embeddings along the same
 *  axis mean the same, two along different axes have nothing in common.
 *  `aside` turns it a little away from its axis. */
function embeddingAlong(axis, aside = 0) {
  const embedding = new Array(DIMENSIONS).fill(0);
  embedding[axis] = 1;
  embedding[DIMENSIONS - 1] = aside;
  return embedding;
}

function chunk(number, text, embedding, section = number) {
  return { number, section, heading: "", text, location: "", page: number, embedding, embeddingModel: "test" };
}

const skip = !enabled && "set BELEIDSKOMPAS_DB_TEST=true and the BELEIDSKOMPAS_DB_* settings";

/** A pool on a schema of its own, which is dropped after test `t`, with
 *  `migrations` run in it. The pool has one connection, so the migrations
 *  run on one connection. */
async function openSchema(t, migrations = listMigrations()) {
  const { Pool } = require("pg");
  const schema = `search_test_${process.pid}_${Date.now()}`;
  const admin = new Pool(connectionSettings());
  await admin.query(`CREATE SCHEMA ${schema}`);
  // public stays on the path for the pgvector types.
  const pool = new Pool({ ...connectionSettings(), options: `-c search_path=${schema},public`, max: 1 });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  await applyMigrations((sql, params) => pool.query(sql, params), migrations);
  return pool;
}

/** The repository on a new schema, and a function that uploads a document
 *  to the library of a template. */
async function openRepository(t) {
  const pool = await openSchema(t);
  const repository = createDocumentRepository(pool);
  const { rows: [template] } = await pool.query("INSERT INTO templates (name) VALUES ('Test') RETURNING id");
  const upload = (filename) => repository.uploadDocument({ filename, content_base64: Buffer.from(filename).toString("base64"), template_id: template.id });
  return { pool, repository, upload };
}

test("searchChunks ranks by meaning and by words, within the given documents", { skip }, async (t) => {
  const { repository, upload } = await openRepository(t);
  const kader = await upload("kader.txt");
  const other = await upload("other.txt");

  await repository.saveChunks(kader.id, [
    chunk(1, "De provincie verleent een subsidie aan gemeenten.", embeddingAlong(0)),
    chunk(2, "Een verordening regelt het toezicht.", embeddingAlong(0, 0.5)),
    chunk(3, "Subsidie is een financieel instrument.", embeddingAlong(1)),
    chunk(4, "Het weer in Limburg is wisselend.", embeddingAlong(2)),
  ], INDEX_VERSION);
  await repository.saveChunks(other.id, [chunk(1, "Subsidie voor laadpalen.", embeddingAlong(0))], INDEX_VERSION);

  const search = (documentIds) => repository.searchChunks({ question: "Welke subsidie past hierbij?", embedding: embeddingAlong(0), documentIds, limit: 3, minSimilarity: 0.4 });
  const found = await search([kader.id]);

  // Chunk 1 is the closest in meaning and holds the word. Chunk 2 is only
  // close in meaning, chunk 3 only holds the word, chunk 4 neither.
  assert.equal(found[0].chunk_number, 1);
  assert.deepEqual(found.slice(1).map((c) => c.chunk_number).sort(), [2, 3]);
  assert.ok(found[0].score > found[1].score);
  assert.ok(found.every((c) => c.document_id === kader.id && c.filename === "kader.txt"));
  assert.ok(found[0].similarity > 0.99);
  assert.equal(found[0].page, 1);

  assert.deepEqual(await search([]), []);
});

test("searchChunks gives every document whose best chunk is close enough a place, also next to a large document", { skip }, async (t) => {
  const { repository, upload } = await openRepository(t);
  const large = await upload("groot.txt");
  const small = await upload("klein.txt");

  // 25 chunks close to the question and with its word: they fill both
  // lists of 20. The chunk of the small document is less close, about 0.6,
  // and does not hold the word.
  await repository.saveChunks(large.id, Array.from({ length: 25 }, (_, i) => chunk(i + 1, `Subsidie regel ${i + 1}.`, embeddingAlong(0, 0.1 + i * 0.01))), INDEX_VERSION);
  await repository.saveChunks(small.id, [chunk(1, "Laadpalen in de wijk.", embeddingAlong(0, 1.33))], INDEX_VERSION);

  const search = (minSimilarity) => repository.searchChunks({ question: "Welke subsidie past hierbij?", embedding: embeddingAlong(0), documentIds: [large.id, small.id], limit: 8, minSimilarity });

  const found = await search(0.4);
  assert.equal(found.length, 8);
  const fromSmall = found.filter((c) => c.document_id === small.id);
  assert.equal(fromSmall.length, 1, "the small document gets its place");
  assert.ok(fromSmall[0].similarity > 0.55 && fromSmall[0].similarity < 0.65);
  assert.equal(fromSmall[0].section_number, 1);
  assert.deepEqual(found.map((c) => c.score), found.map((c) => c.score).sort((a, b) => b - a), "the best score first");

  const withHigherBar = await search(0.7);
  assert.equal(withHigherBar.length, 8);
  assert.ok(withHigherBar.every((c) => c.document_id === large.id), "below the bar it has no place");
});

test("getSection gives the chunks of the section of a chunk in reading order, up to the maximum, and only of a readable document", { skip }, async (t) => {
  const { pool, repository, upload } = await openRepository(t);
  const kader = await upload("kader.txt");
  const other = await upload("other.txt");
  const text = (letter) => letter.repeat(100);
  await repository.saveChunks(kader.id, [
    chunk(1, text("a"), embeddingAlong(0), 1),
    chunk(2, text("b"), embeddingAlong(0), 2),
    chunk(3, text("c"), embeddingAlong(0), 2),
    chunk(4, text("d"), embeddingAlong(0), 2),
    chunk(5, text("e"), embeddingAlong(0), 2),
    chunk(6, text("f"), embeddingAlong(0), 3),
  ], INDEX_VERSION);
  const { rows } = await pool.query("SELECT id::text FROM document_chunks WHERE document_id = $1 AND chunk_number = 3", [kader.id]);
  const chunkId = rows[0].id;
  const section = async (maxLength, documentIds = [kader.id]) => (await repository.getSection({ chunkId, documentIds, maxLength })).map((c) => c.chunk_number);

  assert.deepEqual(await section(4000), [2, 3, 4, 5]);
  // The nearest chunks first, the one before before the one after.
  assert.deepEqual(await section(250), [2, 3]);
  assert.deepEqual(await section(300), [2, 3, 4]);
  // The chunk itself, also when it alone is longer.
  assert.deepEqual(await section(50), [3]);
  const [found] = await repository.getSection({ chunkId, documentIds: [kader.id], maxLength: 50 });
  assert.deepEqual(found, { id: chunkId, document_id: kader.id, filename: "kader.txt", chunk_number: 3, heading: "", text: text("c"), location: "", page: 3 });

  assert.deepEqual(await section(4000, [other.id]), [], "a chunk of a document that may not be read gives nothing");
  assert.deepEqual(await repository.getSection({ chunkId: "x", documentIds: [kader.id], maxLength: 4000 }), []);
});

test("a document with chunks of an older index version waits again, and gets its new chunks without duplicates", { skip }, async (t) => {
  const { pool, repository, upload } = await openRepository(t);
  const old = await upload("old.txt");
  const current = await upload("current.txt");
  const failed = await upload("failed.txt");
  const chunks = [chunk(1, "Een.", embeddingAlong(0)), chunk(2, "Twee.", embeddingAlong(1))];
  await repository.saveChunks(old.id, chunks, INDEX_VERSION - 1);
  await repository.saveChunks(current.id, chunks, INDEX_VERSION);
  await repository.saveChunks(failed.id, chunks, INDEX_VERSION - 1);
  await repository.markFailed(failed.id, "model unavailable");

  await repository.requeueOutdated(INDEX_VERSION);
  const status = async () => (await pool.query("SELECT filename, index_status FROM documents ORDER BY id")).rows.map((d) => [d.filename, d.index_status]);
  assert.deepEqual(await status(), [["old.txt", "pending"], ["current.txt", "ready"], ["failed.txt", "failed"]]);
  const stored = async (documentId) => (await pool.query("SELECT chunk_number, index_version FROM document_chunks WHERE document_id = $1 ORDER BY chunk_number", [documentId])).rows;
  assert.equal((await stored(old.id)).length, 2, "its old chunks stay searchable meanwhile");

  assert.equal(String(await repository.takePending()), old.id);
  await repository.saveChunks(old.id, [...chunks, chunk(3, "Drie.", embeddingAlong(2))], INDEX_VERSION);
  assert.deepEqual(await stored(old.id), [1, 2, 3].map((number) => ({ chunk_number: number, index_version: INDEX_VERSION })));
  assert.deepEqual(await status(), [["old.txt", "ready"], ["current.txt", "ready"], ["failed.txt", "failed"]]);
});

test("the migration gives every chunk that is already stored a section of its own", { skip }, async (t) => {
  const migrations = listMigrations();
  const pool = await openSchema(t, migrations.filter((m) => m.name < "0014"));
  const { rows: [template] } = await pool.query("INSERT INTO templates (name) VALUES ('Test') RETURNING id");
  const { rows: [document] } = await pool.query("INSERT INTO documents (sha256, filename, content_type, size, content, template_id) VALUES ('1', 'kader.txt', 'text/plain', 1, 'x', $1) RETURNING id", [template.id]);
  for (const number of [1, 2]) {
    await pool.query(
      "INSERT INTO document_chunks (document_id, chunk_number, text, embedding, embedding_model, index_version) VALUES ($1, $2, 'Tekst.', $3::halfvec, 'test', 1)",
      [document.id, number, `[${embeddingAlong(0).join(",")}]`],
    );
  }

  await applyMigrations((sql, params) => pool.query(sql, params), migrations);
  const { rows } = await pool.query("SELECT chunk_number, section_number FROM document_chunks ORDER BY chunk_number");
  assert.deepEqual(rows, [{ chunk_number: 1, section_number: 1 }, { chunk_number: 2, section_number: 2 }]);
});
