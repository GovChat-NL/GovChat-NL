"use strict";

// The database test in beleidskompas-case-documents-db.test.js proves that a chat
// document is not found through the library routes. This one runs without a
// database: every query of the library routes that works on an id has to stay
// within the library, like the list does.

const test = require("node:test");
const assert = require("node:assert/strict");

const { createDocumentRepository } = require("../lib/beleidskompas/documents/document-repository");

const sqlOf = async (call) => {
  let sql = "";
  const query = async (text) => { sql += `${text}\n`; return { rows: [] }; };
  const repository = createDocumentRepository({ query, connect: async () => ({ query, release() {} }) });
  await call(repository).catch(() => {});
  return sql;
};

test("the library routes that work on an id only reach library documents", async () => {
  const calls = {
    updateDocument: (repository) => repository.updateDocument("1", { filename: "naam.txt" }),
    getDocument: (repository) => repository.getDocument("1"),
    deleteDocument: (repository) => repository.deleteDocument("1"),
    requeue: (repository) => repository.requeue("1"),
  };
  for (const [name, call] of Object.entries(calls)) {
    assert.match(await sqlOf(call), /case_id IS NULL/, name);
  }
});
