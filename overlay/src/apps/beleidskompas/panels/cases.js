// The open case: resuming one and the title above the chat. The list of
// cases is on the overview (panels/overview.js).

import { requireElement } from "../../../shared/dom.js";
import { fetchCaseCitations, fetchCaseState, fetchLastMessage, markCaseSeen, readCaseState, renameCase } from "../beleidskompas-api.js";

export function setupCases(store, { showError }) {
  const { state } = store;
  const convoTitleEl = requireElement("gc-bk-convo-title");

  /** Puts the reports as the store has them on the screen. Called after every answer, so the cards show what is stored
   *  and not what the page thinks happened. The chat is left alone: it
   *  already shows the conversation. Returns the conversation as the store
   *  has it, where every answer names the step that gave it. */
  async function refreshState(conversationId) {
    const [caseState, citations] = await Promise.all([fetchCaseState(conversationId), fetchCaseCitations(conversationId)]);
    const { results, messages } = readCaseState(caseState);
    // The user may have opened another case while the answer was under way.
    if (state.conversationId !== conversationId) return [];
    // Beleidskompas names a case after its first message.
    setConversationTitle(caseState.title);
    store.replaceResults(results, citations);
    return messages;
  }

  /** Opens a case from the store - shared by the "resume on reopen" path
   *  and clicking a case on the overview. The chat shows the
   *  conversation, the reports go to their substeps, and the substep with
   *  the newest report becomes the active one, so the case continues where
   *  it was left. Returns the last message of the case in LibreChat. */
  async function resumeConversation(conversationId) {
    const [caseState, citations, last] = await Promise.all([
      fetchCaseState(conversationId, { opened: true }),
      fetchCaseCitations(conversationId),
      fetchLastMessage(conversationId),
    ]);
    const { results, messages, lastReportSubstepId } = readCaseState(caseState);
    store.leaveCase();
    store.setConversationId(conversationId);
    setConversationTitle(caseState.title);
    store.setLastMessageId(last.id);
    store.replaceMessages([{ role: "assistant", text: "Casus geopend. Stel een vraag of werk een deelstap uit.", notice: true }, ...messages]);
    if (lastReportSubstepId) store.setActiveSubstep(store.substeps.findIndex((s) => s.id === lastReportSubstepId));
    store.replaceResults(results, citations);
    return last;
  }

  // What the user has on the screen is no longer new: the chat of the open
  // case and the report of the open substep. The store of the cases hears it
  // whenever that changes.
  store.subscribe("screen", () => {
    if (state.view === "workspace" && state.conversationId) markCaseSeen(state.conversationId, store.activeSubstep().id);
  });

  /** The heading of the chat card: the case title Beleidskompas gives
   *  the case, once there is one, otherwise "Nieuw gesprek". */
  function setConversationTitle(title) {
    const clean = String(title || "").trim();
    convoTitleEl.textContent = clean || "Nieuw gesprek";
    convoTitleEl.dataset.tip = clean;
  }

  // The user gives the open case a name of their own by typing in the
  // heading: Enter or leaving the heading saves it, Escape puts the old
  // name back. An empty name is refused.
  let titleBefore = "";
  convoTitleEl.addEventListener("focus", () => { titleBefore = convoTitleEl.textContent; });
  convoTitleEl.addEventListener("keydown", (e) => {
    if (e.key === "Escape") convoTitleEl.textContent = titleBefore;
    if (e.key === "Enter" || e.key === "Escape") {
      e.preventDefault();
      convoTitleEl.blur();
    }
  });
  convoTitleEl.addEventListener("blur", async () => {
    const title = convoTitleEl.textContent.trim();
    setConversationTitle(title || titleBefore);
    if (!title || title === titleBefore) return;
    try {
      setConversationTitle(await renameCase(state.conversationId, title));
    } catch (err) {
      setConversationTitle(titleBefore);
      showError(`De naam van het gesprek is niet gewijzigd: ${String(err?.message || err)}`);
    }
  });

  store.subscribe("conversation", () => {
    if (!state.conversationId) setConversationTitle("");
    // Only a case that exists has a name to change.
    convoTitleEl.contentEditable = state.conversationId ? "plaintext-only" : "false";
  });

  return { resumeConversation, refreshState };
}
