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
    return all; // Archived ones included: an agent of a step that comes back is brought back.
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

  // One sync at a time, so a later deploy never meets an earlier one halfway.
  let queue = Promise.resolve();
  const serial = (run) => {
    const result = queue.then(run, run);
    queue = result.catch(() => {});
    return result;
  };

  /** Creates, unarchives or updates the agent of every step, then the orchestrator.
   *  On a failure the agents created or unarchived here are archived again and an
   *  HttpError is thrown; n8n then still runs the previous version. Returns undo(),
   *  which puts the previous orchestrator back and archives those agents again. */
  const apply = (flow) => (disabledReason ? Promise.resolve(async () => {}) : serial(() => applyNow(flow)));

  async function applyNow(flow) {
    const created = [];
    try {
      const workflows = await listWorkflows();
      const agentIds = {};
      for (const step of flow.steps) {
        const [agent] = generator.buildStepAgentWorkflow(step);
        const found = agentOf(workflows.filter((workflow) => !workflow.isArchived), step);
        if (found) {
          await call("PUT", `/workflows/${found.id}`, bodyOf(agent));
          agentIds[step.id] = found.id;
          continue;
        }
        // An archived agent of this step keeps its history; otherwise a new one.
        const archived = workflows.find((workflow) => workflow.isArchived && workflow.name === agent.name);
        const id = archived ? archived.id : (await call("POST", "/workflows", bodyOf(agent))).id;
        created.push(id);
        if (archived) {
          await call("POST", `/workflows/${id}/unarchive`);
          await call("PUT", `/workflows/${id}`, bodyOf(agent));
        }
        await call("POST", `/workflows/${id}/activate`);
        agentIds[step.id] = id;
      }
      const previous = await call("GET", `/workflows/${ORCHESTRATOR_ID}`);
      const [orchestrator] = generator.buildOrchestratorWorkflow(flow.steps, agentIds);
      await call("PUT", `/workflows/${ORCHESTRATOR_ID}`, bodyOf(orchestrator));
      return () => serial(async () => {
        await call("PUT", `/workflows/${ORCHESTRATOR_ID}`, bodyOf(previous));
        await archiveAll(created);
      });
    } catch (err) {
      await archiveAll(created);
      log.error("[workflow-sync] Loading the workflows failed:", err.message);
      throw new HttpError(502, `Workflows laden in n8n mislukt: ${CAUSES[err.reason] || CAUSES.refused}. De vorige versie blijft live.`);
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
      const used = new Set(orchestrator.nodes.filter((node) => node.type.endsWith("toolWorkflow")).map((node) => node.parameters.workflowId.value));
      for (const workflow of workflows) {
        if (!workflow.isArchived && workflow.name.startsWith(AGENT_PREFIX) && !used.has(workflow.id)) {
          await archive(workflow.id);
          log.log(`[workflow-sync] Archived "${workflow.name}" (${workflow.id})`);
        }
      }
    } catch (err) {
      log.error("[workflow-sync] Archiving the agents of removed steps failed:", err.message);
    }
  }

  /** At start: makes n8n follow the live version, retrying while n8n starts.
   *  Never throws and never changes what is live. */
  async function syncInBackground(getLiveFlow, { attempts = 5, delayMs = 30000 } = {}) {
    if (disabledReason) {
      log.warn(`[workflow-sync] Off: ${disabledReason}. A deploy does not change the workflows in n8n.`);
      return;
    }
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
        log.warn(`[workflow-sync] Start sync, attempt ${attempt} of ${attempts}: ${err.message}`);
        if (attempt < attempts) await sleep(delayMs);
      }
    }
  }

  return { enabled: !disabledReason, apply, archiveRemoved, syncInBackground };
}

module.exports = { createWorkflowSync, AGENT_PREFIX, ORCHESTRATOR_ID };
