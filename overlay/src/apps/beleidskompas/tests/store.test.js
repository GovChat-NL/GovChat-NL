// Unit tests for store.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { createStore } from "../store.js";

const STEPS = [
  { id: "stap1", nr: 1, title: "Een", substeps: [{ id: "1.1", title: "A" }, { id: "1.2", title: "B" }] },
  { id: "stap2", nr: 2, title: "Twee", substeps: [{ id: "2.1", title: "C" }] },
];

// A stand-in for the browser's sessionStorage, so the tests can check what the
// store remembers between page loads.
function withSessionStorage(run) {
  const items = new Map();
  globalThis.sessionStorage = {
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
    removeItem: (key) => items.delete(key),
  };
  try {
    return run(items);
  } finally {
    delete globalThis.sessionStorage;
  }
}

test("every change tells exactly the panels that show it", () => {
  const store = createStore(STEPS);
  const seen = [];
  for (const topic of ["chat", "steps", "conversation"]) store.subscribe(topic, () => seen.push(topic));

  const message = store.addMessage("assistant", "", { pending: true });
  store.updateMessage(message, { text: "klaar", pending: false });
  store.replaceMessages([{ role: "user", text: "x" }]);
  assert.deepEqual(seen.splice(0), ["chat", "chat", "chat"]);

  store.setActiveSubstep(1);
  store.replaceResults({ "1.2": { report_text: "uitwerking" } });
  assert.deepEqual(seen.splice(0), ["steps", "steps"]);

  store.setConversationId("abc");
  store.setConversationId("abc");
  assert.deepEqual(seen.splice(0), ["conversation"]);

  store.startNewSession();
  assert.deepEqual(seen.sort(), ["chat", "conversation", "steps"]);
});

test("a report is seen once its substep is open with the workspace on the screen", () => {
  const store = createStore(STEPS);
  const seen = [];
  for (const topic of ["view", "steps"]) store.subscribe(topic, () => seen.push(topic));
  const isNew = () => ["1.1", "1.2"].map((id) => store.substepResult(id).isNew);

  // A new session starts on the overview: nothing on it counts as seen.
  assert.equal(store.state.view, "overview");
  store.replaceResults({ "1.1": { report_text: "een", isNew: true }, "1.2": { report_text: "twee", isNew: true } });
  assert.deepEqual(isNew(), [true, true]);

  seen.length = 0;
  store.setView("workspace");
  assert.deepEqual(seen, ["view", "steps"]);
  assert.deepEqual(isNew(), [false, true]);
  store.setActiveSubstep(1);
  assert.deepEqual(isNew(), [false, false]);
});

test("the substeps are walked in the order of the steps, and a step opens at its first substep", () => {
  const store = createStore(STEPS);
  assert.deepEqual(store.substeps.map((s) => s.id), ["1.1", "1.2", "2.1"]);
  assert.equal(store.substeps[2].step.id, "stap2");

  store.setActiveSubstep(2);
  assert.equal(store.activeSubstep().id, "2.1");
  assert.equal(store.activeStep().id, "stap2");

  store.setActiveStep(0);
  assert.equal(store.activeSubstep().id, "1.1");

  store.setActiveSubstep(99);
  assert.equal(store.activeSubstep().id, "2.1");
});

test("a substep counts as done once it has a non-empty report", () => {
  const store = createStore(STEPS);
  assert.equal(store.substepDone("1.1"), false);

  store.replaceResults({ "1.1": { report_text: "uitwerking" } });
  assert.equal(store.substepDone("1.1"), true);
  assert.equal(store.substepResult("1.1").retrieval_trace, null);

  store.replaceResults({ "1.1": { report_text: "uitwerking" }, "1.2": { report_text: "ook" } });

  // What is left out of replaceResults is empty again; an unknown substep is ignored.
  store.replaceResults({ "1.1": { report_text: "   " }, "9.9": { report_text: "x" } });
  assert.equal(store.substepDone("1.1"), false);
  assert.equal(store.substepDone("1.2"), false);
  assert.equal("9.9" in store.state.results, false);
});

test("a case has begun once there is a message from the user or a report", () => {
  assert.equal(createStore(STEPS).caseStarted(), false);

  const fromChat = createStore(STEPS);
  fromChat.replaceMessages([{ role: "user", text: "Hoezo?" }, { role: "assistant", text: "Daarom." }]);
  assert.equal(fromChat.caseStarted(), true);

  const withReport = createStore(STEPS);
  withReport.replaceResults({ "1.1": { report_text: "uitwerking" } });
  assert.equal(withReport.caseStarted(), true);

  withReport.startNewSession();
  assert.equal(withReport.caseStarted(), false);
});

test("the substeps that are behind on new information are the ones the store says", () => {
  const store = createStore(STEPS);
  const behind = () => store.behindSubsteps().map((substep) => substep.id);
  store.replaceResults({ "1.1": { report_text: "Een.", behind: true }, "1.2": { report_text: "Twee." } });
  assert.deepEqual(behind(), ["1.1"]);
  // Working the substep out again brings its report up to date.
  store.replaceResults({ "1.1": { report_text: "Een, opnieuw.", behind: false }, "1.2": { report_text: "Twee." } });
  assert.deepEqual(behind(), []);
});

test("a report counts as under way only while its own substep asks for it", () => {
  const store = createStore(STEPS);
  store.setAsking("1.1", { report: true });
  assert.equal(store.reportUnderWay("1.1"), true);
  assert.equal(store.reportUnderWay("1.2"), false);

  // A question in the chat is not a report being written.
  store.setAsking("1.1");
  assert.equal(store.reportUnderWay("1.1"), false);

  store.setAsking("1.1", { report: true });
  store.setAsking("");
  assert.equal(store.reportUnderWay("1.1"), false);
});

test("the open case is remembered in sessionStorage, so a new store after a reload picks it up", () => {
  withSessionStorage((items) => {
    createStore(STEPS).setConversationId("abc-123");
    assert.equal(items.get("gc_bk_conversation_id"), "abc-123");
    assert.equal(createStore(STEPS).state.conversationId, "abc-123");

    createStore(STEPS).setConversationId(null);
    assert.equal(items.has("gc_bk_conversation_id"), false);
    assert.equal(createStore(STEPS).state.conversationId, null);
  });
  // Without sessionStorage the case still works, it just won't survive a reload.
  assert.doesNotThrow(() => createStore(STEPS).setConversationId("abc-123"));
});

test("startNewSession forgets the case and starts again at the first substep", () => {
  withSessionStorage((items) => {
    const store = createStore(STEPS);
    store.setConversationId("abc-123");
    store.setLastMessageId("msg-9");
    store.setActiveSubstep(2);
    store.replaceResults({ "1.1": { report_text: "klaar" } });
    store.addMessage("user", "mijn casus");

    store.startNewSession();

    assert.equal(store.state.conversationId, null);
    assert.equal(items.has("gc_bk_conversation_id"), false);
    assert.equal(store.state.lastMessageId, null);
    assert.equal(store.activeSubstep().id, "1.1");
    assert.equal(store.substepDone("1.1"), false);
    assert.equal(store.state.messages.length, 1);
    assert.equal(store.state.messages[0].role, "assistant");
  });
});

test("the card shows the report or the factsheet of the step; the choice stays within a case and resets for another", () => {
  withSessionStorage(() => {
    const store = createStore(STEPS);
    const seen = [];
    store.subscribe("steps", () => seen.push("steps"));
    store.replaceResults({ "1.1": { report_text: "klaar" } }, [], { stap1: { text: "Kort.", created_at: "t1" } });
    assert.deepEqual(store.factsheetOf("stap1"), { text: "Kort.", created_at: "t1" });
    assert.equal(store.factsheetOf("stap2"), null);

    store.setCardView("factsheet");
    store.setActiveSubstep(2);
    assert.equal(store.state.cardView, "factsheet");
    store.setFactsheetUnderWay("stap2");
    assert.equal(store.state.factsheetUnderWay, "stap2");
    assert.ok(seen.length >= 4);

    // Another case: the request under way is no longer this screen's, and the card shows reports again.
    store.leaveCase();
    assert.equal(store.state.cardView, "report");
    assert.equal(store.state.factsheetUnderWay, "");

    store.setCardView("factsheet");
    store.startNewSession();
    assert.equal(store.state.cardView, "report");
    assert.equal(store.factsheetOf("stap1"), null);
  });
});
