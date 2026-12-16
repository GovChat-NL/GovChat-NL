// Earlier cases: resuming one, the list in the side bar and the title above
// the chat. The list and the title redraw themselves when the open
// conversation changes.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { fetchCaseCitations, fetchCaseState, fetchLastMessageId, listBeleidskompasCases, readCaseState, renameCase } from "../beleidskompas-api.js";
import { formatRelativeCaseDate } from "../format/dates.js";

export function setupCases(store, { showError }) {
  const { state } = store;
  const recentCasesListEl = requireElement("gc-bk-recent-cases-list");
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
    store.replaceResults(results, citations);
    return messages;
  }

  /** Opens a case from the store - shared by the "resume on reopen" path
   *  and clicking an entry in "Eerdere casussen". The chat shows the
   *  conversation, the reports go to their substeps, and the substep with
   *  the newest report becomes the active one, so the case continues where
   *  it was left. */
  async function resumeConversation(conversationId) {
    const [caseState, citations, lastMessageId] = await Promise.all([
      fetchCaseState(conversationId),
      fetchCaseCitations(conversationId),
      fetchLastMessageId(conversationId),
    ]);
    const { results, messages, lastReportSubstepId } = readCaseState(caseState);
    store.leaveCase();
    store.setConversationId(conversationId);
    store.setLastMessageId(lastMessageId);
    store.replaceMessages([{ role: "assistant", text: "Casus geopend. Stel een vraag of werk een deelstap uit.", notice: true }, ...messages]);
    if (lastReportSubstepId) store.setActiveSubstep(store.substeps.findIndex((s) => s.id === lastReportSubstepId));
    store.replaceResults(results, citations);
  }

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
      renderRecentCases();
    } catch (err) {
      setConversationTitle(titleBefore);
      showError(`De naam van het gesprek is niet gewijzigd: ${String(err?.message || err)}`);
    }
  });

  async function renderRecentCases() {
    try {
      const cases = await listBeleidskompasCases(8);
      if (!cases.length) {
        recentCasesListEl.innerHTML = '<div class="gc-bk-recent-cases-empty">Nog geen eerdere casussen.</div>';
        return;
      }
      const current = cases.find((c) => c.conversationId === state.conversationId);
      if (current) setConversationTitle(current.title);
      recentCasesListEl.innerHTML = cases
        .map((c) => {
          const isActive = c.conversationId === state.conversationId;
          return `<button type="button" class="gc-bk-recent-case-link ${isActive ? "is-active" : ""}" data-conversation-id="${escapeAttr(c.conversationId)}" data-tip="${escapeAttr(c.title)}">${escapeHTML(formatRelativeCaseDate(c.updatedAt))} · ${escapeHTML(c.title.slice(0, 60))}</button>`;
        })
        .join("");
    } catch (err) {
      recentCasesListEl.innerHTML = '<div class="gc-bk-recent-cases-empty">Kon casuslijst niet laden.</div>';
    }
  }

  // The list is redrawn as a whole, so one click listener on the list itself.
  recentCasesListEl.addEventListener("click", async (e) => {
    const link = e.target.closest("[data-conversation-id]");
    const conversationId = link?.getAttribute("data-conversation-id");
    if (!conversationId || conversationId === state.conversationId) return;
    try {
      await resumeConversation(conversationId);
    } catch (err) {
      showError(`Kon deze casus niet laden: ${String(err?.message || err)}`);
    }
  });

  store.subscribe("conversation", () => {
    if (!state.conversationId) setConversationTitle("");
    // Only a case that exists has a name to change.
    convoTitleEl.contentEditable = state.conversationId ? "plaintext-only" : "false";
    renderRecentCases();
  });

  return { resumeConversation, refreshState };
}
