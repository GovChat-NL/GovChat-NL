"use strict";
// Read only this project's private SQLite database, never an installation DB.
const assert = require("node:assert/strict");
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync("/home/node/.n8n/database.sqlite", { readOnly: true });
const rows = db.prepare('SELECT e.id,e.status,e.mode,d.data FROM execution_entity e JOIN execution_data d ON d.executionId=e.id WHERE e.workflowId=?').all("govchat-document-library-ingestion");
assert.ok(rows.length >= 3, JSON.stringify(rows));
assert.ok(rows.filter(r => r.status === "success" && r.mode === "trigger").length >= 3, JSON.stringify(rows.map(r => [r.id, r.status, r.mode])));
for (const row of rows) assert.doesNotMatch(row.data, /Synthetic housing|synthetic-(?:utility|backend-provider)-key|synthetic_failure_body/);
assert.ok(rows.some(r => r.data.includes('published'))); assert.ok(rows.some(r => r.data.includes('failed')));
assert.ok(rows.some(r => r.data.includes('Wait Before Status Poll')));
console.log("PASS actual n8n SQLite scheduled trigger/Wait/outcome executions: " + JSON.stringify(rows.map(r => ({ id: r.id, status: r.status, mode: r.mode }))));
db.close();
