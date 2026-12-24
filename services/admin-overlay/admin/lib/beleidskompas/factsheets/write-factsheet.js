"use strict";

/**
 * Asks the chat model, through LiteLLM, for the factsheet of a step: a short
 * version of the reports of its substeps. The prompt, the example and the
 * guidelines come from the live template (the Factsheet card of the Flow
 * page in the admin).
 */

// Under the 120 s nginx gives the page's requests, so the page hears the error.
const REQUEST_TIMEOUT_MS = 110000;

// The markers point to the citations of the case, so a sentence taken over
// from a report keeps its source.
const MARKER_INSTRUCTION =
  "Een uitwerking heeft bronmarkeringen zoals [^3]. Zet achter een zin die je uit een uitwerking overneemt dezelfde markering. Verzin geen markeringen.";

/** The system message: the prompt, the guidelines, the example and the marker instruction. */
function instruction(flow) {
  return [
    String(flow.factsheet_prompt || "").trim(),
    flow.factsheet_guidelines ? `## Richtlijnen\n${flow.factsheet_guidelines}` : "",
    flow.factsheet_example ? `## Voorbeeld factsheet (alleen voor toon en detailniveau)\n${flow.factsheet_example}` : "",
    MARKER_INSTRUCTION,
  ].filter(Boolean).join("\n\n");
}

/** The factsheet of `step` from `reports` (substep id to report text), with
 *  `model` (a model name LiteLLM knows). `deps` replaces fetch and the
 *  environment in the tests. */
async function writeFactsheet({ flow, step, reports, model }, deps = {}) {
  const { fetch = global.fetch, env = process.env } = deps;
  const apiKey = String(env.LITELLM_API_KEY || "").trim();
  if (!apiKey) throw new Error("LITELLM_API_KEY is not set");

  const substeps = step.substeps.map((substep, i) => `## Deelstap ${step.nr}.${i + 1} ${substep.title}\n\n${reports[substep.id]}`);
  const response = await fetch(String(env.LITELLM_URL || "http://litellm:4000").replace(/\/$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: instruction(flow) },
        { role: "user", content: `# Stap ${step.nr} ${step.title}\n\n${substeps.join("\n\n")}` },
      ],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The chat model answered with status ${response.status}`);

  const data = await response.json();
  return String(data.choices?.[0]?.message?.content || "").trim();
}

module.exports = { writeFactsheet };
