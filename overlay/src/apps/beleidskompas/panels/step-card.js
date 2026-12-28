// The step card on the right. It shows the title and the report of the
// active substep, its sources, the arrows to browse the substeps and the
// buttons that ask for a report (for the first time, or again after the
// conversation about it). Browsing never asks for anything, only the
// buttons do. Redraws itself when the active substep, a report, the chat or
// the request under way changes. Switched to Factsheet, it shows the
// factsheet of the step instead, with the button that makes it.

import { escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { parseAdvice, verdictClass } from "../format/advice.js";
import { citationCardHTML, sourceButtonHTML, sourceOfCitation, sourcesOf } from "../format/citations.js";
import { formatTime } from "../format/dates.js";
import { progressLevel } from "../format/progress.js";
import { hideTip, showTip } from "../tooltip.js";
import { formatRichText } from "../format/rich-text.js";
import { openCitation, openSourceDocument, openStepInfo } from "../popups.js";
import { caseExportUrl, makeFactsheet } from "../beleidskompas-api.js";

/** `cited` are the citations of the report, for the markers in its sections. */
function adviceHTML(advice, cited) {
  const collapsedByDefault = (heading) => /redenering|aannames/i.test(heading);
  const blocks = advice.sections
    // The list of sources is in the message itself (for the normal
    // LibreChat view); here the clickable source chips already show them.
    .filter((s) => !/^bronnen$/i.test(s.heading) && s.text)
    .map((s) => {
      const open = collapsedByDefault(s.heading) ? "" : " open";
      const badge = s.verdict
        ? `<span class="gc-bk-verdict ${verdictClass(s.verdict)}">${escapeHTML(s.verdict)}</span>`
        : s.level
          ? `<span class="gc-bk-verdict ${s.level.look}">${s.level.label}</span>`
          : "";
      return `<details class="gc-bk-advice-block"${open}><summary><span class="gc-bk-advice-heading">${escapeHTML(
        s.heading,
      )}</span>${badge}</summary><div class="gc-bk-advice-text">${formatRichText(s.text, cited)}</div></details>`;
    })
    .join("");

  const demoBadge = advice.isDemo
    ? '<div class="gc-bk-advice-demo" role="status">Demo-uitvoer: deterministische placeholder, geen AI-beoordeling.</div>'
    : "";
  const disclaimer = advice.disclaimer
    ? `<p class="gc-bk-advice-disclaimer">${escapeHTML(advice.disclaimer)}</p>`
    : "";

  return `${demoBadge}<div class="gc-bk-advice">${blocks}</div>${disclaimer}`;
}

// "1.3, 2.1 en 3.4"
const SUBSTEP_LIST = new Intl.ListFormat("nl", { type: "conjunction" });

export function setupStepCard(store, { requestReport, refreshState, showError }) {
  const { state, substeps } = store;
  const stepInfoBtn = requireElement("gc-bk-step-info");
  const formTitleEl = requireElement("gc-bk-form-title");
  const progressEl = requireElement("gc-bk-progress");
  const prevBtn = requireElement("gc-bk-prev");
  const nextBtn = requireElement("gc-bk-next");
  const reportBtn = requireElement("gc-bk-request-report");
  const redoBtn = requireElement("gc-bk-redo");
  const factsheetBtn = requireElement("gc-bk-make-factsheet");
  const viewEl = requireElement("gc-bk-card-view");
  const exportEl = requireElement("gc-bk-export");
  const staleEl = requireElement("gc-bk-report-stale");
  const reportStatusEl = requireElement("gc-bk-report-status");
  const reportBusyEl = requireElement("gc-bk-report-busy");
  const reportBodyEl = requireElement("gc-bk-report-body");
  const reportMetaEl = requireElement("gc-bk-report-meta");
  const reportSourcesEl = requireElement("gc-bk-report-sources");

  /** The sources under the report of the active substep: the documents
   *  its markers cite. */
  function reportSources() {
    return sourcesOf(reportCitations());
  }

  /** The text the card shows: the report of the active substep, or the
   *  factsheet of its step. */
  function shownText() {
    if (state.cardView === "factsheet") return store.factsheetOf(store.activeStep().id)?.text || "";
    return store.substepResult(store.activeSubstep().id).report_text;
  }

  /** The citations of the text the card shows, in the order of its markers. */
  function reportCitations() {
    return store.citationsOf(shownText());
  }

  function renderStepCard() {
    const substep = store.activeSubstep();
    const step = substep.step;
    formTitleEl.textContent = `Stap ${step.nr} · ${step.title} · ${substep.label} ${substep.title}`;
    const factsheetView = state.cardView === "factsheet";
    for (const button of viewEl.querySelectorAll("button")) button.setAttribute("aria-pressed", String(button.dataset.view === state.cardView));
    if (factsheetView) renderFactsheet(step);
    else renderReport(substep);
    reportSourcesEl.innerHTML = reportSources().map(sourceButtonHTML).join("");
    reportBtn.hidden = factsheetView;
    factsheetBtn.hidden = !factsheetView;
    if (factsheetView) {
      redoBtn.hidden = true;
      progressEl.hidden = true;
    }
    // The whole Rapport or Factsheet of the case, as it is stored now.
    exportEl.hidden = !state.conversationId;
    exportEl.firstElementChild.textContent = factsheetView ? "Factsheet exporteren:" : "Rapport exporteren:";
    for (const link of exportEl.querySelectorAll("a")) {
      link.href = state.conversationId ? caseExportUrl(state.conversationId, factsheetView ? "factsheet" : "rapport", link.dataset.format) : "";
    }

    prevBtn.disabled = state.activeSubstep <= 0;
    nextBtn.disabled = state.activeSubstep >= substeps.length - 1;
  }

  function renderReport(substep) {
    const data = store.substepResult(substep.id);
    const cited = store.citationsOf(data.report_text);
    reportStatusEl.textContent = data.report_text ? `Uitwerking beschikbaar voor deelstap ${substep.label}.` : "";
    // New information about a substep has to be in its report before the
    // user goes on: the line says which substeps to work out again.
    const behind = store.behindSubsteps();
    staleEl.hidden = !behind.length;
    staleEl.textContent = `Er is nieuwe informatie over deelstap ${behind.map((s) => s.label).join(", ")}. Werk ${behind.length > 1 ? "die deelstappen" : "die deelstap"} opnieuw uit om verder te gaan.`;

    // While the report is being written, a notice says so above the card.
    // A report that is being written again stays visible, faded, until the
    // new one replaces it.
    const busy = store.reportUnderWay(substep.id);
    reportBusyEl.hidden = !busy;
    reportBusyEl.innerHTML = busy
      ? `<span class="gc-bk-typing-dots" aria-hidden="true"><span></span><span></span><span></span></span>
         <strong>Deelstap ${escapeHTML(substep.label)} wordt uitgewerkt</strong>`
      : "";

    const hasReport = Boolean(String(data.report_text || "").trim());
    const advice = hasReport ? parseAdvice(data.report_text) : null;
    const level = progressLevel(advice ? advice.progress : "");
    progressEl.hidden = !level;
    if (level) progressEl.innerHTML = progressHTML(level, data.behind, busy);
    progressEl.dataset.tip = level ? level.meaning : "";
    progressEl.dataset.tone = data.behind ? "behind" : level ? level.id : "";
    // The button the user is steered to is green: the next substep after a
    // report of the highest level (or without a level), this substep again
    // when its report is behind on new information, and otherwise neither.
    redoBtn.parentElement.dataset.lead = data.behind ? "redo" : !level || level.id === "excellent" ? "next" : "";
    if (advice) reportBodyEl.innerHTML = adviceHTML(advice, cited);
    else if (hasReport) reportBodyEl.innerHTML = formatRichText(data.report_text, cited);
    else if (busy) reportBodyEl.textContent = "";
    else if (!store.caseStarted()) reportBodyEl.textContent = "Beschrijf je casus in de chat om te beginnen. De uitwerking van elke deelstap verschijnt hier.";
    else reportBodyEl.textContent = "Deze deelstap is nog niet uitgewerkt.";
    reportBodyEl.classList.toggle("is-placeholder", !hasReport);
    reportBodyEl.classList.toggle("is-replacing", busy && hasReport);

    const trace = data.retrieval_trace || null;
    const tsText = data.updated_at ? ` · bijgewerkt: ${formatTime(data.updated_at)}` : "";
    reportMetaEl.textContent = trace
      ? `RAG: ${String(trace.algorithm || "-")} · top_k: ${Number(trace.top_k || 0)} · matched_docs: ${Number(
          trace.matched_docs || 0,
        )}${tsText}`
      : "";
    renderReportButton(substep);
  }

  /** The factsheet of the step, made from the reports of its substeps. It
   *  can be made once every substep has a report, and is out of date when a
   *  report changed after it was made. */
  function renderFactsheet(step) {
    const factsheet = store.factsheetOf(step.id);
    const stepSubsteps = substeps.filter((s) => s.step === step);
    const labels = (list) => SUBSTEP_LIST.format(list.map((s) => s.label));
    const missing = stepSubsteps.filter((s) => !store.substepDone(s.id));
    const changedAfter = factsheet ? stepSubsteps.filter((s) => new Date(store.substepResult(s.id).updated_at) > new Date(factsheet.created_at)) : [];
    const busy = state.factsheetUnderWay === step.id;
    const missingText = missing.length ? `Werk eerst deelstap ${labels(missing)} uit.` : "";
    reportStatusEl.textContent = missingText;
    staleEl.hidden = !changedAfter.length;
    staleEl.textContent = `Deelstap ${labels(changedAfter)} ${changedAfter.length > 1 ? "zijn" : "is"} gewijzigd na deze factsheet. Maak de factsheet opnieuw.`;

    reportBusyEl.hidden = !busy;
    reportBusyEl.innerHTML = busy
      ? `<span class="gc-bk-typing-dots" aria-hidden="true"><span></span><span></span><span></span></span>
         <strong>De factsheet van stap ${step.nr} wordt gemaakt</strong>`
      : "";

    if (factsheet) reportBodyEl.innerHTML = formatRichText(factsheet.text, store.citationsOf(factsheet.text));
    else reportBodyEl.textContent = busy ? "" : "Van deze stap is nog geen factsheet gemaakt.";
    reportBodyEl.classList.toggle("is-placeholder", !factsheet);
    reportBodyEl.classList.toggle("is-replacing", busy && Boolean(factsheet));
    reportMetaEl.textContent = factsheet ? `Factsheet gemaakt: ${formatTime(factsheet.created_at)}` : "";

    if (busy) factsheetBtn.innerHTML = '<span class="gc-bk-spinner" aria-hidden="true"></span>Bezig met maken…';
    else factsheetBtn.textContent = factsheet ? "Factsheet opnieuw maken" : "Maak factsheet";
    factsheetBtn.classList.toggle("is-working", busy);
    const reportBusy = Boolean(state.asking) && state.askingReport;
    factsheetBtn.setAttribute("aria-disabled", String(Boolean(missing.length || state.factsheetUnderWay || reportBusy)));
    factsheetBtn.dataset.tip = missingText || (reportBusy ? "Wacht tot de uitwerking klaar is." : "");
  }

  async function makeStepFactsheet() {
    if (factsheetBtn.getAttribute("aria-disabled") === "true") return;
    const step = store.activeStep();
    const caseId = state.conversationId;
    // The user may open another case while the factsheet is being made.
    const session = state.session;
    store.setFactsheetUnderWay(step.id);
    try {
      await makeFactsheet(caseId, step.id);
      if (session === state.session) await refreshState(caseId);
    } catch (err) {
      if (session === state.session) showError(`De factsheet is niet gemaakt: ${String(err?.message || err)}`);
    } finally {
      if (session === state.session) store.setFactsheetUnderWay("");
    }
  }

  /** The line above the buttons: blocks for the level, the level and what
   *  to do next. New information about the substep, or a report being
   *  written, goes before what the level says. */
  function progressHTML(level, behind, busy) {
    const blocks = [1, 2, 3].map((n) => `<i class="${n <= level.filled ? "is-filled" : ""}"></i>`).join("");
    const label = behind ? "Nieuwe informatie" : level.label;
    const hint = busy
      ? "De uitwerking wordt bijgewerkt"
      : behind
        ? "Werk deze deelstap opnieuw uit om verder te gaan"
        : level.hint;
    return `<span class="gc-bk-progress-blocks" aria-hidden="true">${blocks}</span><strong>${label}</strong><span>${hint}</span>`;
  }

  /** The button says what it does. It asks for the report of this substep
   *  when there is none yet, and otherwise moves on to the next substep and
   *  asks for that report. The button waits while a request is under way,
   *  until the user has written something, because a report is made
   *  from the conversation, and while a report is behind on new
   *  information: that substep is worked out again first. */
  function renderReportButton(substep) {
    const isLast = state.activeSubstep >= substeps.length - 1;
    const done = store.substepDone(substep.id);
    // The button that was clicked shows that the report is being written:
    // the one on the left when this substep, which already has a report,
    // is worked out again, and otherwise the one on the right.
    const working = Boolean(state.asking) && state.askingReport;
    const redoing = working && done && store.reportUnderWay(substep.id);
    const busyHTML = '<span class="gc-bk-spinner" aria-hidden="true"></span>Bezig met uitwerken…';
    if (working && !redoing) reportBtn.innerHTML = busyHTML;
    else reportBtn.textContent = done ? "Volgende deelstap uitwerken" : "Deze deelstap uitwerken";
    if (redoing) redoBtn.innerHTML = busyHTML;
    else redoBtn.textContent = "Opnieuw uitwerken";
    reportBtn.classList.toggle("is-working", working && !redoing);
    redoBtn.classList.toggle("is-working", redoing);
    // Blocked, the button stays a button the pointer and the keyboard reach, so its tooltip can say why.
    const behind = store.behindSubsteps();
    reportBtn.setAttribute("aria-disabled", Boolean(state.asking) || !store.caseStarted() || (done && isLast) || behind.length > 0);
    reportBtn.dataset.tip = behind.length
      ? `${done && !store.substepResult(substep.id).behind ? "Deze deelstap is uitgewerkt. " : ""}Werk eerst deelstap ${SUBSTEP_LIST.format(behind.map((s) => s.label))} opnieuw uit; daarna kun je verder.`
      : "";
    redoBtn.hidden = !done;
    redoBtn.disabled = Boolean(state.asking);
  }

  function requestReportForThisOrNext() {
    if (reportBtn.getAttribute("aria-disabled") === "true") return;
    if (store.substepDone(store.activeSubstep().id)) {
      if (state.activeSubstep >= substeps.length - 1) return;
      store.setActiveSubstep(state.activeSubstep + 1);
    }
    const substep = store.activeSubstep();
    if (!store.substepDone(substep.id)) requestReport(substep);
  }

  stepInfoBtn.addEventListener("click", () => openStepInfo(store.activeStep()));

  // The report and its sources are redrawn as a whole, so each has one
  // click listener on the element around the buttons.

  /** The citation of the number of a citation that `e` happened on, if
   *  it happened on one, with that number and the citations of the report. */
  function citationAt(e) {
    const ref = e.target.closest(".gc-bk-ref");
    const cited = reportCitations();
    const citation = ref && cited.find((candidate) => candidate.number === Number(ref.getAttribute("data-citation")));
    return citation ? { ref, citation, cited } : null;
  }

  // The card of a citation shows while the pointer or the keyboard focus
  // is on the number of the citation.
  function showCitationCard(e) {
    const at = citationAt(e);
    if (at) showTip(at.ref, citationCardHTML(at.citation));
  }
  reportBodyEl.addEventListener("mouseover", showCitationCard);
  reportBodyEl.addEventListener("focusin", showCitationCard);
  reportBodyEl.addEventListener("mouseout", hideTip);
  reportBodyEl.addEventListener("focusout", hideTip);

  // A click on the number of a citation shows that citation in its document.
  reportBodyEl.addEventListener("click", (e) => {
    const at = citationAt(e);
    if (!at) return;
    hideTip();
    openCitation(at.citation, state.conversationId, sourceOfCitation(at.citation, at.cited));
  });

  // A click on a source under the report shows that document.
  reportSourcesEl.addEventListener("click", (e) => {
    const documentId = e.target.closest(".gc-bk-citation-btn")?.getAttribute("data-doc-id");
    const source = reportSources().find((candidate) => candidate.id === documentId);
    if (source) openSourceDocument(source, state.conversationId);
  });

  prevBtn.addEventListener("click", () => store.setActiveSubstep(state.activeSubstep - 1));
  nextBtn.addEventListener("click", () => store.setActiveSubstep(state.activeSubstep + 1));
  reportBtn.addEventListener("click", requestReportForThisOrNext);
  factsheetBtn.addEventListener("click", makeStepFactsheet);
  viewEl.addEventListener("click", (e) => {
    const view = e.target.closest("button")?.dataset.view;
    if (view) store.setCardView(view);
  });
  redoBtn.addEventListener("click", () => requestReport(store.activeSubstep()));

  store.subscribe("steps", renderStepCard);
  // The conversation decides whether the report shown is behind on it.
  store.subscribe("chat", renderStepCard);
}
