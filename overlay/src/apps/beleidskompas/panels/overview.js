// The overview of the user's cases, each with how far its substeps are,
// and the switch between the overview and the workspace. The list is read
// from the store every time the overview opens.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { listBeleidskompasCases } from "../beleidskompas-api.js";
import { formatRelativeCaseDate } from "../format/dates.js";
import { substepStatus } from "../format/progress.js";

/** `versionId` is the template version the page runs on, and
 *  `resumeConversation` opens a case in the workspace. */
export function setupOverview(store, { versionId, resumeConversation }) {
  const { steps, substeps, state } = store;
  const overviewEl = requireElement("gc-bk-overview");
  const casesEl = requireElement("gc-bk-cases");
  const workspaceEl = requireElement("gc-bk-workspace");
  const viewToggleBtn = requireElement("gc-bk-view-toggle");

  /** One case: its name, when it was last worked on, and per step a line
   *  with a block for every substep. A case that started on another
   *  template version has other steps or texts; its blocks are all grey. */
  function caseHTML(c) {
    const outdated = c.versionId !== versionId;
    const lines = steps
      .map((step) => {
        const blocks = step.substeps
          .map((substep) => {
            const status = outdated ? { look: "", text: "Gemaakt met een eerdere versie van het template" } : substepStatus(c.reports[substep.id]);
            return `<button type="button" class="gc-bk-case-block ${status.look}" data-substep-id="${escapeAttr(substep.id)}" title="${escapeAttr(`${substep.label} ${substep.title} · ${status.text}`)}" aria-label="${escapeAttr(`${substep.label} ${substep.title}: ${status.text}`)}"></button>`;
          })
          .join("");
        return `<div class="gc-bk-case-step"><span title="${escapeAttr(step.title)}">Stap ${escapeHTML(String(step.nr))}</span><div class="gc-bk-case-blocks">${blocks}</div></div>`;
      })
      .join("");
    return `
      <article class="gc-bk-case ${c.conversationId === state.conversationId ? "is-active" : ""}" data-conversation-id="${escapeAttr(c.conversationId)}">
        <button type="button" class="gc-bk-case-title"><strong>${escapeHTML(c.title)}</strong><span>${escapeHTML(formatRelativeCaseDate(c.updatedAt))}</span></button>
        <div class="gc-bk-case-steps">${lines}</div>
      </article>`;
  }

  async function renderCases() {
    try {
      const cases = await listBeleidskompasCases();
      casesEl.innerHTML = cases.length ? cases.map(caseHTML).join("") : '<p class="gc-bk-cases-note">Nog geen casussen. Begin met Nieuwe casus.</p>';
    } catch (err) {
      casesEl.innerHTML = '<p class="gc-bk-cases-note">Kon casuslijst niet laden.</p>';
    }
  }

  function setView(view) {
    const isOverview = view === "overview";
    overviewEl.hidden = !isOverview;
    workspaceEl.hidden = isOverview;
    viewToggleBtn.textContent = isOverview ? "Naar de uitwerking" : "Casusoverzicht";
    viewToggleBtn.setAttribute("aria-pressed", isOverview ? "true" : "false");
    if (isOverview) renderCases();
  }

  viewToggleBtn.addEventListener("click", () => setView(overviewEl.hidden ? "overview" : "workspace"));
  requireElement("gc-bk-new-case").addEventListener("click", () => {
    store.startNewSession();
    setView("workspace");
  });
  // A click on a case opens it where it was left; a click on a block opens it on that substep.
  casesEl.addEventListener("click", async (e) => {
    const conversationId = e.target.closest("[data-conversation-id]")?.getAttribute("data-conversation-id");
    if (!conversationId) return;
    const substepId = e.target.closest("[data-substep-id]")?.getAttribute("data-substep-id");
    try {
      if (conversationId !== state.conversationId) await resumeConversation(conversationId);
      if (substepId) store.setActiveSubstep(substeps.findIndex((s) => s.id === substepId));
      setView("workspace");
    } catch (err) {
      casesEl.insertAdjacentHTML("afterbegin", `<p class="gc-bk-cases-note">Kon deze casus niet laden: ${escapeHTML(String(err?.message || err))}</p>`);
    }
  });

  return { setView };
}
