// The overview of the user's cases, and the switch between the overview
// and the workspace. A case is one row; an open row shows how far its
// substeps are. The list is read from the store every time the overview
// opens.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { listBeleidskompasCases, starCase } from "../beleidskompas-api.js";
import { formatRelativeCaseDate } from "../format/dates.js";
import { substepStatus } from "../format/progress.js";

// How many cases without a star start with their progress showing.
const OPEN_WITHOUT_STAR = 5;

const ARROW_ICON = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 5l7 7-7 7"/></svg>';
const STAR_ICON = '<svg viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linejoin="round" d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/></svg>';

/** `versionId` is the template version the page runs on, and
 *  `resumeConversation` opens a case in the workspace. */
export function setupOverview(store, { versionId, resumeConversation }) {
  const { steps, substeps, state } = store;
  const overviewEl = requireElement("gc-bk-overview");
  const casesEl = requireElement("gc-bk-cases");
  const workspaceEl = requireElement("gc-bk-workspace");
  const viewToggleBtn = requireElement("gc-bk-view-toggle");
  // The rows the user opened or closed by hand, by case: true for open.
  const opened = new Map();

  // The names of the steps stand once, above the blocks of the rows. A
  // step is as wide as its number of substeps, here and in every row.
  requireElement("gc-bk-case-columns").innerHTML = steps.map((step) => `<span style="flex: ${step.substeps.length}" title="${escapeAttr(step.title)}">Stap ${escapeHTML(String(step.nr))}</span>`).join("");

  /** The blocks of a case: per step a group with a block for every
   *  substep. A case that started on another template version has other
   *  steps or texts; its blocks are all grey. */
  function blocksHTML(c) {
    const outdated = c.versionId && c.versionId !== versionId;
    return steps
      .map((step) => {
        const blocks = step.substeps
          .map((substep) => {
            const status = outdated ? { look: "", text: "Gemaakt met een eerdere versie van het template" } : substepStatus(c.reports[substep.id]);
            return `<button type="button" class="gc-bk-case-block ${status.look}" data-substep-id="${escapeAttr(substep.id)}" title="${escapeAttr(`${substep.label} ${substep.title} · ${status.text}`)}" aria-label="${escapeAttr(`${substep.label} ${substep.title}: ${status.text}`)}"></button>`;
          })
          .join("");
        return `<div style="flex: ${step.substeps.length}">${blocks}</div>`;
      })
      .join("");
  }

  /** One case as a row: the arrow that shows or hides its progress, its
   *  star, its name and when it was last worked on. `open` says whether
   *  the progress shows. */
  function caseHTML(c, open) {
    return `
      <div class="gc-bk-case ${c.conversationId === state.conversationId ? "is-active" : ""}" data-conversation-id="${escapeAttr(c.conversationId)}">
        <button type="button" class="gc-bk-case-arrow" data-toggle aria-expanded="${open}" aria-label="Voortgang tonen of verbergen">${ARROW_ICON}</button>
        <button type="button" class="gc-bk-case-star" data-star="${!c.starred}" aria-pressed="${c.starred}" aria-label="Bovenaan houden">${STAR_ICON}</button>
        <button type="button" class="gc-bk-case-title" title="${escapeAttr(c.title)}">${escapeHTML(c.title)}</button>
        <span class="gc-bk-case-date">${escapeHTML(formatRelativeCaseDate(c.updatedAt))}</span>
        <div class="gc-bk-case-steps">${open ? blocksHTML(c) : ""}</div>
      </div>`;
  }

  async function renderCases() {
    try {
      const cases = await listBeleidskompasCases();
      // The starred cases and the first few of the others start open; the user opens or closes any row by hand.
      let withoutStar = 0;
      casesEl.innerHTML = cases.length
        ? cases.map((c) => caseHTML(c, opened.get(c.conversationId) ?? (c.starred || ++withoutStar <= OPEN_WITHOUT_STAR))).join("")
        : '<p class="gc-bk-cases-note">Nog geen casussen. Begin met Nieuwe casus.</p>';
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
  // In a row: the arrow shows or hides the progress, the star keeps the case at the top, the
  // name opens the case where it was left and a block opens it on that substep.
  casesEl.addEventListener("click", async (e) => {
    const row = e.target.closest("[data-conversation-id]");
    const conversationId = row?.getAttribute("data-conversation-id");
    if (!conversationId) return;
    try {
      const toggle = e.target.closest("[data-toggle]");
      const star = e.target.closest("[data-star]");
      const block = e.target.closest("[data-substep-id]");
      if (toggle) {
        opened.set(conversationId, toggle.getAttribute("aria-expanded") !== "true");
        await renderCases();
      } else if (star) {
        await starCase(conversationId, star.dataset.star === "true");
        await renderCases();
      } else if (block || e.target.closest(".gc-bk-case-title")) {
        if (conversationId !== state.conversationId) await resumeConversation(conversationId);
        if (block) store.setActiveSubstep(substeps.findIndex((s) => s.id === block.dataset.substepId));
        setView("workspace");
      }
    } catch (err) {
      casesEl.insertAdjacentHTML("afterbegin", `<p class="gc-bk-cases-note">Dat lukte niet: ${escapeHTML(String(err?.message || err))}</p>`);
    }
  });

  return { setView };
}
