"use strict";

const ID = "govchat-document-library-ingestion";

// Self-contained native runner boundary. Never emit credentials, URLs, upstream
// errors or source content as node data, including on transport failures.
async function coordinateIngestion(env, load, current) {
  const unavailable = status => ({ status });
  const token = String(env.API_PROXY_TOKEN || "").trim();
  let url;
  try {
    const { URL } = load("url");
    url = new URL(String(env.CRAWLER_ADMIN_BASE_URL || "http://govchat-overlay-admin:3002"));
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || url.search || url.hash || url.pathname !== "/") return unavailable("configuration_unavailable");
    url.pathname = "/api/document-library/ingestion/" + (current?.status === "processing" ? "status" : "run");
  } catch { return unavailable("configuration_unavailable"); }
  if (!token || token.length > 8192 || /\s/.test(token)) return unavailable("auth_unavailable");
  let body;
  if (current?.status === "processing") {
    if (typeof current.version_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(current.version_id)
        || typeof current.attempt_id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(current.attempt_id)
        || !Number.isSafeInteger(current.attempt) || current.attempt < 1 || current.attempt > 1000000) return unavailable("configuration_unavailable");
    body = JSON.stringify({ version_id: current.version_id, attempt: current.attempt, attempt_id: current.attempt_id });
  }
  return new Promise(resolve => {
    let timer, done = false;
    const finish = result => { if (!done) { done = true; clearTimeout(timer); resolve(result); } };
    try {
      const req = load(url.protocol === "https:" ? "https" : "http").request(url, {
        method: "POST", agent: false,
        headers: { Authorization: "Bearer " + token, "Content-Length": body ? Buffer.byteLength(body) : 0, "Content-Type": "application/json", Accept: "application/json", "Accept-Encoding": "identity" },
      }, res => {
        if (res.statusCode !== 200 || !/^application\/json(?:;|$)/i.test(res.headers["content-type"] || "") || ![undefined, "identity"].includes(res.headers["content-encoding"])) {
          finish(unavailable("gateway_unavailable")); res.destroy(); return;
        }
        let size = 0; const chunks = [];
        res.on("data", chunk => {
          size += chunk.length;
          if (size > 4096) { finish(unavailable("gateway_unavailable")); res.destroy(); } else chunks.push(chunk);
        });
        res.on("error", () => finish(unavailable("gateway_unavailable")));
        res.on("end", () => {
          try {
            const value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (["idle", "busy"].includes(value.status)) {
              if (current?.status === "processing") throw Error();
              return finish({ status: value.status });
            }
            const uuid = item => typeof item === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(item);
            if (!["processing", "published", "retry_scheduled", "failed", "superseded"].includes(value.status) || !uuid(value.document_id) || !uuid(value.version_id) || !uuid(value.attempt_id)
                || !Number.isSafeInteger(value.attempt) || value.attempt < 1 || value.attempt > 1000000
                || !Number.isSafeInteger(value.duration_ms) || value.duration_ms < 0 || value.duration_ms > 1950000) throw Error();
            const errors = ["summary_failed", "invalid_summary_response", "processing_timeout", "version_superseded", "invalid_blob", "unsafe_blob", "empty_extracted_text", "too_many_passages", "upstream_timeout", "upstream_unavailable", "processing_failed"];
            if (current?.status === "processing" && (value.version_id !== current.version_id || value.attempt !== current.attempt || value.attempt_id !== current.attempt_id)) throw Error();
            finish({ status: value.status, document_id: value.document_id, version_id: value.version_id, attempt: value.attempt, attempt_id: value.attempt_id, duration_ms: value.duration_ms,
              error_code: errors.includes(value.error_code) ? value.error_code : null });
          } catch { finish(unavailable("gateway_unavailable")); }
        });
      });
      timer = setTimeout(() => { finish(unavailable("gateway_timeout")); req.destroy(); }, 35000);
      req.on("error", () => finish(unavailable("gateway_unavailable")));
      req.end(body);
    } catch { finish(unavailable("gateway_unavailable")); }
  });
}

function ingestionWorkflow() {
  return { id: ID, name: "GovChat documentbibliotheek ingestie", active: true,
    nodes: [
      { id: "schedule", name: "Ingestion Schedule", type: "n8n-nodes-base.scheduleTrigger", typeVersion: 1.2, position: [0, 0],
        parameters: { rule: { interval: [{ field: "minutes", minutesInterval: 1 }] } } },
      { id: "ingest", name: "Coordinate Durable Ingestion", type: "n8n-nodes-base.code", typeVersion: 2, position: [240, 0],
        parameters: { jsCode: `${coordinateIngestion.toString().replace(/\r\n?/g, "\n")}\nreturn [{json:await coordinateIngestion($env, require, $json)}];` } },
      { id: "processing", name: "Still Processing", type: "n8n-nodes-base.if", typeVersion: 2.2, position: [480, 0],
        parameters: { conditions: { options: { caseSensitive: true, leftValue: "", typeValidation: "strict", version: 2 },
          conditions: [{ id: "pending", leftValue: "={{ $json.status }}", rightValue: "processing", operator: { type: "string", operation: "equals" } }], combinator: "and" }, options: {} } },
      { id: "wait", name: "Wait Before Status Poll", type: "n8n-nodes-base.wait", typeVersion: 1.1, position: [720, -100],
        parameters: { amount: 15, unit: "seconds" }, webhookId: "govchat-document-library-ingestion-wait" },
    ], connections: {
      "Ingestion Schedule": { main: [[{ node: "Coordinate Durable Ingestion", type: "main", index: 0 }]] },
      "Coordinate Durable Ingestion": { main: [[{ node: "Still Processing", type: "main", index: 0 }]] },
      "Still Processing": { main: [[{ node: "Wait Before Status Poll", type: "main", index: 0 }], []] },
      "Wait Before Status Poll": { main: [[{ node: "Coordinate Durable Ingestion", type: "main", index: 0 }]] },
    },
    settings: { callerPolicy: "workflowsFromSameOwner", executionOrder: "v1", executionTimeout: 1980,
      saveDataSuccessExecution: "all", saveDataErrorExecution: "all", saveManualExecutions: true, saveExecutionProgress: false } };
}

// Targeted offline export ONLY; no broad orchestrator regeneration or deployment.
if (require.main === module) {
  const fs = require("node:fs"), path = require("node:path");
  fs.writeFileSync(path.resolve(__dirname, "../agents/n8n/workflows", ID + ".json"), JSON.stringify([ingestionWorkflow()], null, 2) + "\n");
}
module.exports = { ID, coordinateIngestion, ingestionWorkflow };
