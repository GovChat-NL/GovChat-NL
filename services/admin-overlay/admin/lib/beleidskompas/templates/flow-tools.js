"use strict";

/**
 * The tools of the steps of a flow. A step has `tools`: the names of the
 * tools its agent may use. A substep may have `tools` too, a subset of those
 * of its step; without it the substep has all the tools of its step.
 *
 * tools.json lists the tools an administrator can give a step. It is
 * generated from TOOLS in agents/beleidskompas/generate-workflow.js.
 */

const { HttpError } = require("../shared/errors");
const TOOLS = require("../tools.json");
const defaultTemplate = require("../default-template.json");

/** The flow with `tools` on every step. A step stored before steps had
 *  tools gets the tools the default template gives the step with the same
 *  id, or document_search and document_section when the default template has no such step. This
 *  is the one place that rule lives; read every flow through it. */
function withTools(flow) {
  if (!flow || !Array.isArray(flow.steps)) return flow;
  return {
    ...flow,
    steps: flow.steps.map((step) => {
      if (Array.isArray(step.tools)) return step;
      const fallback = defaultTemplate.steps.find((s) => s.id === step.id);
      return { ...step, tools: fallback ? fallback.tools : ["document_search", "document_section"] };
    }),
  };
}

/** Refuses a flow that names a tool that does not exist. */
function checkTools(flow) {
  const known = TOOLS.map((tool) => tool.key);
  for (const step of flow.steps) {
    const unknown = [step, ...(step?.substeps || [])].flatMap((part) => part?.tools || []).find((tool) => !known.includes(tool));
    if (unknown) throw new HttpError(400, `Onbekende tool "${unknown}". Kies uit: ${known.join(", ")}`);
  }
}

module.exports = { TOOLS, withTools, checkTools };
