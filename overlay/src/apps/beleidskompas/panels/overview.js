// The overview of the user's cases, and the switch between the overview
// and the workspace.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { deleteCase, listBeleidskompasCases, starCase } from "../beleidskompas-api.js";
import { formatRelativeCaseDate } from "../format/dates.js";
import { substepStatus } from "../format/progress.js";
import { openStepInfo } from "../popups.js";

// How many cases without a star start with their progress showing.
const OPEN_WITHOUT_STAR = 5;

const STAR_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" stroke="currentColor" stroke-width="2" aria-hidden="true"><path stroke-linejoin="round" d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z"/></svg>';

const DELETE_ICON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';

/** `versionId` is the template version the page runs on, and
 *  `resumeConversation` opens a case in the workspace. */
export function setupOverview(store, { versionId, resumeConversation }) {
  const { steps, substeps, state } = store;
  const overviewEl = requireElement("gc-bk-overview");
  const favoritesEl = requireElement("gc-bk-favorites");
  const casesEl = requireElement("gc-bk-cases");
  const workspaceEl = requireElement("gc-bk-workspace");
  const viewToggleBtn = requireElement("gc-bk-view-toggle");
  // The closed rows the user opened by hand, by case.
  const opened = new Set();

  // The names of the steps stand once, above the blocks of the cases. A click on a name opens the explanation of that step.
  const columnsEl = requireElement("gc-bk-case-columns");
  columnsEl.innerHTML = steps.map((step, idx) => `<button type="button" data-step-info="${idx}" data-tip="Toelichting bij deze stap">${escapeHTML(`${step.nr}. ${step.title}`)}</button>`).join("");
  columnsEl.addEventListener("click", (e) => {
    const name = e.target.closest("[data-step-info]");
    if (name) openStepInfo(steps[Number(name.dataset.stepInfo)]);
  });

  /** A case that started on another template version has other steps or
   *  texts; its blocks are all grey. */
  const outdated = (c) => Boolean(c.versionId) && c.versionId !== versionId;

  /** Whether a case has a block with a colour: a substep that is worked out. */
  const hasProgress = (c) => !outdated(c) && substeps.some((substep) => c.reports[substep.id]);

  /** The blocks of a case: per step a group with a block for every substep. */
  function blocksHTML(c) {
    return steps
      .map((step) => {
        const blocks = step.substeps
          .map((substep) => {
            const status = outdated(c) ? { look: "", text: "Gemaakt met een eerdere versie van het template" } : substepStatus(c.reports[substep.id]);
            return `<button type="button" class="gc-bk-case-block ${status.look}" data-substep-id="${escapeAttr(substep.id)}" data-tip="${escapeAttr(`${substep.label} ${substep.title} · ${status.text}`)}" aria-label="${escapeAttr(`${substep.label} ${substep.title}: ${status.text}`)}"></button>`;
          })
          .join("");
        return `<div>${blocks}</div>`;
      })
      .join("");
  }

  /** One case as a row: on the left its name and when it was last worked
   *  on, then its star and its delete button, then its progress. `open` says whether
   *  the progress shows. */
  function caseHTML(c, open) {
    return `
      <div class="gc-bk-case ${open ? "is-open" : ""} ${c.conversationId === state.conversationId ? "is-active" : ""}" data-conversation-id="${escapeAttr(c.conversationId)}">
        <div class="gc-bk-case-info">
          <button type="button" class="gc-bk-case-title" data-tip="${escapeAttr(c.title)}" aria-expanded="${open}">${escapeHTML(c.title)}</button>
          <span class="gc-bk-case-date">${escapeHTML(formatRelativeCaseDate(c.updatedAt))}</span>
        </div>
        <button type="button" class="gc-bk-case-star" data-star="${!c.starred}" aria-pressed="${c.starred}" aria-label="Bovenaan houden">${STAR_ICON}</button>
        <button type="button" class="gc-bk-case-delete" data-delete aria-label="Casus verwijderen" data-tip="Casus verwijderen">${DELETE_ICON}</button>
        ${open ? `<div class="gc-bk-case-steps">${blocksHTML(c)}</div>` : ""}
      </div>`;
  }

  // The cases as last fetched from the server.
  let cases = [];

  function drawCases() {
    // The starred cases and the first few of the others are open when there is progress to show;
    // the user opens any other case with a click.
    const starred = cases.filter((c) => c.starred);
    const others = cases.filter((c) => !c.starred);
    const open = (c, first) => (first && hasProgress(c)) || opened.has(c.conversationId);
    favoritesEl.innerHTML = starred.length ? `<h4>Favorieten</h4>${starred.map((c) => caseHTML(c, open(c, true))).join("")}` : "";
    casesEl.innerHTML = cases.length
      ? `<h4>Recent</h4>${others.map((c, i) => caseHTML(c, open(c, i < OPEN_WITHOUT_STAR))).join("")}`
      : '<p class="gc-bk-cases-note">Nog geen casussen. Begin met Nieuwe casus.</p>';
  }

  async function loadCases() {
    try {
      cases = await listBeleidskompasCases();
      drawCases();
    } catch (err) {
      favoritesEl.innerHTML = "";
      casesEl.innerHTML = '<p class="gc-bk-cases-note">Kon casuslijst niet laden.</p>';
    }
  }

  function setView(view) {
    const isOverview = view === "overview";
    overviewEl.hidden = !isOverview;
    workspaceEl.hidden = isOverview;
    viewToggleBtn.textContent = isOverview ? "Naar de uitwerking" : "Casusoverzicht";
    viewToggleBtn.setAttribute("aria-pressed", isOverview ? "true" : "false");
    if (isOverview) loadCases();
  }

  viewToggleBtn.addEventListener("click", () => setView(overviewEl.hidden ? "overview" : "workspace"));
  requireElement("gc-bk-new-case").addEventListener("click", () => {
    store.startNewSession();
    setView("workspace");
  });
  overviewEl.addEventListener("click", async (e) => {
    const row = e.target.closest("[data-conversation-id]");
    const conversationId = row?.getAttribute("data-conversation-id");
    if (!conversationId) return;
    try {
      const star = e.target.closest("[data-star]");
      const block = e.target.closest("[data-substep-id]");
      if (e.target.closest("[data-delete]")) {
        if (!confirm("Casus verwijderen? Dit kan niet ongedaan worden gemaakt.")) return;
        await deleteCase(conversationId);
        cases = cases.filter((c) => c.conversationId !== conversationId);
        opened.delete(conversationId);
        if (conversationId === state.conversationId) store.startNewSession();
        drawCases();
      } else if (star) {
        const starred = star.dataset.star === "true";
        await starCase(conversationId, starred);
        cases.find((c) => c.conversationId === conversationId).starred = starred;
        drawCases();
      } else if (!row.classList.contains("is-open")) {
        opened.add(conversationId);
        drawCases();
      } else {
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
