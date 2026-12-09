// The step card on the right. It shows the title and the report of the
// active substep, or its factsheet (the short version of the report, by
// the switch above it), its sources, the arrows to browse the substeps and the
// buttons that ask for a report (for the first time, or again after the
// conversation about it). Browsing never asks for anything, only the
// buttons do. Redraws itself when the active substep, a report, the chat or
// the request under way changes.

import { escapeHTML } from "../../../shared/html.js";
import { requireElement } from "../../../shared/dom.js";
import { parseAdvice, verdictClass } from "../format/advice.js";
import { citationCardHTML, sourceButtonHTML, sourceOfCitation, sourcesOf } from "../format/citations.js";
import { formatTime } from "../format/dates.js";
import { progressIconHTML, progressLevel } from "../format/progress.js";
import { formatRichText } from "../format/rich-text.js";
import { caseExportUrl } from "../beleidskompas-api.js";
import { openCitation, openSourceDocument, openStepInfo } from "../popups.js";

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
          ? `<span class="gc-bk-verdict ${s.level.look}">${progressIconHTML(s.level)}${s.level.label}</span>`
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

export function setupStepCard(store, { requestReport, requestCoherence }) {
  const { state, substeps } = store;
  const stepInfoBtn = requireElement("gc-bk-step-info");
  const formTitleEl = requireElement("gc-bk-form-title");
  const progressEl = requireElement("gc-bk-progress");
  const prevBtn = requireElement("gc-bk-prev");
  const nextBtn = requireElement("gc-bk-next");
  const reportBtn = requireElement("gc-bk-request-report");
  const redoBtn = requireElement("gc-bk-redo");
  const staleEl = requireElement("gc-bk-report-stale");
  const reportStatusEl = requireElement("gc-bk-report-status");
  const reportBusyEl = requireElement("gc-bk-report-busy");
  const reportBodyEl = requireElement("gc-bk-report-body");
  const reportMetaEl = requireElement("gc-bk-report-meta");
  const reportSourcesEl = requireElement("gc-bk-report-sources");
  const exportEl = requireElement("gc-bk-export");
  const exportLabelEl = requireElement("gc-bk-export-label");
  const exportLinks = { docx: requireElement("gc-bk-export-docx"), pdf: requireElement("gc-bk-export-pdf") };
  const viewButtons = { report: requireElement("gc-bk-view-report"), factsheet: requireElement("gc-bk-view-factsheet") };

  // Which text of the active substep the card shows: its report or its factsheet.
  let view = "report";

  /** The text of the active substep that the card shows. */
  function shownText() {
    const data = store.substepResult(store.activeSubstep().id);
    return String((view === "factsheet" ? data.factsheet_text : data.report_text) || "").trim();
  }

  /** The sources under the text the card shows: the documents its markers
   *  cite. */
  function reportSources() {
    return sourcesOf(reportCitations());
  }

  /** The citations of the text the card shows, in the order of its
   *  markers. */
  function reportCitations() {
    return store.citationsOf(shownText());
  }

  function renderStepCard() {
    const substep = store.activeSubstep();
    const step = substep.step;
    const data = store.substepResult(substep.id);
    const text = shownText();
    const cited = store.citationsOf(text);
    for (const [name, button] of Object.entries(viewButtons)) button.setAttribute("aria-pressed", String(name === view));
    formTitleEl.textContent = `Stap ${step.nr} · ${step.title} · ${substep.label} ${substep.title}`;
    reportStatusEl.textContent = data.report_text ? `Uitwerking beschikbaar voor deelstap ${substep.label}.` : "";
    staleEl.hidden = !store.talkedSinceReport(substep.id);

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
    if (level) {
      progressEl.innerHTML = `${progressIconHTML(level)}${level.label}`;
      progressEl.title = level.hint;
      progressEl.className = `gc-bk-verdict ${level.look}`;
    }
    const shown = view === "report" ? advice : parseAdvice(text);
    if (shown) reportBodyEl.innerHTML = adviceHTML(shown, cited);
    else if (text) reportBodyEl.innerHTML = formatRichText(text, cited);
    else if (busy) reportBodyEl.textContent = "";
    else if (!store.caseStarted()) reportBodyEl.textContent = "Beschrijf je casus in de chat om te beginnen. De uitwerking van elke deelstap verschijnt hier.";
    else if (hasReport) reportBodyEl.textContent = "Van deze deelstap is nog geen factsheet gemaakt. Werk de deelstap opnieuw uit om die te maken.";
    else reportBodyEl.textContent = "Deze deelstap is nog niet uitgewerkt.";
    reportBodyEl.classList.toggle("is-placeholder", !text);
    reportBodyEl.classList.toggle("is-replacing", busy && Boolean(text));

    const trace = data.retrieval_trace || null;
    const tsText = data.updated_at ? ` · bijgewerkt: ${formatTime(data.updated_at)}` : "";
    reportMetaEl.textContent = trace
      ? `RAG: ${String(trace.algorithm || "-")} · top_k: ${Number(trace.top_k || 0)} · matched_docs: ${Number(
          trace.matched_docs || 0,
        )}${tsText}`
      : "";
    reportSourcesEl.innerHTML = reportSources().map(sourceButtonHTML).join("");

    // Once every substep has a report, the complete Rapport or Factsheet
    // (by the switch) can be downloaded.
    exportEl.hidden = !allDone();
    const document = view === "factsheet" ? "factsheet" : "rapport";
    exportLabelEl.textContent = view === "factsheet" ? "Complete factsheet downloaden:" : "Compleet rapport downloaden:";
    for (const [format, link] of Object.entries(exportLinks)) link.href = caseExportUrl(state.conversationId || "", document, format);

    prevBtn.disabled = state.activeSubstep <= 0;
    nextBtn.disabled = state.activeSubstep >= substeps.length - 1;
    renderReportButton(substep);
  }

  /** Whether every substep has a report. */
  function allDone() {
    return substeps.every((s) => store.substepDone(s.id));
  }

  /** The button says what it does. It asks for the report of this substep
   *  when there is none yet, and otherwise moves on to the next substep and
   *  asks for that report. After the last substep, once every substep has a
   *  report, it sends the chat message that asks to check the whole report. The button waits while a request is under way,
   *  and until the user has written something, because a report is made
   *  from the conversation. */
  function renderReportButton(substep) {
    const isLast = state.activeSubstep >= substeps.length - 1;
    const done = store.substepDone(substep.id);
    const working = Boolean(state.asking) && state.askingReport;
    const check = isLast && allDone();
    if (working) reportBtn.innerHTML = '<span class="gc-bk-spinner" aria-hidden="true"></span>Bezig met uitwerken…';
    else reportBtn.textContent = check ? "Samenhang controleren" : done ? "Volgende deelstap uitwerken" : "Deze deelstap uitwerken";
    reportBtn.classList.toggle("is-working", working);
    reportBtn.disabled = Boolean(state.asking) || !store.caseStarted() || (done && isLast && !check);
    redoBtn.hidden = !done;
    redoBtn.disabled = Boolean(state.asking);
  }

  function requestReportForThisOrNext() {
    if (store.substepDone(store.activeSubstep().id)) {
      if (state.activeSubstep >= substeps.length - 1) {
        if (allDone()) requestCoherence(store.activeSubstep());
        return;
      }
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
  // is on the number of the citation: above the number, or under it when
  // there is no room above, and within the window.
  const cardEl = document.createElement("div");
  cardEl.className = "gc-bk-ref-card";
  cardEl.hidden = true;
  document.body.append(cardEl);

  function showCitationCard(e) {
    const at = citationAt(e);
    if (!at) return;
    cardEl.innerHTML = citationCardHTML(at.citation);
    cardEl.hidden = false;

    const EDGE = 8;
    const number = at.ref.getBoundingClientRect();
    const left = number.left + number.width / 2 - cardEl.offsetWidth / 2;
    const above = number.top - cardEl.offsetHeight - EDGE;
    cardEl.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - cardEl.offsetWidth - EDGE))}px`;
    cardEl.style.top = `${above >= EDGE ? above : number.bottom + EDGE}px`;
  }
  function hideCitationCard() {
    cardEl.hidden = true;
  }
  reportBodyEl.addEventListener("mouseover", showCitationCard);
  reportBodyEl.addEventListener("focusin", showCitationCard);
  reportBodyEl.addEventListener("mouseout", hideCitationCard);
  reportBodyEl.addEventListener("focusout", hideCitationCard);

  // A click on the number of a citation shows that citation in its document.
  reportBodyEl.addEventListener("click", (e) => {
    const at = citationAt(e);
    if (!at) return;
    hideCitationCard();
    openCitation(at.citation, state.conversationId, sourceOfCitation(at.citation, at.cited));
  });

  // A click on a source under the report shows that document.
  reportSourcesEl.addEventListener("click", (e) => {
    const documentId = e.target.closest(".gc-bk-citation-btn")?.getAttribute("data-doc-id");
    const source = reportSources().find((candidate) => candidate.id === documentId);
    if (source) openSourceDocument(source, state.conversationId);
  });

  for (const [name, button] of Object.entries(viewButtons)) {
    button.addEventListener("click", () => {
      view = name;
      renderStepCard();
    });
  }

  prevBtn.addEventListener("click", () => store.setActiveSubstep(state.activeSubstep - 1));
  nextBtn.addEventListener("click", () => store.setActiveSubstep(state.activeSubstep + 1));
  reportBtn.addEventListener("click", requestReportForThisOrNext);
  redoBtn.addEventListener("click", () => requestReport(store.activeSubstep()));

  store.subscribe("steps", renderStepCard);
  // The conversation decides whether the report shown is behind on it.
  store.subscribe("chat", renderStepCard);
}
