// Unit tests for how the chat panel picks up a request that is still
// running when a case opens (panels/chat.js). Run with `node --test` in this
// folder (or `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { composePrompt } from "../beleidskompas-api.js";
import { setupChat } from "../panels/chat.js";
import { createStore } from "../store.js";

const STEPS = [{ id: "stap1", nr: 1, title: "Een", substeps: [{ id: "1.1", label: "1.1", title: "A" }, { id: "1.2", label: "1.2", title: "B" }] }];
const FAILURE_MARKER = "[mislukt]";

/** An element of the page that takes what the chat panel does with it and
 *  keeps what the panel writes in it. */
function fakeElement() {
  const el = { innerHTML: "", value: "", hidden: false, style: {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {} }, addEventListener() {}, focus() {}, setAttribute() {}, querySelector: () => null, closest: () => el };
  return el;
}

/** Opens the chat panel on the case "conv-1" of a page with a LibreChat that
 *  answers a GET of `path` with `libreChat[path]`. `run(chat, store, page)`
 *  does the test; `page.notices()` gives the text of the notices above the
 *  text field. */
async function withChat(libreChat, run) {
  const elements = {};
  const realFetch = globalThis.fetch;
  globalThis.window = {};
  globalThis.document = { getElementById: (id) => (elements[id] ||= fakeElement()) };
  globalThis.ResizeObserver = class {
    observe() {}
  };
  globalThis.fetch = async (url) => {
    if (url === "/api/auth/refresh") return { ok: true, json: async () => ({ token: "t" }) };
    const answer = await libreChat[url];
    return answer === undefined ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, status: 200, json: async () => answer, body: answer.body };
  };
  try {
    const store = createStore(STEPS);
    store.setConversationId("conv-1");
    const chat = setupChat(store, { refreshState: async () => [], failureMarker: FAILURE_MARKER, warningMarker: "", failureNoRetry: [] });
    await run(chat, store, { notices: () => elements["gc-bk-send-failed"].innerHTML.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() });
  } finally {
    globalThis.fetch = realFetch;
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.ResizeObserver;
  }
}

/** What LibreChat says about a request that is running, and the stream that
 *  ends with `text` once `finish()` is called. */
function runningRequest(request) {
  let finish;
  const stream = new Promise((resolve) => {
    finish = (text) => resolve({ body: new Response(`data: ${JSON.stringify({ final: true, responseMessage: { messageId: "m2", text } })}\n\n`).body });
  });
  return {
    libreChat: {
      "/api/agents/chat/status/conv-1": { active: true, resumeState: { userMessage: { text: composePrompt({ substep: STEPS[0].substeps[1], message: request.message }) } } },
      "/api/agents/chat/stream/conv-1?resume=true": stream,
    },
    finish,
  };
}

const NO_LAST_MESSAGE = { id: null, text: "", request: null };
const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

test("a message that is still being answered when the case opens shows as under way, and its answer shows when it comes", async () => {
  const { libreChat, finish } = runningRequest({ message: "Wat is de rol?" });
  await withChat(libreChat, async (chat, store) => {
    store.replaceMessages([{ role: "user", text: "Wat is de rol?" }]);
    chat.followRunning(NO_LAST_MESSAGE);
    await settled();
    assert.equal(store.state.asking, "1.2");
    assert.equal(store.state.askingReport, false);
    assert.deepEqual(store.state.messages.map((m) => [m.role, m.text, Boolean(m.pending)]), [["user", "Wat is de rol?", false], ["assistant", "", true]]);

    finish("De rol is stimuleren.");
    await settled();
    assert.equal(store.state.asking, "");
    assert.deepEqual(store.state.messages.map((m) => [m.role, m.text, Boolean(m.pending)]), [["user", "Wat is de rol?", false], ["assistant", "De rol is stimuleren.", false]]);
    assert.equal(store.state.lastMessageId, "m2");
  });
});

test("a substep that is still being worked out when the case opens shows as busy until its message comes", async () => {
  const { libreChat, finish } = runningRequest({ message: "" });
  await withChat(libreChat, async (chat, store) => {
    chat.followRunning(NO_LAST_MESSAGE);
    await settled();
    assert.deepEqual([store.state.asking, store.state.askingReport], ["1.2", true]);
    finish("Deelstap 1.2 is uitgewerkt.");
    await settled();
    assert.equal(store.state.asking, "");
    assert.equal(store.state.messages.at(-1).text, "Deelstap 1.2 is uitgewerkt.");
  });
});

test("a case without a running request shows the failure of its last request, with what to send again", async () => {
  await withChat({ "/api/agents/chat/status/conv-1": { active: false } }, async (chat, store, page) => {
    await chat.followRunning({ id: "m2", text: `Het model gaf geen antwoord.\n${FAILURE_MARKER} model_failed`, request: { substep_id: "1.2", message: "" } });
    assert.equal(store.state.asking, "");
    assert.equal(page.notices(), "Deelstap 1.2 is niet uitgewerkt: Het model gaf geen antwoord. Opnieuw proberen");
  });
  // An answer that is no failure, or no last message at all, shows nothing.
  await withChat({ "/api/agents/chat/status/conv-1": { active: false } }, async (chat, store, page) => {
    await chat.followRunning({ id: "m2", text: "De rol is stimuleren.", request: { substep_id: "1.2", message: "Wat is de rol?" } });
    await chat.followRunning(NO_LAST_MESSAGE);
    assert.equal(page.notices(), "");
  });
});
