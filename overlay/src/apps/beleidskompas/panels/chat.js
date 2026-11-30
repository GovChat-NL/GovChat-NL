// The chat panel: the conversation with Beleidskompas, the feedback under an
// answer and the composer. Every request to Beleidskompas goes through here.
// That is the case and the messages the user types, and the reports the step
// card asks for (requestReport). The chat only shows what the user typed and
// the answers to it; a report goes to the step card. Redraws itself when the
// messages change.

import { escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { composePrompt, sendBeleidskompasChatMessage, sendBeleidskompasFeedback, uploadBeleidskompasDocument } from "../beleidskompas-api.js";
import { formatRichText, formatTime } from "../format.js";
import { citationButtonHTML, openCitationFromClick } from "../popups.js";

/** A rating per answer, sent anonymously (no user or case id) to the
 *  admin overlay, where administrators can see it. A comment is optional
 *  and appears after a thumb is chosen. */
function feedbackHTML(message, index) {
  if (message.feedbackSent) {
    return '<div class="gc-bk-feedback is-sent">Bedankt, je anonieme feedback is opgeslagen.</div>';
  }
  return `
    <div class="gc-bk-feedback" data-feedback-for="${index}">
      ${message.feedbackError ? `<span class="gc-bk-feedback-label">Versturen mislukt (${escapeHTML(message.feedbackError)}), probeer opnieuw.</span>` : ""}
      <span class="gc-bk-feedback-label">Was dit bruikbaar?</span>
      <button type="button" class="gc-bk-feedback-btn ${message.feedbackRating === "up" ? "is-chosen" : ""}" data-feedback-rating="up" aria-label="Wel bruikbaar">👍</button>
      <button type="button" class="gc-bk-feedback-btn ${message.feedbackRating === "down" ? "is-chosen" : ""}" data-feedback-rating="down" aria-label="Niet bruikbaar">👎</button>
      ${message.feedbackRating
        ? `<input type="text" class="gc-bk-feedback-comment" placeholder="Toelichting (optioneel, anoniem)" aria-label="Toelichting bij je feedback" maxlength="2000" />
           <button type="button" class="gc-bk-feedback-send" data-feedback-send="1">Versturen</button>`
        : ""}
    </div>`;
}

/** What an error says, without the full stop it may end with, so it fits
 *  inside a sentence. */
function reasonOf(err) {
  return String(err?.message || err).replace(/\.+$/, "");
}

const CHART_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>';

/** `stepLabel(agent)` names the step that answered a message in the
 *  conversation ("Stap 3 · Instrumentkeuze"), shown next to the author so
 *  the user sees which step answered, also when it is another step than
 *  the one they are in. */
function messageHTML(m, idx, stepLabel) {
  const isUser = m.role === "user";
  const label = !isUser && m.agent ? stepLabel(m.agent) : "";
  return `
    <div class="gc-bk-msg-row ${isUser ? "is-user" : "is-assistant"}">
      <div class="gc-bk-msg-col">
        <div class="gc-bk-msg">
          ${isUser
            ? ""
            : `<div class="gc-bk-msg-author"><span class="gc-bk-msg-avatar">${CHART_ICON}</span><span class="gc-bk-msg-name">Beleidskompas</span>${
                label ? `<span class="gc-bk-msg-step">${escapeHTML(label)}</span>` : ""
              }</div>`}
          <div class="gc-bk-msg-text">${
            m.pending && !m.text
              ? '<span class="gc-bk-typing-dots"><span></span><span></span><span></span></span>'
              : formatRichText(m.text)
          }</div>
          ${Array.isArray(m.citations) && m.citations.length
            ? `<div class="gc-bk-citations" data-citations-of="${idx}">${m.citations.map(citationButtonHTML).join("")}</div>`
            : ""}
          ${!isUser && !m.pending && !m.notice && m.text ? feedbackHTML(m, idx) : ""}
        </div>
        <div class="gc-bk-msg-time">${escapeHTML(formatTime(m.ts))}</div>
      </div>
    </div>`;
}

/** `refreshState(conversationId)` (from cases.js) puts the reports as the
 *  store has them on the screen and returns the conversation as the store
 *  has it; the chat calls it after every answer.
 *  `versionId` is the template version the page runs on; it goes along
 *  with feedback. */
export function setupChat(store, { refreshState, versionId }) {
  const { state } = store;
  const chatLogEl = requireElement("gc-bk-chat-log");
  const chatInputEl = requireElement("gc-bk-chat-input");
  const sendBtn = requireElement("gc-bk-send");
  const newChatBtn = requireElement("gc-bk-new-chat");
  const attachBtn = requireElement("gc-bk-attach");
  const fileInputEl = requireElement("gc-bk-file");
  const documentsEl = requireElement("gc-bk-documents");
  const noteEl = requireElement("gc-bk-note");
  // The documents the user added in this session. `sent` says whether a
  // document has gone along with a message; LibreChat keeps it with the
  // conversation from then on.
  let documents = [];
  let documentsSession = state.session;
  const failedEl = requireElement("gc-bk-send-failed");
  const failedTextEl = requireElement("gc-bk-send-failed-text");
  // The request that got no answer, for the retry button; null when the
  // last request was answered.
  let failed = null;

  /** Shows above the text field why a request got no answer; null hides it. */
  function showFailure(next) {
    failed = next;
    failedEl.hidden = !failed;
    if (!failed) return;
    const what = failed.message ? "Je bericht is niet beantwoord" : `Deelstap ${failed.substep.label} is niet uitgewerkt`;
    failedTextEl.textContent = `${what}: ${failed.reason}.`;
  }

  function stepLabel(stepId) {
    const step = store.steps.find((s) => s.id === stepId);
    return step ? `Stap ${step.nr} · ${step.title}` : "";
  }

  function renderDocuments() {
    // Another case or a new session starts without documents.
    if (documentsSession !== state.session) {
      documents = [];
      documentsSession = state.session;
    }
    documentsEl.innerHTML = documents.map((d) => `<span class="gc-bk-citation-btn" title="${escapeHTML(d.filename)}">${escapeHTML(d.filename)}</span>`).join("");
  }

  /** Adds files to the chat. Nothing is sent to Beleidskompas: a document
   *  goes along with the next message or request for a report. A file
   *  LibreChat refuses (wrong type, too large, no text to read) gives a
   *  notice in the chat. */
  async function addDocuments(files) {
    for (const file of files) {
      try {
        documents.push({ ...(await uploadBeleidskompasDocument(file)), sent: false });
      } catch (err) {
        store.addMessage("assistant", `Het document "${file.name}" is niet toegevoegd: ${reasonOf(err)}.`, { notice: true });
      }
      renderDocuments();
    }
  }

  function renderChat() {
    renderDocuments();
    chatLogEl.innerHTML = state.messages.map((m, idx) => messageHTML(m, idx, stepLabel)).join("");
    chatLogEl.scrollTop = chatLogEl.scrollHeight;
  }

  async function submitFeedback(message, comment) {
    const stepId = message.agent || store.activeStep().id;
    // A message sent on to another step is about that whole step: keep the substep only when it is that step's.
    const substep = store.substeps.find((s) => s.id === message.substepId);
    try {
      await sendBeleidskompasFeedback({
        rating: message.feedbackRating,
        comment,
        stepId,
        substepId: substep && substep.step.id === stepId ? substep.id : null,
        versionId,
      });
      store.updateMessage(message, { feedbackSent: true });
    } catch (err) {
      store.updateMessage(message, { feedbackError: String(err?.message || err) });
    }
  }

  /** Sends one composed message to the orchestrator and waits for the
   *  answer. */
  async function requestOrchestrator(text) {
    const unsent = documents.filter((d) => !d.sent);
    const result = await sendBeleidskompasChatMessage({
      text,
      conversationId: state.conversationId,
      parentMessageId: state.lastMessageId,
      files: unsent.map(({ file_id, filepath, type }) => ({ file_id, filepath, type })),
    });

    if (!result.text) throw new Error("Beleidskompas gaf geen antwoord terug");
    for (const d of unsent) d.sent = true;
    return result;
  }

  /** The text field invites the user to describe the case at the start,
   *  and to talk about the substep shown after that. It waits while a
   *  request is under way. */
  function renderComposer() {
    chatInputEl.placeholder = store.caseStarted()
      ? `Stel een vraag of reageer op deelstap ${store.activeSubstep().label}`
      : "Beschrijf je casus";
    if (failed && failed.session !== state.session) showFailure(null);
    sendBtn.disabled = Boolean(state.asking);
    chatInputEl.disabled = Boolean(state.asking);
  }

  /** Sends a request about `substep` to Beleidskompas.
   *
   *  If the user typed a `message`, Beleidskompas answers it in the chat.
   *  If there is no message, Beleidskompas writes the report of the
   *  substep, and the report goes to the step card, not to the chat. After
   *  the answer the cards are filled from the store, so a report lands on
   *  the card of its substep, even if the user has gone to another substep
   *  in the meantime.
   *
   *  While a request is under way, a new one is not sent.
   *
   *  The user may start a new session or open another case while the
   *  request is under way. Its answer then belongs to a case that is no
   *  longer on the screen, so it is dropped here; the store keeps it with
   *  its own case. */
  async function ask(substep, message) {
    if (state.asking) return;
    // The disclaimer under the message box is for the start of a chat.
    noteEl.hidden = true;
    showFailure(null);
    const text = composePrompt({ substep, message });
    const userMessage = message ? store.addMessage("user", message, { substepId: substep.id }) : null;
    // Without text, the answer bubble shows typing dots until the answer
    // arrives.
    const pendingMessage = message ? store.addMessage("assistant", "", { pending: true, substepId: substep.id }) : null;
    store.setAsking(substep.id, { report: !message });

    const session = state.session;
    const stillOpen = () => state.session === session;
    try {
      const result = await requestOrchestrator(text);
      if (!stillOpen()) {
        // The answer stays off the screen, but its case may be new or has
        // just changed, so the list of cases is refreshed.
        store.changed("conversation");
        return;
      }
      const conversationIdBefore = state.conversationId;
      if (result.conversationId) store.setConversationId(result.conversationId);
      if (result.messageId) store.setLastMessageId(result.messageId);
      // A new conversation id already refreshes the list of cases; for the
      // same id the list is refreshed here, for its new date.
      if (state.conversationId === conversationIdBefore) store.changed("conversation");
      const answer = String(result.text || "").trim();
      if (pendingMessage) store.updateMessage(pendingMessage, { pending: false, text: answer });
      // When the store cannot be read, only the cards are behind, so that
      // is a message of its own and not an error in place of the answer.
      let stored = [];
      try {
        stored = await refreshState(state.conversationId);
      } catch (err) {
        store.addMessage("assistant", `De kaarten zijn niet bijgewerkt: ${reasonOf(err)}. Open de casus opnieuw om ze bij te werken.`, { notice: true });
      }
      // Only text comes back with the answer. Which step gave it, the store
      // knows.
      const turn = stored.findLast((m) => m.role === "assistant" && m.text === answer);
      const agent = turn ? turn.agent : null;
      if (pendingMessage) store.updateMessage(pendingMessage, { agent });
      else if (stillOpen() && answer) store.addMessage("assistant", answer, { agent });
    } catch (err) {
      if (!stillOpen()) return;
      // No answer came, so a typed message leaves the chat and returns to
      // the text field; the notice above the field says why.
      store.removeMessages(userMessage, pendingMessage);
      if (message) chatInputEl.value = message;
      autoGrowInput();
      showFailure({ substep, message, reason: reasonOf(err), session });
    } finally {
      if (stillOpen()) {
        store.setAsking("");
        chatInputEl.focus();
      }
    }
  }

  /** What the user types is a message, sent from the active substep. */
  function sendUserMessage() {
    const text = chatInputEl.value.trim();
    if (!text || state.asking) return;
    chatInputEl.value = "";
    autoGrowInput();
    ask(store.activeSubstep(), text);
  }

  /** The field grows with its text, up to the CSS max-height. */
  function autoGrowInput() {
    chatInputEl.style.height = "auto";
    chatInputEl.style.height = `${chatInputEl.scrollHeight + 2}px`;
  }

  newChatBtn.addEventListener("click", () => {
    store.startNewSession();
    noteEl.hidden = false;
  });
  requireElement("gc-bk-send-retry").addEventListener("click", () => {
    if (!failed.message) return ask(failed.substep, "");
    if (!chatInputEl.value.trim()) chatInputEl.value = failed.message;
    sendUserMessage();
  });
  sendBtn.addEventListener("click", sendUserMessage);
  attachBtn.addEventListener("click", () => fileInputEl.click());
  fileInputEl.addEventListener("change", () => {
    addDocuments([...fileInputEl.files]);
    fileInputEl.value = "";
  });
  // A file dropped anywhere on the chat is added too.
  const chatEl = chatLogEl.closest(".gc-bk-chat");
  chatEl.addEventListener("dragover", (e) => e.preventDefault());
  chatEl.addEventListener("drop", (e) => {
    e.preventDefault();
    addDocuments([...e.dataTransfer.files]);
  });
  chatInputEl.addEventListener("input", autoGrowInput);
  chatInputEl.addEventListener("keydown", (e) => {
    // Shift+Enter inserts a newline; Enter sends.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendUserMessage();
    }
  });
  chatLogEl.addEventListener("click", (e) => {
    const feedbackRow = e.target.closest("[data-feedback-for]");
    if (!feedbackRow) {
      const sources = e.target.closest("[data-citations-of]");
      if (sources) openCitationFromClick(e, state.messages[Number(sources.getAttribute("data-citations-of"))].citations);
      return;
    }
    const message = state.messages[Number(feedbackRow.getAttribute("data-feedback-for"))];
    const ratingBtn = e.target.closest("[data-feedback-rating]");
    if (message && ratingBtn) {
      store.updateMessage(message, { feedbackRating: ratingBtn.getAttribute("data-feedback-rating"), feedbackError: "" });
    } else if (message && e.target.closest("[data-feedback-send]")) {
      submitFeedback(message, feedbackRow.querySelector(".gc-bk-feedback-comment")?.value || "");
    }
  });

  store.subscribe("chat", renderChat);
  store.subscribe("steps", renderComposer);

  /** The buttons in step-card.js call this to ask for the report of a
   *  substep. */
  return { requestReport: (substep) => ask(substep, "") };
}
