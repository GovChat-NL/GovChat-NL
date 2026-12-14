"use strict";
const fs = require("node:fs"), http = require("node:http"), assert = require("node:assert/strict");
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function request(base, route, body, token) {
  const response = await fetch(base + route, { method: body === undefined ? "GET" : "POST", headers: {
    ...(token ? { Authorization: "Bearer " + token } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }),
  }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(60000) });
  const value = await response.json(); return { status: response.status, value };
}
const backend = (route, body, admin = false) => request("http://backend:8090", route, body, (admin ? "a" : "t").repeat(40));
const control = body => request("http://synthetic:8081", "/control", body);
const stats = async () => (await request("http://synthetic:8081", "/stats")).value;
async function until(fn, label, ms = 150000) {
  const end = Date.now() + ms; let last;
  while (Date.now() < end) { try { last = await fn(); if (last) return last; } catch (e) { last = e.message; } await pause(1000); }
  throw Error("Timed out: " + label + "; last=" + JSON.stringify(last));
}
function pdf(text) {
  const filler = "x".repeat(text.includes("VERSION_TWO") ? 5000 : 2500);
  const stream = `BT /F1 12 Tf 40 700 Td (${text} BEGIN_BUDGET=7) Tj 0 -20 Td (${filler}) Tj 0 -20 Td (MIDDLE_REVIEW=11) Tj 0 -20 Td (${filler}) Tj 0 -20 Td (END_TARGET=13) Tj ET`;
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`];
  let out = "%PDF-1.4\n", offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = Buffer.byteLength(out); out += `xref\n0 6\n0000000000 65535 f \n`;
  offsets.slice(1).forEach(offset => out += `${String(offset).padStart(10, "0")} 00000 n \n`);
  return Buffer.from(out + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}
const filename = "/watch/synthetic-housing.pdf";
const one = "Synthetic housing VERSION_ONE provides twenty accessible homes";
const two = "Synthetic housing VERSION_TWO now provides forty accessible homes";
async function agent() {
  const response = await request("http://n8n:5678", "/webhook/dl-runtime-agent", {});
  assert.equal(response.status, 200); let value = response.value; if (Array.isArray(value)) value = value[0];
  assert.ok(value.output, JSON.stringify(value)); return value.output;
}
async function catalog() { const res = await backend("/v1/documents"); assert.equal(res.status, 200); return res.value.documents; }
async function admissionProbe(base, route, headers, expected) {
  const make = () => http.request(base + route, { method: "POST", agent: false,
    headers: { ...headers, "Content-Type": "application/octet-stream", "Content-Length": 50 * 1024 * 1024 } });
  const first = make(); first.on("error", () => {}); first.flushHeaders();
  // Exercise actual buffering under the largest accepted per-file configuration.
  await new Promise(resolve => first.write(Buffer.alloc(32 * 1024 * 1024, 65), resolve));
  await pause(300);
  const second = make(); const outcome = new Promise((resolve, reject) => {
    second.on("error", reject); second.on("response", res => {
      let body = ""; res.on("data", part => body += part); res.on("end", () => resolve({ status: res.statusCode, body }));
    });
  }); second.flushHeaders();
  try {
    const res = await outcome; assert.equal(res.status, 503); assert.match(res.body, new RegExp(expected));
  } finally { first.destroy(); second.destroy(); }
  await pause(500);
}
async function main() {
  if (process.argv[2] === "seed") {
    await until(async () => (await backend("/health")).value.index_ready, "real backend/Qdrant readiness", 90000);
    fs.writeFileSync(filename, pdf(one));
    await until(async () => { const value = await backend("/v1/documents?admin=true", undefined, true); return value.value.documents?.[0]?.status === "queued"; }, "watch file queued without UI", 30000);
    await pause(5000); assert.deepEqual(await catalog(), []); assert.equal((await stats()).summaries, 0);
    console.log("PASS stable watched PDF queued automatically; no autonomous publication or model call before n8n"); return;
  }
  await until(async () => { const response = await fetch("http://n8n:5678/healthz", { signal: AbortSignal.timeout(2000) }); return response.ok; }, "n8n ready", 90000);
  const first = await until(async () => (await catalog())[0], "scheduled initial publication");
  assert.equal(first.summary, "Synthetic housing provides twenty accessible homes.");
  const chainOne = JSON.parse(await agent()); assert.equal(chainOne.marker, "runtime-chain-success");
  assert.equal(chainOne.version_id, first.version_id); assert.match(chainOne.text, /VERSION_ONE/);
  await until(async () => (await stats()).outcomes.some(o => o.status === "published" && o.version_id === first.version_id), "n8n observes initial publication", 45000);
  console.log("PASS actual scheduled export + external runner + real Tika PDF/Qdrant/backend + agent catalog/search/read/summary/version");
  await control({ scenario: "full" });
  const whole = JSON.parse(await agent()); assert.equal(whole.marker, "runtime-full-summary");
  assert.equal(whole.version_id, first.version_id); assert.equal(whole.summary, "Budget 7; review 11; target 13.");
  assert.equal(whole.fully_loaded, true); assert.ok(whole.total_passages >= 3);
  const wholeBackend = await backend("/v1/tools", { action: "read_full", document_id: first.id, version_id: first.version_id });
  assert.equal(wholeBackend.status, 200); assert.equal(wholeBackend.value.total_chars, whole.total_chars);
  let offset = 0, pieces = [];
  while (true) {
    const partial = await backend("/v1/tools", { action: "read", document_id: first.id, version_id: first.version_id, offset, limit: 10 });
    pieces.push(...partial.value.passages.map(p => p.text));
    if (partial.value.next_offset === null) break;
    offset = partial.value.next_offset;
  }
  assert.equal(wholeBackend.value.text, pieces.join(""));
  console.log("PASS actual n8n catalog/read_full summarizes beginning/middle/end in distinct passages; complete response equals all partial reads");
  await control({ scenario: "chain", failSummary: true }); fs.writeFileSync(filename, pdf(two));
  await until(async () => { const r = await backend("/v1/documents?admin=true", undefined, true); return r.value.documents[0]?.status === "failed"; }, "failed replacement summary");
  assert.equal((await catalog())[0].version_id, first.version_id);
  assert.equal(JSON.parse(await agent()).version_id, first.version_id);
  await until(async () => (await stats()).outcomes.some(o => o.status === "failed"), "n8n observes summary failure", 45000);
  console.log("PASS real provider-failure replacement retains earlier active content and summary");
  await control({ failSummary: false, enabled: false, scenario: "disabled" });
  const retry = await fetch(`http://backend:8090/v1/documents/${first.id}/retry`, { method: "POST", headers: { Authorization: "Bearer " + "a".repeat(40), "Content-Length": "0" } });
  assert.equal(retry.status, 202);
  const second = await until(async () => { const d = (await catalog())[0]; return d?.version_id !== first.version_id ? d : null; }, "scheduled retry while retrieval disabled");
  assert.equal(second.summary, "Synthetic housing now provides forty accessible homes.");
  await until(async () => (await stats()).outcomes.some(o => o.status === "published" && o.version_id === second.version_id), "n8n observes retry publication", 45000);
  const beforeDisabled = (await stats()).tools;
  assert.equal(await agent(), "runtime-disabled-success"); assert.equal((await stats()).tools, beforeDisabled);
  const denied = await request("http://synthetic:8080", "/api/document-library/tools", { action: "catalog" }, "synthetic-utility-key");
  assert.equal(denied.status, 403);
  console.log("PASS retrieval policy does not stop scheduled ingestion/summaries; real agent hides disabled tool and gateway denies it");
  await control({ enabled: true, scenario: "chain" });
  const chainTwo = JSON.parse(await agent()); assert.equal(chainTwo.version_id, second.version_id); assert.match(chainTwo.text, /VERSION_TWO/);
  const stale = await backend("/v1/tools", { action: "read", document_id: first.id, version_id: first.version_id });
  assert.equal(stale.status, 409); assert.equal(stale.value.error, "stale_version");
  console.log("PASS replacement agent retrieves exact new content/summary/version; old read rejected stale");
  await control({ scenario: "full-too-large" });
  const refusal = JSON.parse(await agent()); assert.equal(refusal.marker, "runtime-full-refusal");
  assert.equal(refusal.fully_loaded, false); assert.ok(refusal.size > refusal.limit);
  const fullStale = await backend("/v1/tools", { action: "read_full", document_id: first.id, version_id: first.version_id });
  assert.equal(fullStale.status, 409);
  console.log("PASS actual n8n full-read oversized refusal preserves size/limit without partial text; old full read is stale");
  const deletion = await fetch("http://backend:8090/v1/documents/" + first.id, { method: "DELETE", headers: { Authorization: "Bearer " + "a".repeat(40) } });
  assert.equal(deletion.status, 200); assert.deepEqual(await catalog(), []);
  const revoked = await backend("/v1/tools", { action: "read", document_id: first.id, version_id: second.version_id });
  assert.equal(revoked.status, 404);
  assert.equal((await backend("/v1/tools", { action: "read_full", document_id: first.id, version_id: second.version_id })).status, 404);
  await pause(8000); assert.deepEqual(await catalog(), []);
  await until(async () => { const r = await request("http://qdrant:6333", "/collections/govchat_central_documents_runtime/points/count", { exact: true }); return r.value.result?.count === 0; }, "real vector cleanup", 45000);
  const summary = await stats(); assert.equal(summary.chains, 3); assert.equal(summary.summaries, 3); assert.ok(summary.embeddings >= 5);
  assert.equal(summary.fullReads, 1); assert.equal(summary.fullRefusals, 1);
  assert.ok(summary.polls >= 2); assert.deepEqual(summary.errors, []);
  assert.ok(summary.outcomes.some(o => o.status === "published")); assert.ok(summary.outcomes.some(o => o.status === "failed"));
  assert.doesNotMatch(JSON.stringify(summary.outcomes), /Synthetic housing|synthetic-.*key|failure_body/);
  console.log("PASS immediate revocation, unchanged watched-file tombstone, real Qdrant cleanup and safe ingestion metadata");
  console.log("RUNTIME_COUNTS " + JSON.stringify({ summaries: summary.summaries, embeddings: summary.embeddings, chats: summary.chats, tools: summary.tools, starts: summary.starts, polls: summary.polls, chains: summary.chains, fullReads: summary.fullReads, fullRefusals: summary.fullRefusals }));
  await admissionProbe("http://backend:8090", "/v1/documents?filename=synthetic-load.txt", { Authorization: "Bearer " + "a".repeat(40) }, "body_capacity_exceeded");
  const csrf = await request("http://synthetic:8080", "/api/admin/document-library/csrf", undefined, "synthetic-admin-session");
  await admissionProbe("http://synthetic:8080", "/api/admin/document-library/documents?filename=synthetic-load.txt",
    { Authorization: "Bearer synthetic-admin-session", Origin: "http://synthetic:8080", "X-CSRF-Token": csrf.value.csrfToken }, "BODY_CAPACITY_EXCEEDED");
  const recovered = await request("http://synthetic:8080", "/api/document-library/tools", { action: "catalog" }, "synthetic-utility-key");
  assert.equal(recovered.status, 200); assert.deepEqual(recovered.value.documents, []);
  assert.equal((await backend("/health")).status, 200);
  console.log("PASS real backend/gateway 50 MiB declared upload overload rejected before second body; 32 MiB partial buffers aborted, budget released, APIs recover");
}
main().catch(error => { console.error(error); process.exitCode = 1; });
