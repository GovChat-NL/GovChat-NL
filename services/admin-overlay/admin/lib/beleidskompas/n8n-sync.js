"use strict";

/**
 * The workflow-sync: brings the Beleidskompas workflows in n8n in line with a
 * template version, one agent workflow per step plus the orchestrator.
 *
 * The workflows are built by agents/beleidskompas/generate-workflow.js and
 * loaded through the n8n public API. The agent of a step is found by its
 * name ("Beleidskompas - Agent <step id>"), because n8n gives a new workflow
 * an id of its own. Without N8N_API_KEY the sync is off and does nothing.
 */

const path = require("node:path");
const { HttpError } = require("./shared/errors");

const REQUEST_TIMEOUT_MS = 15000;
const ORCHESTRATOR_ID = "govchat-beleidskompas-orchestrator";
const AGENT_PREFIX = "Beleidskompas - Agent ";
const CAUSES = {
  unreachable: "n8n is niet bereikbaar",
  key: "de n8n-sleutel wordt geweigerd",
  refused: "n8n weigert de workflow",
};

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// What the public API accepts for a new or changed workflow.
const bodyOf = (workflow) => ({ name: workflow.name, nodes: workflow.nodes, connections: workflow.connections, settings: workflow.settings || {} });

/** `deps` replaces fetch, the environment, the log and the generator in the tests. */
function createWorkflowSync(deps = {}) {
  const { fetch = global.fetch, env = process.env, log = console } = deps;
  const apiKey = String(env.N8N_API_KEY || "").trim();
  const baseUrl = String(env.N8N_API_URL || "http://n8n:5678/api/v1").replace(/\/$/, "");
  const agentsDir = env.BELEIDSKOMPAS_AGENTS_DIR || path.join(__dirname, "..", "..", "..", "..", "..", "agents", "beleidskompas");

  let generator = deps.generator;
  let disabledReason = apiKey ? "" : "N8N_API_KEY is not set";
  if (!disabledReason && !generator) {
    try {
      generator = require(path.join(agentsDir, "generate-workflow.js"));
    } catch (err) {
      disabledReason = `the generator could not be loaded from ${agentsDir} (${err.message})`;
    }
  }

  async function call(method, route, body) {
    let response;
    try {
      response = await fetch(baseUrl + route, {
        method,
        headers: { "Content-Type": "application/json", "X-N8N-API-KEY": apiKey },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      throw Object.assign(new Error(`${method} ${route}: ${err.message}`), { reason: "unreachable" });
    }
    const text = await response.text();
    if (!response.ok) {
      const reason = response.status === 401 || response.status === 403 ? "key" : "refused";
      throw Object.assign(new Error(`${method} ${route}: HTTP ${response.status} ${text.slice(0, 300)}`), { reason });
    }
    return text ? JSON.parse(text) : null;
  }

  async function listWorkflows() {
    const all = [];
    let cursor = "";
    do {
      const page = await call("GET", `/workflows?limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      all.push(...(page.data || []));
      cursor = page.nextCursor || "";
    } while (cursor);
    return all.filter((workflow) => !workflow.isArchived);
  }

  // The agent of a step: by name, the one bootstrap imported (the id of its file) first.
  // An agent of bootstrap with an older name is found by that id, and renamed by the update.
  function agentOf(workflows, step) {
    const [own] = generator.buildStepAgentWorkflow(step);
    const named = workflows.filter((workflow) => workflow.name === own.name);
    return named.find((workflow) => workflow.id === own.id) || named[0] || workflows.find((workflow) => workflow.id === own.id);
  }

  // n8n switches a workflow off when it archives it.
  const archive = (id) => call("POST", `/workflows/${id}/archive`);
  const archiveAll = async (ids) => {
    for (const id of ids) await archive(id).catch((e) => log.error(`[workflow-sync] Could not archive agent ${id}:`, e.message));
  };
  const agentsCalledBy = (orchestrator) => new Set(orchestrator.nodes.filter((node) => node.type.endsWith("toolWorkflow")).map((node) => node.parameters.workflowId.value));

  // For the admin, in Dutch: why n8n does not follow the live version. Empty when it does.
  let problem = "";

  // One sync at a time, so a later deploy never meets an earlier one halfway.
  let queue = Promise.resolve();
  const serial = (run) => {
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  };

  /** Creates or updates the agent of every step, then the orchestrator. On a
   *  failure the workflows replaced here are put back, the agents created here
   *  are archived and an HttpError is thrown; n8n then still runs the previous
   *  version. Returns undo(), which does the same after a deploy that failed later. */
  const apply = (flow) => (disabledReason ? Promise.resolve(async () => {}) : serial(() => applyNow(flow)));

  async function applyNow(flow) {
    const created = [];
    const replaced = [];
    // The orchestrator first. With the generator's settings: n8n can refuse the ones it returns itself.
    const putBack = async () => {
      for (const [old, settings] of replaced.reverse()) {
        await call("PUT", `/workflows/${old.id}`, { ...bodyOf(old), settings }).catch((e) => {
          problem = "n8n draait niet de live versie: de vorige workflows terugzetten is mislukt. Controleer n8n en herstart de beheeromgeving.";
          log.error(`[workflow-sync] Could not put "${old.name}" back:`, e.message);
        });
      }
      await archiveAll(created);
    };
    try {
      const workflows = await listWorkflows();
      const agentIds = {};
      for (const step of flow.steps) {
        const [agent] = generator.buildStepAgentWorkflow(step);
        const found = agentOf(workflows, step);
        if (found) {
          replaced.push([found, bodyOf(agent).settings]);
          await call("PUT", `/workflows/${found.id}`, bodyOf(agent));
          agentIds[step.id] = found.id;
          continue;
        }
        const { id } = await call("POST", "/workflows", bodyOf(agent));
        created.push(id);
        await call("POST", `/workflows/${id}/activate`);
        agentIds[step.id] = id;
      }
      const previous = await call("GET", `/workflows/${ORCHESTRATOR_ID}`);
      const [orchestrator] = generator.buildOrchestratorWorkflow(flow.steps, agentIds);
      replaced.push([previous, bodyOf(orchestrator).settings]);
      await call("PUT", `/workflows/${ORCHESTRATOR_ID}`, bodyOf(orchestrator));

      // Read back: the orchestrator runs and calls these agents; an agent runs unless it was off before.
      const loaded = new Map((await listWorkflows()).map((workflow) => [workflow.id, workflow]));
      const ids = Object.values(agentIds);
      const called = loaded.get(ORCHESTRATOR_ID)?.active ? agentsCalledBy(loaded.get(ORCHESTRATOR_ID)) : new Set();
      const wasOff = (id) => workflows.some((workflow) => workflow.id === id && !workflow.active);
      const wrong = called.size !== ids.length || ids.some((id) => !called.has(id) || !(loaded.get(id)?.active || (loaded.has(id) && wasOff(id))));
      if (wrong) throw new Error("after loading, n8n does not run the orchestrator with the agents of this version");
      const before = problem;
      problem = "";
      return () => serial(async () => {
        await putBack();
        problem ||= before; // n8n is as it was before this deploy.
      });
    } catch (err) {
      await putBack();
      log.error("[workflow-sync] Loading the workflows failed:", err.message);
      const message = `Workflows laden in n8n mislukt: ${CAUSES[err.reason] || CAUSES.refused}. De vorige versie blijft live.`;
      throw Object.assign(new HttpError(502, message), { reason: err.reason || "refused" });
    }
  }

  /** Archives every Beleidskompas agent that the orchestrator in n8n does not
   *  call, so it always matches the version n8n runs. Logs its errors instead
   *  of throwing: the deploy has already happened. */
  const archiveRemoved = () => (disabledReason ? Promise.resolve() : serial(archiveRemovedNow));

  async function archiveRemovedNow() {
    try {
      const workflows = await listWorkflows();
      const orchestrator = await call("GET", `/workflows/${ORCHESTRATOR_ID}`);
      const used = agentsCalledBy(orchestrator);
      for (const workflow of workflows) {
        if (workflow.name.startsWith(AGENT_PREFIX) && !used.has(workflow.id)) {
          await archive(workflow.id);
          log.log(`[workflow-sync] Archived "${workflow.name}" (${workflow.id})`);
        }
      }
    } catch (err) {
      log.error("[workflow-sync] Archiving the agents of removed steps failed:", err.message);
    }
  }

  /** At start: makes n8n follow the live version, retrying while n8n starts.
   *  Never throws and never changes what is live. Giving up sets the problem. */
  async function syncInBackground(getLiveFlow, { attempts = 5, delayMs = 30000 } = {}) {
    if (disabledReason) {
      log.warn(`[workflow-sync] Off: ${disabledReason}. A deploy does not change the workflows in n8n.`);
      return;
    }
    let last;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        const flow = await serial(async () => {
          const live = await getLiveFlow(); // Read in the queue, so a deploy that went first wins.
          if (live) await applyNow(live);
          return live;
        });
        if (!flow) return;
        await archiveRemoved();
        log.log("[workflow-sync] n8n follows the live version");
        return;
      } catch (err) {
        last = err;
        log.warn(`[workflow-sync] Start sync, attempt ${attempt} of ${attempts}: ${err.message}`);
        if (err.reason === "key") break; // Waiting does not help.
        if (attempt < attempts) await sleep(delayMs);
      }
    }
    problem = `n8n volgt de live versie niet: ${CAUSES[last.reason] || "de live versie kon niet worden gelezen"}. Los dit op en herstart de beheeromgeving.`;
    log.error("[workflow-sync] Gave up: n8n does not follow the live version");
  }

  return { enabled: !disabledReason, apply, archiveRemoved, syncInBackground, problem: () => problem };
}

module.exports = { createWorkflowSync, AGENT_PREFIX, ORCHESTRATOR_ID };
