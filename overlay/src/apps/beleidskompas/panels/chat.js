// The chat panel: the conversation with Beleidskompas, the feedback under an
// answer and the composer. Every request to Beleidskompas goes through here.
// That is the case and the messages the user types, and the reports the step
// card asks for (requestReport). The chat only shows what the user typed and
// the answers to it; a report goes to the step card. Redraws itself when the
// messages change.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { recordNewCaseOpened, addCaseDocument, composePrompt, fetchCaseState, listenForAnswer, removeCaseDocument, runningRequest, sendBeleidskompasChatMessage, sendBeleidskompasFeedback } from "../beleidskompas-api.js";
import { formatTime } from "../format/dates.js";
import { INSTRUMENT_SCORES_KIND, instrumentScoresHTML, readInstrumentScores, showInstrumentsOnClick } from "../format/instrument-scores.js";
import { formatRichText } from "../format/rich-text.js";
import { openInstrument, openSourceDocument } from "../popups.js";

/** A rating per answer or card with scores, sent anonymously (no user or
 *  case id) to the admin overlay, where administrators can see it. A comment is optional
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

// The files the store can read, the same as in the document library.
const DOCUMENT_FORMATS = [".pdf", ".docx", ".xlsx", ".txt", ".md"];

/** What an error says, without the full stop it may end with, so it fits
 *  inside a sentence. */
function reasonOf(err) {
  return String(err?.message || err).replace(/\.+$/, "");
}

const CLOSE_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg>';

const CHART_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>';

// A referral to the kennisteam is a message of its own: the store keeps it
// as a turn of this kind (REFERRAL_TOOL in
// agents/beleidskompas/orchestrator.js).
const REFERRAL_KIND = "kennisteam";

const HELP_ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path stroke-linecap="round" stroke-linejoin="round" d="M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2.2M12 17h.01"/></svg>';

/** `stepLabel(agent)` names the step that answered a message in the
 *  conversation ("Stap 3 · Instrumentkeuze"), shown next to the author so
 *  the user sees which step answered, also when it is another step than
 *  the one they are in. With `caseHint`, the word "casus" in a start
 *  message is a button with that text as its tooltip. */
function messageHTML(m, idx, stepLabel, caseHint) {
  const isUser = m.role === "user";
  const label = !isUser && m.agent ? stepLabel(m.agent) : "";
  // A referral is a card that asks the user something, not an answer.
  const isReferral = m.kind === REFERRAL_KIND;
  // The scores of the instruments are a card too, drawn from what the message holds besides its text.
  const scores = readInstrumentScores(m);
  return `
    <div class="gc-bk-msg-row ${isUser ? "is-user" : "is-assistant"}${isReferral ? " is-help" : ""}">
      <div class="gc-bk-msg-col">
        <div class="gc-bk-msg">
          ${isUser
            ? ""
            : isReferral
            ? `<div class="gc-bk-help-title">${HELP_ICON}Hulp nodig?</div>`
            : `<div class="gc-bk-msg-author"><span class="gc-bk-msg-avatar">${CHART_ICON}</span><span class="gc-bk-msg-name">Beleidskompas</span>${
                label ? `<span class="gc-bk-msg-step">${escapeHTML(label)}</span>` : ""
              }</div>`}
          <div class="gc-bk-msg-text">${
            m.pending && !m.text
              ? '<span class="gc-bk-typing-dots"><span></span><span></span><span></span></span>'
              : m.notice && caseHint
              ? formatRichText(m.text).replace(" casus", () => ` <button type="button" class="gc-bk-term" data-open-help data-tip="${escapeAttr(`${caseHint} Klik voor meer uitleg.`)}">casus</button>`)
              : scores
              ? `<div data-scores-for="${idx}">${instrumentScoresHTML(scores, m.instrumentsShown)}</div>`
              : formatRichText(m.text)
          }</div>
          ${!isUser && !m.pending && !m.notice && m.text && !isReferral ? feedbackHTML(m, idx) : ""}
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
export function setupChat(store, { refreshState, openHelp, caseHint, versionId, failureMarker, warningMarker, failureNoRetry }) {
  const { state } = store;
  const chatLogEl = requireElement("gc-bk-chat-log");
  const chatInputEl = requireElement("gc-bk-chat-input");
  const sendBtn = requireElement("gc-bk-send");
  const newChatBtn = requireElement("gc-bk-new-chat");
  const attachBtn = requireElement("gc-bk-attach");
  const attachCountEl = requireElement("gc-bk-attach-count");
  const fileInputEl = requireElement("gc-bk-file");
  const documentsEl = requireElement("gc-bk-documents");
  const documentsListEl = requireElement("gc-bk-documents-list");
  const noteEl = requireElement("gc-bk-note");
  const composeEl = chatInputEl.closest(".gc-bk-chat-compose");
  // The documents the user added in the open chat, as the store keeps them.
  let documents = [];
  let documentsTimer = null;
  let attachPanelOpen = false;
  const failedEl = requireElement("gc-bk-send-failed");
  // The notices above the text field, newest last: a request that got no
  // answer (with a retry button) or an error of the page (only a `text`).
  let notices = [];

  function noticeText(n) {
    if (n.text) return n.text;
    const what = n.message ? "Je bericht is niet beantwoord" : `Deelstap ${n.substep.label} is niet uitgewerkt`;
    return `${what}: ${n.reason}.`;
  }

  function renderNotices(next) {
    notices = next;
    failedEl.hidden = !notices.length;
    failedEl.innerHTML = notices
      .map((n, i) => `<div class="gc-bk-step-stale gc-bk-note"><span>${escapeHTML(noticeText(n))}</span>${n.text || n.noRetry ? "" : `<button class="gc-bk-feedback-send" type="button" data-retry="${i}">Opnieuw proberen</button>`}<button class="gc-bk-head-btn" type="button" data-close="${i}" data-tip="Sluiten" aria-label="Melding sluiten">${CLOSE_ICON}</button></div>`)
      .join("");
  }

  /** Adds a notice above the text field, at most 2 and the same text once;
   *  null clears them all. */
  function showFailure(next) {
    if (!next) return renderNotices([]);
    renderNotices([...notices.filter((n) => noticeText(n) !== noticeText(next)), next].slice(-2));
  }

  function stepLabel(stepId) {
    const step = store.steps.find((s) => s.id === stepId);
    return step ? `Stap ${step.nr} · ${step.title}` : "";
  }

  function renderAttachPanel() {
    if (!documents.length) attachPanelOpen = false;
    documentsEl.hidden = !attachPanelOpen;
    attachBtn.setAttribute("aria-expanded", attachPanelOpen ? "true" : "false");
  }

  function renderDocuments() {
    documentsListEl.innerHTML = documents
      .map((d) => {
        const status = d.index_status === "ready" || d.index_status === "failed" ? d.index_status : "busy";
        const nameHTML = `<span class="gc-bk-citation-file">${escapeHTML(d.filename)}</span>`;
        // The document viewer shows a PDF, so only a PDF opens from here.
        const fileHTML = /\.pdf$/i.test(d.filename) ? `<button type="button" class="gc-bk-citation-btn" data-open-document="${escapeAttr(d.id)}">${nameHTML}</button>` : nameHTML;
        return `<div class="gc-bk-attach-row" data-tip="${escapeAttr(d.index_error || d.filename)}"><span class="gc-bk-attach-dot is-${status}"></span>${fileHTML}<button type="button" class="gc-bk-head-btn" data-remove-document="${escapeAttr(d.id)}" data-tip="Verwijderen" aria-label="${escapeAttr(d.filename)} verwijderen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button></div>`;
      })
      .join("");
    // A chat exists from its first message; a document can be added after that.
    attachBtn.disabled = !state.conversationId;
    attachBtn.dataset.tip = state.conversationId ? "Document toevoegen" : "Beschrijf eerst je casus. Daarna kun je documenten toevoegen.";
    attachCountEl.hidden = !documents.length;
    attachCountEl.textContent = String(documents.length);
    attachBtn.setAttribute(
      "aria-label",
      documents.length ? `Bijlagen (${documents.length}), los van verzenden` : "Document toevoegen",
    );
    renderAttachPanel();
  }

  /** Reads the documents of the open chat from the store. While one is
   *  still being indexed, it looks again every few seconds. */
  async function loadDocuments() {
    clearTimeout(documentsTimer);
    const conversationId = state.conversationId;
    const caseState = conversationId ? await fetchCaseState(conversationId).catch(() => null) : null;
    // The user may have opened another chat in the meantime.
    if (state.conversationId !== conversationId) return;
    documents = (caseState && caseState.documents) || [];
    renderDocuments();
    if (documents.some((d) => d.index_status === "pending" || d.index_status === "indexing")) documentsTimer = setTimeout(loadDocuments, 3000);
  }

  /** Adds files to the open chat. Nothing is sent to Beleidskompas: the
   *  agents search in a document from the next message on. A chat exists
   *  from its first message, so a document can be added after that. */
  async function addDocuments(files) {
    if (!state.conversationId) {
      showFailure({ text: "Beschrijf eerst je casus. Daarna kun je documenten toevoegen.", session: state.session });
      return;
    }
    const session = state.session;
    const errors = [];
    let added = false;
    for (const file of files) {
      try {
        if (!DOCUMENT_FORMATS.some((format) => file.name.toLowerCase().endsWith(format))) throw new Error(`alleen ${DOCUMENT_FORMATS.join(", ")}`);
        await addCaseDocument(state.conversationId, file);
        added = true;
      } catch (err) {
        errors.push(`Het document "${file.name}" is niet toegevoegd: ${reasonOf(err)}.`);
      }
    }
    if (errors.length && state.session === session) errors.forEach((text) => showFailure({ text, session }));
    else if (!errors.length) renderNotices(notices.filter((n) => !n.text || n.session !== session));
    if (added) attachPanelOpen = true;
    loadDocuments();
  }

  function renderChat() {
    chatLogEl.innerHTML = state.messages.map((m, idx) => messageHTML(m, idx, stepLabel, caseHint)).join("");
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
        kind: message.kind,
      });
      store.updateMessage(message, { feedbackSent: true });
    } catch (err) {
      store.updateMessage(message, { feedbackError: String(err?.message || err) });
    }
  }

  /** The answer of the orchestrator as the page shows it. Throws when the
   *  answer is a failure. */
  function readAnswer(result) {
    if (!result.text) throw new Error("Beleidskompas gaf geen antwoord terug");
    // The orchestrator ends the text of a failure with this line and the code of the failure: it goes to the notice, not the chat.
    const at = failureMarker ? result.text.lastIndexOf(failureMarker) : -1;
    if (at !== -1) throw Object.assign(new Error(result.text.slice(0, at).trim()), { code: result.text.slice(at + failureMarker.length).trim() });
    // A warning comes after the answer: the answer goes to the chat, the warning to the notice.
    const warnAt = warningMarker ? result.text.lastIndexOf(warningMarker) : -1;
    if (warnAt === -1) return result;
    return { ...result, text: result.text.slice(0, warnAt).trim(), warning: result.text.slice(warnAt + warningMarker.length).replace(/^\S*/, "").trim() };
  }

  /** The text field invites the user to describe the case at the start,
   *  and to talk about the substep shown after that. It waits while a
   *  request is under way. */
  function renderComposer() {
    chatInputEl.placeholder = store.caseStarted()
      ? `Stel een vraag of reageer op deelstap ${store.activeSubstep().label}`
      : "Beschrijf je casus";
    if (notices.some((n) => n.session !== state.session)) showFailure(null);
    // While a request is under way the user can type on, and send after it.
    sendBtn.disabled = Boolean(state.asking);
    autoGrowInput();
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
   *  its own case, and the request is followed again when that case is
   *  opened (see followRunning). */
  async function ask(substep, message) {
    if (state.asking) return;
    // The disclaimer under the message box is for the start of a chat.
    noteEl.hidden = true;
    showFailure(null);
    const text = composePrompt({ substep, message });
    const userMessage = message ? store.addMessage("user", message, { substepId: substep.id }) : null;
    // A new case gets its id when its first request starts, so a reload finds the case again.
    const session = state.session;
    const onStart = (caseId) => state.session === session && store.setConversationId(caseId);
    await follow(substep, message, userMessage, sendBeleidskompasChatMessage({ text, conversationId: state.conversationId, parentMessageId: state.lastMessageId }, { onStart }));
  }

  /** Follows the request that is running in the open case, when there is
   *  one: the user comes back to the case, or reloaded the page. Without
   *  one, a failure of the last request that the page did not see is
   *  shown. `last` is the last message of the case in LibreChat. */
  async function followRunning(last) {
    const caseId = state.conversationId;
    const request = await runningRequest(caseId).catch(() => null);
    if (state.conversationId !== caseId || state.asking) return;
    const { substep_id: substepId, message = "" } = request || last.request || {};
    const substep = store.substeps.find((s) => s.id === substepId) || store.activeSubstep();
    const userMessage = message ? state.messages.findLast((m) => m.role === "user" && m.text === message) : null;
    if (request) return follow(substep, message, userMessage, listenForAnswer(caseId, true));
    try {
      if (last.text) readAnswer(last);
    } catch (err) {
      showFailure({ substep, message, reason: reasonOf(err), session: state.session, noRetry: failureNoRetry.includes(err.code) });
    }
  }

  /** Shows that a request about `substep` is under way and handles its
   *  answer, which `answered` resolves to. */
  async function follow(substep, message, userMessage, answered) {
    // Without text, the answer bubble shows typing dots until the answer
    // arrives.
    const pendingMessage = message ? store.addMessage("assistant", "", { pending: true, substepId: substep.id }) : null;
    store.setAsking(substep.id, { report: !message });

    const session = state.session;
    const stillOpen = () => state.session === session;
    try {
      const result = readAnswer(await answered);
      if (!stillOpen()) {
        // The answer stays off the screen, but its case may be new or has
        // just changed, so the list of cases is refreshed.
        store.changed("conversation");
        return;
      }
      if (result.warning) showFailure({ text: result.warning, session });
      const conversationIdBefore = state.conversationId;
      if (result.conversationId) store.setConversationId(result.conversationId);
      if (result.messageId) store.setLastMessageId(result.messageId);
      // A new conversation id already refreshes the list of cases; for the
      // same id the list is refreshed here, for its new date.
      if (state.conversationId === conversationIdBefore) store.changed("conversation");
      const answer = String(result.text || "").trim();
      if (pendingMessage) store.updateMessage(pendingMessage, { pending: false, text: answer });

      // When the store cannot be read, only the cards are behind, so that
      // is a notice of its own and not an error in place of the answer.
      let stored = [];
      try {
        stored = await refreshState(state.conversationId);
      } catch (err) {
        if (stillOpen()) showFailure({ text: `De kaarten zijn niet bijgewerkt: ${reasonOf(err)}. Open de casus opnieuw om ze bij te werken.`, session });
      }

      // Only text comes back with the answer. Which step gave it, the store
      // knows.
      const turn = stored.findLast((m) => m.role === "assistant" && m.text === answer);
      const agent = turn ? turn.agent : null;

      // When the agent calculated the scores of the instruments for this
      // answer, the stored conversation has two new messages: first the
      // scores, then the answer. The chat on the screen only has the answer
      // so far. The message with the scores is added here, in front of the
      // answer.
      const beforeAnswer = turn ? stored[stored.indexOf(turn) - 1] : null;
      if (stillOpen() && beforeAnswer && beforeAnswer.kind === INSTRUMENT_SCORES_KIND) {
        store.addMessageBefore(pendingMessage, beforeAnswer.role, beforeAnswer.text, beforeAnswer);
      }

      if (pendingMessage) store.updateMessage(pendingMessage, { agent });
      else if (stillOpen() && answer) store.addMessage("assistant", answer, { agent });

      // A referral to the kennisteam was stored right after the answer.
      const referral = stored.at(-1);
      if (stillOpen() && referral && referral.kind === REFERRAL_KIND && stored.indexOf(turn) < stored.length - 1) {
        store.addMessage("assistant", referral.text, { kind: REFERRAL_KIND });
      }
    } catch (err) {
      if (!stillOpen()) return;
      // No answer came, so a typed message leaves the chat and returns to
      // the text field; the notice above the field says why.
      store.removeMessages(userMessage, pendingMessage);
      // What the user typed in the meantime stays; the notice can send the message again.
      if (message && !chatInputEl.value.trim()) chatInputEl.value = message;
      autoGrowInput();
      showFailure({ substep, message, reason: reasonOf(err), session, noRetry: failureNoRetry.includes(err.code) });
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
    const typed = chatInputEl.value;
    chatInputEl.value = typed || chatInputEl.placeholder; // empty: fit the placeholder
    chatInputEl.style.height = "auto";
    chatInputEl.style.height = `${chatInputEl.scrollHeight + 2}px`;
    chatInputEl.value = typed;
  }

  newChatBtn.addEventListener("click", () => {
    store.startNewSession();
    recordNewCaseOpened().catch(console.error);
    noteEl.hidden = false;
  });
  failedEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button");
    const n = btn && notices[Number(btn.dataset.close ?? btn.dataset.retry)];
    if (!n) return;
    if (btn.dataset.close) return renderNotices(notices.filter((x) => x !== n));
    // The message that failed is sent again; what the user typed since stays in the field.
    if (chatInputEl.value.trim() === n.message) chatInputEl.value = "";
    autoGrowInput();
    ask(n.substep, n.message || "");
  });
  sendBtn.addEventListener("click", sendUserMessage);
  attachBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!documents.length) {
      fileInputEl.click();
      return;
    }
    attachPanelOpen = !attachPanelOpen;
    renderAttachPanel();
  });
  requireElement("gc-bk-attach-more").addEventListener("click", (e) => {
    e.stopPropagation();
    fileInputEl.click();
  });
  composeEl.addEventListener("click", (e) => {
    if (!attachPanelOpen) return;
    if (e.target.closest("#gc-bk-attach") || e.target.closest("#gc-bk-documents")) return;
    attachPanelOpen = false;
    renderAttachPanel();
  });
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
  new ResizeObserver(autoGrowInput).observe(chatInputEl);
  chatInputEl.addEventListener("keydown", (e) => {
    // Shift+Enter inserts a newline; Enter sends.
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendUserMessage();
    }
  });
  chatLogEl.addEventListener("click", (e) => {
    // The word "casus" in a start message opens the manual.
    if (e.target.closest("[data-open-help]")) return openHelp();
    // The name of an instrument inside its opened line on the card with
    // the scores opens its description.
    const describedInstrument = e.target.closest("[data-open-instrument]");
    if (describedInstrument) return openInstrument(describedInstrument.dataset.openInstrument, describedInstrument.textContent);
    const instrumentsShown = showInstrumentsOnClick(e.target);
    if (instrumentsShown) {
      // The message keeps how many instruments its card shows, so the card
      // shows as many when the chat is drawn again. store.updateMessage
      // would draw the chat again now and scroll away from the card.
      const scoresCard = e.target.closest("[data-scores-for]");
      state.messages[Number(scoresCard.getAttribute("data-scores-for"))].instrumentsShown = instrumentsShown;
      return;
    }
    const feedbackRow = e.target.closest("[data-feedback-for]");
    if (!feedbackRow) return;
    const message = state.messages[Number(feedbackRow.getAttribute("data-feedback-for"))];
    const ratingBtn = e.target.closest("[data-feedback-rating]");
    if (message && ratingBtn) {
      store.updateMessage(message, { feedbackRating: ratingBtn.getAttribute("data-feedback-rating"), feedbackError: "" });
    } else if (message && e.target.closest("[data-feedback-send]")) {
      submitFeedback(message, feedbackRow.querySelector(".gc-bk-feedback-comment")?.value || "");
    }
  });

  documentsEl.addEventListener("click", async (e) => {
    const open = e.target.closest("[data-open-document]");
    const opened = open && documents.find((d) => String(d.id) === open.getAttribute("data-open-document"));
    if (opened) return openSourceDocument({ id: opened.id, filename: opened.filename, passages: [] }, state.conversationId);
    const remove = e.target.closest("[data-remove-document]");
    if (!remove) return;
    await removeCaseDocument(state.conversationId, remove.getAttribute("data-remove-document")).catch(() => {});
    loadDocuments();
  });

  store.subscribe("chat", renderChat);
  store.subscribe("conversation", loadDocuments);
  store.subscribe("steps", renderComposer);

  /** The buttons in step-card.js call this to ask for the report of a
   *  substep. */
  return {
    followRunning,
    requestReport: (substep) => ask(substep, ""),
    // Shows an error of another panel in the notice above the text field.
    showError: (text) => showFailure({ text, session: state.session }),
  };
}
