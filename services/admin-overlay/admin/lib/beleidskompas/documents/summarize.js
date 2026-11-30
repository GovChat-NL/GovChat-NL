"use strict";

/**
 * Asks the chat model, through LiteLLM, what a document is about.
 *
 * summarize takes the blocks of extract.js and returns a few sentences. The
 * agents read that summary to know which document to search in; they do not
 * get the text of the document itself.
 */

const REQUEST_TIMEOUT_MS = 60000;

// The name LiteLLM gives the chat model.
const SUMMARY_MODEL = "govchat-default";

// The start of a document says what it is about, so the model reads only
// this many characters of it.
const TEXT_TO_READ = 12000;

const INSTRUCTION =
  "Beschrijf in hooguit drie zinnen waar dit document over gaat en welke onderwerpen erin staan. Geef alleen de beschrijving, zonder inleiding.";

/** `deps` replaces fetch and the environment in the tests. */
async function summarize(blocks, deps = {}) {
  const { fetch = global.fetch, env = process.env } = deps;
  const apiKey = String(env.LITELLM_API_KEY || "").trim();
  if (!apiKey) throw new Error("LITELLM_API_KEY is not set");

  const text = blocks.map((block) => block.text).join("\n").slice(0, TEXT_TO_READ);
  const response = await fetch(String(env.LITELLM_URL || "http://litellm:4000").replace(/\/$/, "") + "/chat/completions", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model: SUMMARY_MODEL,
      messages: [
        { role: "system", content: INSTRUCTION },
        { role: "user", content: text },
      ],
    }),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The chat model answered with status ${response.status}`);

  const data = await response.json();
  return String(data.choices?.[0]?.message?.content || "").trim();
}

module.exports = { summarize };
