"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createWorkflowSync, ORCHESTRATOR_ID } = require("../lib/beleidskompas/n8n-sync");

const BASE = "http://n8n:5678/api/v1";
const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sync-key-")), "key");
fs.writeFileSync(keyFile, "sleutel\n");
const env = { N8N_API_KEY_FILE: keyFile };
const steps = (...ids) => ids.map((id, i) => ({ id, nr: i + 1, title: id, substeps: [] }));
// One step more than the four agents n8n has, so the fifth agent is new.
const five = steps("stap1", "nieuw", "stap2", "stap3", "stap4");
const agent = (id, name) => ({ id, name, active: true, isArchived: false, nodes: [], connections: {} });

/** An n8n with workflows in memory. `fail(method, route)` returns a status
 *  to answer with, or "down" to make fetch throw. */
function fakeN8n(workflows, fail = () => undefined) {
  const store = new Map(workflows.map((w) => [w.id, structuredClone(w)]));
  const calls = [];
  let created = 0;
  const answer = (status, data) => ({ ok: status < 300, status, text: async () => JSON.stringify(data) });
  async function fetch(url, { method, headers, body }) {
    assert.equal(headers["X-N8N-API-KEY"], "sleutel");
    const route = url.slice(BASE.length).split("?")[0];
    calls.push(`${method} ${route}`);
    const failure = fail(method, route, calls);
    if (failure === "down") throw new TypeError("fetch failed");
    if (failure === "apioff") return { ok: false, status: 404, text: async () => "<!DOCTYPE html>" };
    if (failure) return answer(failure, { message: "nee" });
    const [, , id, action] = route.split("/");
    const input = body && JSON.parse(body);
    if (method === "GET" && !id) return answer(200, { data: [...store.values()], nextCursor: null });
    if (method === "POST" && !id) {
      const workflow = { ...input, id: `n8n-${++created}`, active: false, isArchived: false };
      store.set(workflow.id, workflow);
      return answer(200, workflow);
    }
    const workflow = store.get(id);
    if (!workflow) return answer(404, { message: "not found" });
    if (method === "PUT") Object.assign(workflow, input);
    if (action === "activate") workflow.active = true;
    if (method === "DELETE") store.delete(id);
    return answer(200, workflow);
  }
  return { fetch, store, calls };
}

const quiet = () => {
  const lines = [];
  return { lines, log: () => {}, warn: (...args) => lines.push(args.join(" ")), error: (...args) => lines.push(args.join(" ")) };
};

// After make rebuild: the orchestrator and the four default agents, plus a workflow of something else.
const tool = (id) => ({ type: "@n8n/n8n-nodes-langchain.toolWorkflow", parameters: { workflowId: { value: id } } });
const bootstrapped = (calls = ["stap1", "stap2", "stap3", "stap4"]) => [
  { ...agent(ORCHESTRATOR_ID, "Beleidskompas - Orchestrator"), nodes: [{ name: "oud", type: "n8n-nodes-base.code" }, ...calls.map((id) => tool(`govchat-beleidskompas-agent-${id}`))] },
  ...["stap1", "stap2", "stap3", "stap4"].map((id, i) => agent(`govchat-beleidskompas-agent-${id}`, `Beleidskompas - Agent stap ${i + 1}`)),
  agent("versimpelaar", "Versimpelaar B1"),
];
const toolIds = (n8n) => n8n.store.get(ORCHESTRATOR_ID).nodes.filter((n) => n.type?.endsWith("toolWorkflow")).map((n) => n.parameters.workflowId.value);

test("without a key the sync is off: a deploy does not call n8n, and the start waits for it, then shows a notice; a key file written later turns it on", async () => {
  const n8n = fakeN8n(bootstrapped());
  const log = quiet();
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "sync-key-")), "key");
  const sync = createWorkflowSync({ fetch: n8n.fetch, env: { N8N_API_KEY_FILE: file }, log });
  await (await sync.apply({ steps: steps("stap1") }))();
  await sync.deleteRemoved();
  await sync.syncInBackground(async () => ({ steps: steps("stap1") }), { attempts: 2, delayMs: 0 });
  assert.deepEqual(n8n.calls, []);
  assert.match(sync.problem(), /n8n-bootstrap heeft geen API-sleutel gemaakt/);
  fs.writeFileSync(file, "sleutel\n");
  await (await sync.apply({ steps: steps("stap1") }))();
  assert.ok(n8n.calls.length > 0);
});

test("a deploy updates the agents that exist, creates and activates a new one, then points the orchestrator at them", async () => {
  const n8n = fakeN8n(bootstrapped());
  const before = toolIds(n8n);
  const sync = createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() });
  await sync.apply({ steps: five });
  assert.deepEqual(n8n.calls, [
    "GET /workflows",
    ...[1, 2, 3, 4].map((nr) => `PUT /workflows/govchat-beleidskompas-agent-stap${nr}`),
    "POST /workflows",
    "POST /workflows/n8n-1/activate",
    `GET /workflows/${ORCHESTRATOR_ID}`,
    `PUT /workflows/${ORCHESTRATOR_ID}`,
    "GET /workflows",
  ]);
  assert.deepEqual([n8n.store.get("n8n-1").name, n8n.store.get("n8n-1").active], ["Beleidskompas - Agent stap 5", true]);
  assert.deepEqual(toolIds(n8n), [...before, "n8n-1"]);
});

test("after the deploy, the agents the orchestrator no longer calls are deleted; nothing else is touched", async () => {
  const n8n = fakeN8n([...bootstrapped(["stap1", "stap2"]), agent("old", "Beleidskompas - Agent stap 9"), { ...agent("gone", "Beleidskompas - Agent stap 8"), isArchived: true }]);
  await createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() }).deleteRemoved();
  assert.deepEqual([...n8n.store.keys()].sort(), [ORCHESTRATOR_ID, "gone", "govchat-beleidskompas-agent-stap1", "govchat-beleidskompas-agent-stap2", "versimpelaar"].sort());
  assert.ok(!n8n.calls.some((call) => call.includes("versimpelaar") || call.includes("gone")));
});

test("when the n8n API answers with its HTML page, the deploy says so", async () => {
  const n8n = fakeN8n(bootstrapped(), () => "apioff");
  await assert.rejects(createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() }).apply({ steps: steps("stap1") }), /mislukt: de n8n-API antwoordt niet \(n8n start nog, of de API staat uit\)\. De vorige versie blijft live/);
});

for (const [name, fail, cause] of [
  ["n8n refuses the second new agent", (method, route, calls) => (method === "POST" && route === "/workflows" && calls.filter((c) => c === "POST /workflows").length === 2 ? 400 : undefined), "n8n weigert de workflow"],
  ["the key is refused when the orchestrator is updated", (method, route) => (method === "PUT" && route.endsWith(ORCHESTRATOR_ID) ? 401 : undefined), "de n8n-sleutel wordt geweigerd"],
  ["n8n goes away when the orchestrator is read", (method, route) => (method === "GET" && route.endsWith(ORCHESTRATOR_ID) ? "down" : undefined), "n8n is niet bereikbaar"],
]) {
  test(`when ${name}, the deploy fails with that cause, the agents created for it are deleted again and the others are put back`, async () => {
    const log = quiet();
    const n8n = fakeN8n(bootstrapped(), fail);
    const sync = createWorkflowSync({ fetch: n8n.fetch, env, log });
    await assert.rejects(sync.apply({ steps: steps("stap1", "stap2", "stap3", "stap4", "een", "twee") }), (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.message, `Workflows laden in n8n mislukt: ${cause}. De vorige versie blijft live.`);
      return true;
    });
    assert.ok(n8n.calls.includes("POST /workflows") && ![...n8n.store.keys()].some((id) => id.startsWith("n8n-")));
    assert.deepEqual(toolIds(n8n), bootstrapped()[0].nodes.slice(1).map((n) => n.parameters.workflowId.value), "the orchestrator still runs the previous version");
    assert.deepEqual(n8n.store.get("govchat-beleidskompas-agent-stap1").nodes, [], "the agent that existed is as it was");
    assert.match(log.lines.join("\n"), /Loading the workflows failed: (POST|PUT|GET) \/workflows/);
  });
}

test("undo puts the previous orchestrator and agents back and deletes the agents the apply created", async () => {
  const n8n = fakeN8n(bootstrapped());
  const before = toolIds(n8n);
  const undo = await createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() }).apply({ steps: five });
  assert.deepEqual(toolIds(n8n), [...before, "n8n-1"]);
  await undo();
  assert.deepEqual(toolIds(n8n), before);
  assert.deepEqual(n8n.store.get("govchat-beleidskompas-agent-stap1").nodes, [], "the agent that existed is as it was");
  assert.deepEqual(n8n.store.get(ORCHESTRATOR_ID).settings, { executionOrder: "v1" }, "with the generator's settings, not the ones n8n returned");
  assert.equal(n8n.store.has("n8n-1"), false);
});

test("at start the sync waits for n8n, then makes it follow the live version", async () => {
  const log = quiet();
  let attempt = 0;
  const n8n = fakeN8n(bootstrapped(), (method, route) => (route === "/workflows" && method === "GET" && ++attempt === 1 ? "down" : undefined));
  await createWorkflowSync({ fetch: n8n.fetch, env, log }).syncInBackground(async () => ({ steps: steps("stap1", "stap2") }), { delayMs: 0 });
  assert.match(log.lines.join("\n"), /attempt 1 of 5: Workflows laden in n8n mislukt: n8n is niet bereikbaar/);
  assert.deepEqual(toolIds(n8n), ["govchat-beleidskompas-agent-stap1", "govchat-beleidskompas-agent-stap2"]);
  assert.equal(n8n.store.has("govchat-beleidskompas-agent-stap3"), false);
});
