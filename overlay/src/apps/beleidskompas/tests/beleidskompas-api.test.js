// Unit tests for the parts of beleidskompas-api.js that do not talk to
// LibreChat. Run with `node --test` in this folder (or `make
// test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { composePrompt, fetchLastMessage, listenForAnswer, readCaseState, readRequest, runningRequest, runningSubsteps, sendBeleidskompasChatMessage, sendBeleidskompasFeedback } from "../beleidskompas-api.js";

const SUBSTEP = { id: "sub_k3x9q2m7", label: "2.1", title: "Rolbepaling" };

/** Takes a composed message apart the way the orchestrator does
 *  (parsePageMessage in agents/beleidskompas/shared.js). */
function readComposed(text) {
  const marker = "[beleidskompas-request]: data:application/json;base64,";
  const idx = text.lastIndexOf(marker);
  return { visible: text.slice(0, idx).trim(), request: JSON.parse(Buffer.from(text.slice(idx + marker.length).trim(), "base64").toString("utf8")) };
}

test("composePrompt puts the substep and the message in a block behind the visible text", () => {
  const { visible, request } = readComposed(composePrompt({ substep: SUBSTEP, message: " Waarom niet regisseren, met é? " }));
  assert.equal(visible, "Waarom niet regisseren, met é?");
  assert.deepEqual(request, { substep_id: "sub_k3x9q2m7", message: "Waarom niet regisseren, met é?" });

  // Without a message the visible text names the substep by its number in the list, and the
  // block carries its id. What is empty stays empty.
  const report = readComposed(composePrompt({ substep: SUBSTEP, message: "  " }));
  assert.equal(report.visible, "Deelstap 2.1: Rolbepaling");
  assert.deepEqual(report.request, { substep_id: "sub_k3x9q2m7", message: "" });
});

test("composePrompt keeps what the user typed as it is, also when it looks like a field", () => {
  const { request } = readComposed(composePrompt({ substep: SUBSTEP, message: "Wat vind je hiervan?\nCasus: eigenlijk fietspaden." }));
  assert.equal(request.message, "Wat vind je hiervan?\nCasus: eigenlijk fietspaden.");
});

test("readCaseState turns the state from the store into the cards and the chat", () => {
  const read = readCaseState({
    reports: {
      "1.1": { text: "## Samenvatting\nEen.", retrieval_trace: { algorithm: "hybrid" }, behind: true, new: true, progress: "75", created_at: "2026-11-08T10:00:00.000Z" },
      "1.2": { text: "## Samenvatting\nTwee.", retrieval_trace: null, created_at: "2026-11-08T10:05:00.000Z" },
    },
    factsheets: { stap1: { text: "Kort.", created_at: "2026-11-08T10:06:00.000Z" } },
    turns: [
      { seq: 1, role: "user", step_id: null, asked_from: "1.1", text: "Hoezo?", created_at: "2026-11-08T10:01:00.000Z" },
      { seq: 2, role: "assistant", step_id: "stap3", asked_from: "1.1", text: "Daarom.", created_at: "2026-11-08T10:02:00.000Z" },
    ],
  });

  assert.deepEqual(read.results["1.1"], { report_text: "## Samenvatting\nEen.", retrieval_trace: { algorithm: "hybrid" }, updated_at: "2026-11-08T10:00:00.000Z", behind: true, isNew: true, progress: "75" });
  // A report the store does not call behind is up to date, and one it does not call new is seen.
  assert.equal(read.results["1.2"].behind, false);
  assert.equal(read.results["1.2"].isNew, false);
  assert.equal(read.lastReportSubstepId, "1.2");
  assert.deepEqual(read.factsheets, { stap1: { text: "Kort.", created_at: "2026-11-08T10:06:00.000Z" } });
  // The chat has the conversation; the reports stay on the cards.
  assert.deepEqual(read.messages, [
    { role: "user", text: "Hoezo?", agent: null, kind: null, data: null, substepId: "1.1", ts: "2026-11-08T10:01:00.000Z" },
    { role: "assistant", text: "Daarom.", agent: "stap3", kind: null, data: null, substepId: "1.1", ts: "2026-11-08T10:02:00.000Z" },
  ]);
});

test("readCaseState copes with a case that has nothing yet", () => {
  assert.deepEqual(readCaseState({ reports: {}, turns: [] }), { results: {}, messages: [], lastReportSubstepId: "", factsheets: {} });
});

test("sendBeleidskompasFeedback posts the rating with step, substep, template version and the kind of the message", async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => (calls.push([url, JSON.parse(init.body)]), { ok: true });
  try {
    await sendBeleidskompasFeedback({ rating: "up", comment: "", stepId: "stap2", substepId: "2.1", versionId: "v3" });
    await sendBeleidskompasFeedback({ rating: "down", stepId: "stap1", kind: "instrumenten" });
  } finally {
    globalThis.fetch = realFetch;
  }
  assert.equal(calls[0][0], "/govchat-api/beleidskompas-feedback");
  assert.deepEqual(calls[0][1], { rating: "up", comment: "", step_id: "stap2", substep_id: "2.1", version_id: "v3", kind: "" });
  assert.deepEqual(calls[1][1], { rating: "down", comment: "", step_id: "stap1", substep_id: null, version_id: null, kind: "instrumenten" });
});

/** Runs sendBeleidskompasChatMessage against a LibreChat whose "start the
 *  answer" call gives `startResponses` one after the other; a function
 *  among them is called and may throw. Returns how often the answer was
 *  started, the pauses in between and the error message. */
async function sendWithStartResponses(startResponses) {
  const pauses = [];
  let starts = 0;
  const realFetch = globalThis.fetch;
  globalThis.window = {};
  globalThis.fetch = async (url) => {
    if (url === "/api/auth/refresh") return { ok: true, json: async () => ({ token: "t" }) };
    const next = startResponses[starts++];
    return typeof next === "function" ? next() : { ok: next === 200, status: next, json: async () => ({ streamId: "s" }) };
  };
  let message = "";
  try {
    await sendBeleidskompasChatMessage({ text: "Vraag" }, { pause: async (ms) => pauses.push(ms) });
  } catch (err) {
    message = err.message;
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.window;
  }
  return { starts, pauses, message };
}

test("a 503 is sent again three times, then the cause is named", async () => {
  assert.deepEqual(await sendWithStartResponses([503, 503, 503, 503]), {
    starts: 4,
    pauses: [500, 1000, 2000],
    message: "Beleidskompas is tijdelijk niet beschikbaar.",
  });
});

test("any other failure is not sent again, because the message may already be there", async () => {
  const offline = () => {
    throw new TypeError("Failed to fetch");
  };
  assert.deepEqual(await sendWithStartResponses([offline]), { starts: 1, pauses: [], message: "Geen verbinding met Beleidskompas." });
  assert.deepEqual(await sendWithStartResponses([502]), { starts: 1, pauses: [], message: "Beleidskompas is tijdelijk niet beschikbaar." });
  assert.deepEqual(await sendWithStartResponses([504]), { starts: 1, pauses: [], message: "Beleidskompas deed er te lang over (time-out)." });
  assert.deepEqual(await sendWithStartResponses([400]), { starts: 1, pauses: [], message: "Kon geen antwoord starten (HTTP 400)." });
  assert.deepEqual(await sendWithStartResponses([429]), { starts: 1, pauses: [], message: "De limiet voor het aantal berichten is bereikt." });
});

/** Runs `work` against a LibreChat that answers a GET of `path` with
 *  `answers[path]`: a value for JSON, or a function for a whole response.
 *  Returns what `work` returns. */
async function withLibreChat(answers, work) {
  const realFetch = globalThis.fetch;
  globalThis.window = {};
  globalThis.fetch = async (url) => {
    if (url === "/api/auth/refresh") return { ok: true, json: async () => ({ token: "t" }) };
    const answer = answers[url];
    if (typeof answer === "function") return answer();
    return answer === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => answer };
  };
  try {
    return await work();
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.window;
  }
}

test("readRequest reads back what composePrompt put behind a message", () => {
  assert.deepEqual(readRequest(composePrompt({ substep: SUBSTEP, message: " Wat is de rol? ë " })), { substep_id: SUBSTEP.id, message: "Wat is de rol? ë" });
  assert.deepEqual(readRequest(composePrompt({ substep: SUBSTEP, message: "" })), { substep_id: SUBSTEP.id, message: "" });
  assert.equal(readRequest("Een bericht zonder blok"), null);
  assert.equal(readRequest(undefined), null);
});

test("the request that is running in a case is found with its substep, and the cases with one are listed", async () => {
  const text = composePrompt({ substep: SUBSTEP, message: "" });
  const libreChat = {
    "/api/agents/chat/active": { activeJobIds: ["conv-1", "conv-2"] },
    "/api/agents/chat/status/conv-1": { active: true, resumeState: { userMessage: { text } } },
    // A request of LibreChat's own chat has no block of the page.
    "/api/agents/chat/status/conv-2": { active: true, resumeState: { userMessage: { text: "hallo" } } },
    "/api/agents/chat/status/conv-3": { active: false },
  };
  await withLibreChat(libreChat, async () => {
    assert.deepEqual(await runningRequest("conv-1"), { substep_id: SUBSTEP.id, message: "" });
    assert.deepEqual(await runningRequest("conv-2"), {});
    assert.equal(await runningRequest("conv-3"), null);
    assert.equal(await runningRequest("unknown"), null);
    assert.deepEqual([...(await runningSubsteps())], [["conv-1", SUBSTEP.id], ["conv-2", ""]]);
  });
  assert.deepEqual([...(await withLibreChat({}, runningSubsteps))], []);
});

test("listening again to a running request asks LibreChat to resume, and gives the final answer", async () => {
  const stream = (url) => () => ({
    ok: true,
    status: 200,
    body: new Response(
      [`data: ${JSON.stringify({ sync: true, resumeState: { runSteps: [] } })}`, `data: ${JSON.stringify({ final: true, conversation: { conversationId: "conv-1" }, responseMessage: { messageId: "m2", text: "Het antwoord." } })}`, ""].join("\n\n"),
    ).body,
    url,
  });
  const asked = [];
  const libreChat = new Proxy({}, { get: (_, url) => (String(url).startsWith("/api/agents/chat/stream/") ? (asked.push(url), stream(url)) : undefined) });
  const answer = await withLibreChat(libreChat, () => listenForAnswer("conv-1", true));
  assert.deepEqual(asked, ["/api/agents/chat/stream/conv-1?resume=true"]);
  assert.deepEqual(answer, { conversationId: "conv-1", messageId: "m2", text: "Het antwoord." });
});

test("the last message of a case comes with the request it answered", async () => {
  const asked = { messageId: "m1", parentMessageId: "m0", isCreatedByUser: true, createdAt: "2026-12-14T10:00:00Z", text: composePrompt({ substep: SUBSTEP, message: "Waarom?" }) };
  const answered = { messageId: "m2", parentMessageId: "m1", isCreatedByUser: false, createdAt: "2026-12-14T10:00:05Z", text: "Dat lukte niet." };
  await withLibreChat({ "/api/messages/conv-1": [answered, asked], "/api/messages/conv-2": [asked], "/api/messages/conv-3": [] }, async () => {
    assert.deepEqual(await fetchLastMessage("conv-1"), { id: "m2", text: "Dat lukte niet.", request: { substep_id: SUBSTEP.id, message: "Waarom?" } });
    // The answer is not there yet: the last message is the user's.
    assert.deepEqual(await fetchLastMessage("conv-2"), { id: "m1", text: "", request: null });
    assert.deepEqual(await fetchLastMessage("conv-3"), { id: null, text: "", request: null });
  });
});
