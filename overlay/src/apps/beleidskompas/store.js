// The state of the Beleidskompas screen: the case, the messages, the active
// substep, the open conversation and the report per substep. Every change goes
// through a method here, which tells the parts of the screen that show it to
// redraw (subscribe/changed), so code that changes the state does not need
// to know which parts show it.

import { citationsInText } from "./format/citations.js";

const CONVERSATION_STORAGE_KEY = "gc_bk_conversation_id";

function emptyResult() {
  return { report_text: "", retrieval_trace: null, updated_at: "", behind: false };
}

function emptyResults(substeps) {
  const results = {};
  substeps.forEach((s) => {
    results[s.id] = emptyResult();
  });
  return results;
}

// A message in the chat. A question the user typed and the answer to it
// carry the substep the user was in (substepId); other messages carry
// none. An answer also says which step gave it (agent), which can be
// another step than the substep's when the question was about that step.
// A message the page draws in a way of its own says what kind it is
// (kind), and can hold more than text (data).
// A notice is what the page itself says, like a greeting or that the
// cards are not updated. It is not an answer.
function createMessage(role, text, meta = {}) {
  const message = {
    role,
    text: String(text || "").trim(),
    ts: meta.ts || new Date().toISOString(),
    retrieval_trace: meta.retrieval_trace || null,
    agent: meta.agent ? String(meta.agent) : null,
    kind: meta.kind ? String(meta.kind) : null,
    data: meta.data || null,
    substepId: String(meta.substepId || ""),
  };
  if (meta.pending) message.pending = true;
  if (meta.notice) message.notice = true;
  return message;
}

function readStoredConversationId() {
  try {
    return String(sessionStorage.getItem(CONVERSATION_STORAGE_KEY) || "").trim() || null;
  } catch (_) {
    return null;
  }
}

export function createStore(steps) {
  // Every substep in the order of the steps, each with its step, so the
  // screen can walk through them with one index.
  const substeps = steps.flatMap((step) => step.substeps.map((substep) => ({ ...substep, step })));

  const state = {
    activeSubstep: 0,
    // The id of the substep a request to Beleidskompas is under way for, or
    // "" when none is; no second request starts until it is answered.
    // askingReport says whether that request asks for the substep's report
    // (otherwise it is a question in the chat).
    asking: "",
    askingReport: false,
    // Goes up each time the screen leaves the open case, for a new session
    // or another case. A request remembers the number it started under, so
    // an answer that arrives after the user moved on is not put on the
    // screen of another case.
    session: 0,
    conversationId: readStoredConversationId(),
    lastMessageId: null,
    messages: [createMessage("assistant", "Hallo! Ik ben je beleidsassistent. Beschrijf je casus en ik help je stap voor stap.", { notice: true })],
    results: emptyResults(substeps),
    // The citations of the open case. A marker like [^3] in a report or an
    // answer points to the citation with that number.
    citations: [],
  };

  const listeners = new Map();

  function subscribe(topic, listener) {
    if (!listeners.has(topic)) listeners.set(topic, []);
    listeners.get(topic).push(listener);
  }

  function changed(...topics) {
    topics.forEach((topic) => (listeners.get(topic) || []).forEach((listener) => listener()));
  }

  function activeSubstep() {
    return substeps[state.activeSubstep] || substeps[0];
  }

  function activeStep() {
    return activeSubstep().step;
  }

  function setActiveSubstep(index) {
    state.activeSubstep = Math.max(0, Math.min(substeps.length - 1, Number(index) || 0));
    changed("steps");
  }

  /** Opens a step at its first substep. */
  function setActiveStep(stepIndex) {
    const step = steps[Math.max(0, Math.min(steps.length - 1, Number(stepIndex) || 0))];
    setActiveSubstep(substeps.findIndex((s) => s.step === step));
  }

  function substepResult(substepId) {
    return state.results[substepId] || emptyResult();
  }

  function substepDone(substepId) {
    return Boolean(String(substepResult(substepId).report_text || "").trim());
  }

  function stepDone(stepId) {
    const step = steps.find((s) => s.id === stepId);
    return Boolean(step && step.substeps.length && step.substeps.every((s) => substepDone(s.id)));
  }

  /**
   * Replaces the reports and the citations of the open case by the ones
   * read from the server, and redraws the step cards.
   *
   * - `resultsBySubstepId` has the report of every substep that has one,
   *   under the id of the substep. A substep that is not in
   *   `resultsBySubstepId` gets an empty report.
   * - `citations` are the citations of the case. A marker like [^3] in a
   *   report points to the citation with that number.
   */
  function replaceResults(resultsBySubstepId, citations = []) {
    state.results = {};
    for (const substep of substeps) {
      // The report of the substep, or an empty report when it has none.
      state.results[substep.id] = { ...emptyResult(), ...resultsBySubstepId?.[substep.id] };
    }

    state.citations = citations;
    changed("steps");
  }

  /** The citations `text` points to with its markers, in the order of the
   *  markers. */
  function citationsOf(text) {
    return citationsInText(text, state.citations);
  }

  function setAsking(substepId, { report = false } = {}) {
    state.asking = String(substepId || "");
    state.askingReport = Boolean(state.asking) && report;
    changed("steps");
  }

  /** Whether the report of this substep is being written right now. */
  function reportUnderWay(substepId) {
    return state.askingReport && state.asking === substepId;
  }

  /** Whether the case has begun: the user has written something, or there
   *  is a report. */
  function caseStarted() {
    return state.messages.some((m) => m.role === "user") || substeps.some((s) => substepDone(s.id));
  }

  /** The substeps with a report that does not hold what the user said
   *  since: the user gave new information about them after their report.
   *  The store of the cases says which those are. */
  function behindSubsteps() {
    return substeps.filter((substep) => substepResult(substep.id).behind);
  }

  function addMessage(role, text, meta) {
    const message = createMessage(role, text, meta);
    state.messages.push(message);
    changed("chat");
    return message;
  }

  /** Adds a message in front of `before`, a message that is already in the
   *  chat. Without `before` the message comes last.
   *
   *  addMessage always adds at the end. That is the wrong place for a
   *  message that was stored earlier than a message the chat already shows:
   *  the chat would then have another order than the stored conversation,
   *  and the order would change when the user opens the case again. */
  function addMessageBefore(before, role, text, meta) {
    const message = createMessage(role, text, meta);
    const index = state.messages.indexOf(before);
    state.messages.splice(index === -1 ? state.messages.length : index, 0, message);
    changed("chat");
    return message;
  }

  function replaceMessages(messages) {
    state.messages = messages.map((m) => createMessage(m.role, m.text, m));
    changed("chat");
  }

  function removeMessages(...messages) {
    state.messages = state.messages.filter((m) => !messages.includes(m));
    changed("chat");
  }

  function updateMessage(message, changes) {
    Object.assign(message, changes);
    changed("chat");
  }

  function setLastMessageId(messageId) {
    state.lastMessageId = messageId || null;
  }

  // Also remembered in sessionStorage, so a reload reopens the same case.
  function setConversationId(conversationId) {
    const next = conversationId || null;
    if (next === state.conversationId) return;
    state.conversationId = next;
    try {
      if (conversationId) sessionStorage.setItem(CONVERSATION_STORAGE_KEY, conversationId);
      else sessionStorage.removeItem(CONVERSATION_STORAGE_KEY);
    } catch (_) {
      // Without sessionStorage the case still works, it just won't survive a reload.
    }
    changed("conversation");
  }

  /** A request still under way belongs to the case the screen leaves, so
   *  the screen no longer waits for it. */
  function forgetRequest() {
    state.session += 1;
    state.asking = "";
    state.askingReport = false;
  }

  /** The screen leaves the open case, to open another one. */
  function leaveCase() {
    forgetRequest();
    changed("steps");
  }

  function startNewSession() {
    forgetRequest();
    state.lastMessageId = null;
    state.results = emptyResults(substeps);
    state.citations = [];
    state.activeSubstep = 0;
    state.messages = [createMessage("assistant", "Nieuwe sessie gestart. Beschrijf je casus en we lopen de stappen samen door.", { notice: true })];
    setConversationId(null);
    changed("chat", "steps");
  }

  return {
    state,
    steps,
    substeps,
    subscribe,
    changed,
    activeSubstep,
    activeStep,
    setActiveSubstep,
    setActiveStep,
    substepResult,
    substepDone,
    stepDone,
    replaceResults,
    citationsOf,
    setAsking,
    reportUnderWay,
    caseStarted,
    behindSubsteps,
    addMessage,
    addMessageBefore,
    replaceMessages,
    removeMessages,
    updateMessage,
    setLastMessageId,
    setConversationId,
    leaveCase,
    startNewSession,
  };
}
