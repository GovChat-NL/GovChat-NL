"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkflowSync, ORCHESTRATOR_ID } = require("../lib/beleidskompas/n8n-sync");

const BASE = "http://n8n.test/api/v1";
const env = { N8N_API_KEY: "sleutel", N8N_API_URL: BASE };
const steps = (...ids) => ids.map((id, i) => ({ id, nr: i + 1, title: id, substeps: [] }));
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
    if (action === "archive") Object.assign(workflow, { isArchived: true, active: false });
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
  ...["stap1", "stap2", "stap3", "stap4"].map((id) => agent(`govchat-beleidskompas-agent-${id}`, `Beleidskompas - Agent ${id}`)),
  agent("versimpelaar", "Versimpelaar B1"),
];
const toolIds = (n8n) => n8n.store.get(ORCHESTRATOR_ID).nodes.filter((n) => n.type?.endsWith("toolWorkflow")).map((n) => n.parameters.workflowId.value);

test("without a key the sync is off: a deploy does not call n8n, and the start says so once", async () => {
  const n8n = fakeN8n(bootstrapped());
  const log = quiet();
  const sync = createWorkflowSync({ fetch: n8n.fetch, env: {}, log });
  assert.equal(sync.enabled, false);
  await (await sync.apply({ steps: steps("stap1") }))();
  await sync.archiveRemoved();
  await sync.syncInBackground(async () => ({ steps: steps("stap1") }));
  assert.deepEqual(n8n.calls, []);
  assert.equal(log.lines.length, 1);
  assert.match(log.lines[0], /Off: N8N_API_KEY is not set/);
});

test("a deploy updates the agents that exist, creates and activates a new one, then points the orchestrator at them", async () => {
  const n8n = fakeN8n(bootstrapped());
  const sync = createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() });
  await sync.apply({ steps: steps("stap1", "nieuw", "stap2") });
  assert.deepEqual(n8n.calls, [
    "GET /workflows",
    "PUT /workflows/govchat-beleidskompas-agent-stap1",
    "POST /workflows",
    "POST /workflows/n8n-1/activate",
    "PUT /workflows/govchat-beleidskompas-agent-stap2",
    `GET /workflows/${ORCHESTRATOR_ID}`,
    `PUT /workflows/${ORCHESTRATOR_ID}`,
    "GET /workflows",
  ]);
  assert.deepEqual([n8n.store.get("n8n-1").name, n8n.store.get("n8n-1").active], ["Beleidskompas - Agent nieuw", true]);
  assert.deepEqual(toolIds(n8n), ["govchat-beleidskompas-agent-stap1", "n8n-1", "govchat-beleidskompas-agent-stap2"]);
});

test("after the deploy, the agents the orchestrator no longer calls are archived; nothing else is touched", async () => {
  const n8n = fakeN8n([...bootstrapped(["stap1", "stap2"]), agent("old", "Beleidskompas - Agent stap 9"), { ...agent("gone", "Beleidskompas - Agent stap8"), isArchived: true }]);
  await createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() }).archiveRemoved();
  const archived = [...n8n.store.values()].filter((w) => w.isArchived).map((w) => w.id).sort();
  assert.deepEqual(archived, ["gone", "govchat-beleidskompas-agent-stap3", "govchat-beleidskompas-agent-stap4", "old"]);
  assert.equal(n8n.store.get("govchat-beleidskompas-agent-stap3").active, false);
  assert.ok(!n8n.calls.some((call) => call.includes("versimpelaar") || call.startsWith("POST /workflows/gone")));
});

test("an agent of bootstrap with the older name is found by its id and renamed, not replaced", async () => {
  const n8n = fakeN8n(bootstrapped().map((w) => (w.id === "govchat-beleidskompas-agent-stap1" ? { ...w, name: "Beleidskompas - Agent stap 1" } : w)));
  await createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() }).apply({ steps: steps("stap1") });
  assert.equal(n8n.store.get("govchat-beleidskompas-agent-stap1").name, "Beleidskompas - Agent stap1");
  assert.ok(!n8n.calls.includes("POST /workflows"));
});

test("syncs run one at a time: a second deploy starts after the first one is done", async () => {
  const n8n = fakeN8n(bootstrapped());
  const sync = createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() });
  await Promise.all([sync.apply({ steps: steps("stap1", "een") }), sync.archiveRemoved(), sync.apply({ steps: steps("stap1") })]);
  const lists = n8n.calls.flatMap((call, i) => (call === "GET /workflows" ? [i] : []));
  const orchestratorPuts = n8n.calls.flatMap((call, i) => (call === `PUT /workflows/${ORCHESTRATOR_ID}` ? [i] : []));
  assert.ok(orchestratorPuts[0] < lists[1] && lists[2] > lists[1], n8n.calls.join("\n"));
  assert.deepEqual(toolIds(n8n), ["govchat-beleidskompas-agent-stap1"]);
});

test("a failed archive is logged, not thrown: the deploy has already happened", async () => {
  const log = quiet();
  const n8n = fakeN8n(bootstrapped(), (method, route) => (route.endsWith("/archive") ? 500 : undefined));
  await createWorkflowSync({ fetch: n8n.fetch, env, log }).archiveRemoved();
  assert.equal(log.lines.length, 0, "nothing to archive yet");
  n8n.store.get(ORCHESTRATOR_ID).nodes = [];
  await createWorkflowSync({ fetch: n8n.fetch, env, log }).archiveRemoved();
  assert.match(log.lines.join("\n"), /Archiving the agents of removed steps failed: POST \/workflows\/govchat-beleidskompas-agent-stap1\/archive: HTTP 500/);
});

for (const [name, fail, cause] of [
  ["n8n refuses the second new agent", (method, route, calls) => (method === "POST" && route === "/workflows" && calls.filter((c) => c === "POST /workflows").length === 2 ? 400 : undefined), "n8n weigert de workflow"],
  ["the key is refused when the orchestrator is updated", (method, route) => (method === "PUT" && route.endsWith(ORCHESTRATOR_ID) ? 401 : undefined), "de n8n-sleutel wordt geweigerd"],
  ["n8n goes away when the orchestrator is read", (method, route) => (method === "GET" && route.endsWith(ORCHESTRATOR_ID) ? "down" : undefined), "n8n is niet bereikbaar"],
]) {
  test(`when ${name}, the deploy fails with that cause, the agents created for it are archived again and the others are put back`, async () => {
    const log = quiet();
    const n8n = fakeN8n(bootstrapped(), fail);
    const sync = createWorkflowSync({ fetch: n8n.fetch, env, log });
    await assert.rejects(sync.apply({ steps: steps("stap1", "een", "twee") }), (err) => {
      assert.equal(err.status, 502);
      assert.equal(err.message, `Workflows laden in n8n mislukt: ${cause}. De vorige versie blijft live.`);
      return true;
    });
    const created = [...n8n.store.values()].filter((w) => w.id.startsWith("n8n-"));
    assert.ok(created.length >= 1 && created.every((w) => w.isArchived && !w.active));
    assert.deepEqual(toolIds(n8n), bootstrapped()[0].nodes.slice(1).map((n) => n.parameters.workflowId.value), "the orchestrator still runs the previous version");
    assert.deepEqual(n8n.store.get("govchat-beleidskompas-agent-stap1").nodes, [], "the agent that existed is as it was");
    assert.match(log.lines.join("\n"), /Loading the workflows failed: (POST|PUT|GET) \/workflows/);
  });
}

test("when n8n does not run the orchestrator after loading, the deploy fails and n8n is put back", async () => {
  const before = bootstrapped().map((w) => (w.id === ORCHESTRATOR_ID ? { ...w, active: false } : w));
  const n8n = fakeN8n(before);
  await assert.rejects(createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() }).apply({ steps: steps("stap1", "nieuw") }), /n8n weigert de workflow/);
  assert.deepEqual(n8n.store.get(ORCHESTRATOR_ID).nodes, before[0].nodes);
  assert.deepEqual(n8n.store.get("govchat-beleidskompas-agent-stap1").nodes, []);
  assert.equal(n8n.store.get("n8n-1").isArchived, true);
});

test("undo puts the previous orchestrator and agents back and archives the agents the apply created", async () => {
  const n8n = fakeN8n(bootstrapped());
  const before = toolIds(n8n);
  const undo = await createWorkflowSync({ fetch: n8n.fetch, env, log: quiet() }).apply({ steps: steps("stap1", "nieuw") });
  assert.deepEqual(toolIds(n8n), ["govchat-beleidskompas-agent-stap1", "n8n-1"]);
  await undo();
  assert.deepEqual(toolIds(n8n), before);
  assert.deepEqual(n8n.store.get("govchat-beleidskompas-agent-stap1").nodes, [], "the agent that existed is as it was");
  assert.deepEqual(n8n.store.get(ORCHESTRATOR_ID).settings, { executionOrder: "v1" }, "with the generator's settings, not the ones n8n returned");
  assert.deepEqual([n8n.store.get("n8n-1").isArchived, n8n.store.get("n8n-1").active], [true, false]);
});

test("at start the sync waits for n8n, then makes it follow the live version", async () => {
  const log = quiet();
  let attempt = 0;
  const n8n = fakeN8n(bootstrapped(), (method, route) => (route === "/workflows" && method === "GET" && ++attempt === 1 ? "down" : undefined));
  await createWorkflowSync({ fetch: n8n.fetch, env, log }).syncInBackground(async () => ({ steps: steps("stap1", "stap2") }), { delayMs: 0 });
  assert.match(log.lines.join("\n"), /attempt 1 of 5: Workflows laden in n8n mislukt: n8n is niet bereikbaar/);
  assert.deepEqual(toolIds(n8n), ["govchat-beleidskompas-agent-stap1", "govchat-beleidskompas-agent-stap2"]);
  assert.equal(n8n.store.get("govchat-beleidskompas-agent-stap3").isArchived, true);
});

test("at start a refused key is not retried; the admin is told until a sync succeeds", async () => {
  const log = quiet();
  let refused = true;
  const n8n = fakeN8n(bootstrapped(), () => (refused ? 401 : undefined));
  const sync = createWorkflowSync({ fetch: n8n.fetch, env, log });
  await sync.syncInBackground(async () => ({ steps: steps("stap1") }), { delayMs: 0 });
  assert.deepEqual(n8n.calls, ["GET /workflows"]);
  assert.equal(sync.problem(), "n8n volgt de live versie niet: de n8n-sleutel wordt geweigerd. Los dit op en herstart de beheeromgeving.");
  assert.match(log.lines.at(-1), /Gave up: n8n does not follow the live version/);
  refused = false;
  await sync.apply({ steps: steps("stap1") });
  assert.equal(sync.problem(), "");
});

test("when the previous workflows cannot be put back, that is logged and the admin is told", async () => {
  const log = quiet();
  const n8n = fakeN8n(bootstrapped(), (method, route) => (method === "PUT" && route.endsWith(ORCHESTRATOR_ID) ? 500 : undefined));
  const sync = createWorkflowSync({ fetch: n8n.fetch, env, log });
  await assert.rejects(sync.apply({ steps: steps("stap1") }), /n8n weigert de workflow/);
  assert.match(sync.problem(), /^n8n draait niet de live versie: de vorige workflows terugzetten is mislukt/);
  assert.match(log.lines.join("\n"), /Could not put "Beleidskompas - Orchestrator" back: PUT/);
});
