// The pop-ups of the Beleidskompas screen: a citation in its document, the
// preview of a source, the explanation of a step and the general feedback
// form.

import { openDocumentViewer } from "../../shared/document-viewer.js";
import { escapeAttr, escapeHTML } from "../../shared/html.js";
import { passageHTML, placeInDocument } from "./format/citations.js";
import { instrumentDescriptionHTML } from "./format/instrument-description.js";
import { caseDocumentFileUrl, fetchInstrument, fetchOwnEmail, sendBeleidskompasGeneralFeedback } from "./beleidskompas-api.js";

/** Shows a citation of case `caseId` in its document: the document viewer
 *  opens the document on the quote. `source` is the source of the citation. */
export function openCitation(citation, caseId, source) {
  openSourceDocument(source, caseId, placeInDocument(citation));
}

/** Shows the document of a source of case `caseId` in the document viewer.
 *  `place` is where the viewer opens it, as placeInDocument gives it;
 *  without it the document opens at the start. When the document cannot be
 *  shown, because it is not a PDF or no longer there, the source is shown
 *  as openSourcePreview shows it. */
export function openSourceDocument(source, caseId, place) {
  const url = caseDocumentFileUrl(caseId, source.id);
  openDocumentViewer({ url, filename: source.filename, ...place }).catch(() => openSourcePreview(source));
}

/** Shows the passages of a source: what the assistant used from the
 *  document, with the piece it used marked. */
export function openSourcePreview(source) {
  const existing = document.getElementById("gc-bk-doc-preview");
  if (existing) existing.remove();

  const passages = source.passages.map((passage) => {
    // Above the passage: the number of the citation, the heading, and at
    // the right edge the page.
    const numberHTML = `<span class="gc-bk-doc-number">${passage.number}</span>`;
    const headingHTML = `<span class="gc-bk-doc-heading">${escapeHTML(passage.heading || "")}</span>`;
    const locationHTML = `<span class="gc-bk-doc-location">${escapeHTML(passage.location || "")}</span>`;
    const placeHTML = `<div class="gc-bk-doc-place">${numberHTML}${headingHTML}${locationHTML}</div>`;
    return `<div class="gc-bk-doc-cited">${placeHTML}<p class="gc-bk-doc-passage">${passageHTML(passage)}</p></div>`;
  });

  const modal = document.createElement("div");
  modal.id = "gc-bk-doc-preview";
  modal.className = "gc-bk-doc-modal";
  modal.innerHTML = `
    <div class="gc-bk-doc-dialog" role="dialog" aria-modal="true" aria-label="Bron">
      <div class="gc-bk-doc-head">
        <div>
          <div class="gc-bk-doc-title">${escapeHTML(source.filename)}</div>
          <div class="gc-bk-doc-meta">Wat de assistent uit dit document heeft gebruikt</div>
        </div>
        <button type="button" class="gc-bk-doc-close" aria-label="Sluiten">✕</button>
      </div>
      <div class="gc-bk-doc-body is-rich">${passages.join("") || "<p>Geen passages bij deze bron.</p>"}</div>
    </div>`;
  document.body.appendChild(modal);
  wireModal(modal);
}

/** The explanation of a step (info, check questions, deeper questions).
 *  Reuses the modal layout of the source preview. */
export function openStepInfo(step) {
  if (!step) return;
  const existing = document.getElementById("gc-bk-doc-preview");
  if (existing) existing.remove();

  const list = (items) =>
    Array.isArray(items) && items.length
      ? `<ul>${items.map((i) => `<li>${escapeHTML(i)}</li>`).join("")}</ul>`
      : "<p>-</p>";

  const modal = document.createElement("div");
  modal.id = "gc-bk-doc-preview";
  modal.className = "gc-bk-doc-modal";
  modal.innerHTML = `
    <div class="gc-bk-doc-dialog" role="dialog" aria-modal="true" aria-label="Toelichting bij de stap">
      <div class="gc-bk-doc-head">
        <div>
          <div class="gc-bk-doc-title">Stap ${escapeHTML(String(step.nr))} · ${escapeHTML(step.title)}</div>
          <div class="gc-bk-doc-meta">${escapeHTML(step.short || "")}</div>
        </div>
        <button type="button" class="gc-bk-doc-close" aria-label="Sluiten">✕</button>
      </div>
      <div class="gc-bk-doc-body is-rich">
        ${step.info === step.short ? "" : `<h5>Waar gaat deze stap over?</h5>
        <p>${escapeHTML(step.info || "-")}</p>`}
        <h5>Checkvragen</h5>
        ${list(step.help)}
        <h5>Diepere vragen</h5>
        ${list(step.deep)}
      </div>
    </div>`;
  document.body.appendChild(modal);
  wireModal(modal);
}

/** The description of instrument `id` from the Instrumentenkoffer, as it is
 *  stored now. `name` is its name on the card, the title until the
 *  description is there. Reuses the modal layout of the source preview, as
 *  wide as the document viewer. */
export async function openInstrument(id, name) {
  document.getElementById("gc-bk-doc-preview")?.remove();

  const modal = document.createElement("div");
  modal.id = "gc-bk-doc-preview";
  modal.className = "gc-bk-doc-modal";
  modal.innerHTML = `
    <div class="gc-bk-doc-dialog gc-bk-instrument" role="dialog" aria-modal="true" aria-label="${escapeAttr(name)}">
      <div class="gc-bk-doc-head">
        <div>
          <div class="gc-bk-doc-title">${escapeHTML(name)}</div>
          <div class="gc-bk-doc-meta"></div>
        </div>
        <button type="button" class="gc-bk-doc-close" aria-label="Sluiten">✕</button>
      </div>
      <div class="gc-bk-doc-body is-rich"><p>Beschrijving laden…</p></div>
    </div>`;
  document.body.appendChild(modal);
  wireModal(modal);

  const body = modal.querySelector(".gc-bk-doc-body");
  try {
    const instrument = await fetchInstrument(id);
    modal.querySelector(".gc-bk-doc-title").textContent = instrument.name;
    modal.querySelector(".gc-bk-doc-meta").textContent = instrument.category || "";
    body.innerHTML = instrumentDescriptionHTML(instrument.sections);
  } catch (err) {
    body.innerHTML = `<p>${escapeHTML(err.message)}</p>`;
  }
}

/** The general feedback form: free text about Beleidskompas as a whole,
 *  with what it is about (general, the process or the app), sent with the
 *  user's e-mail address (which the form says). */
export function openGeneralFeedback() {
  document.getElementById("gc-bk-doc-preview")?.remove();

  const modal = document.createElement("div");
  modal.id = "gc-bk-doc-preview";
  modal.className = "gc-bk-doc-modal";
  modal.innerHTML = `
    <div class="gc-bk-doc-dialog" role="dialog" aria-modal="true" aria-label="Feedback geven">
      <div class="gc-bk-doc-head">
        <div>
          <div class="gc-bk-doc-title">Feedback over Beleidskompas</div>
          <div class="gc-bk-doc-meta">Een fout gevonden of een idee om Beleidskompas te verbeteren? Laat het weten.</div>
        </div>
        <button type="button" class="gc-bk-doc-close" aria-label="Sluiten">✕</button>
      </div>
      <form class="gc-bk-doc-body gc-bk-general-feedback">
        <fieldset class="gc-bk-feedback-category">
          <legend>Waar gaat je feedback over?</legend>
          <label><input type="radio" name="category" value="generic" checked /> Algemeen</label>
          <label><input type="radio" name="category" value="process" /> Proces</label>
          <label><input type="radio" name="category" value="app" /> App</label>
        </fieldset>
        <textarea class="gc-bk-feedback-comment" rows="6" maxlength="2000" required aria-label="Je feedback" placeholder="Je feedback"></textarea>
        <p data-note>Je e-mailadres wordt meegestuurd, zodat een beheerder per e-mail kan reageren.</p>
        <p data-status role="status" hidden></p>
        <div class="gc-bk-general-feedback-actions">
          <button type="button" class="gc-mini-nav-btn" data-cancel>Annuleren</button>
          <button type="submit" class="gc-bk-feedback-send">Versturen</button>
        </div>
      </form>
    </div>`;
  document.body.appendChild(modal);
  wireModal(modal);

  const form = modal.querySelector("form");
  const textarea = form.querySelector("textarea");
  const note = form.querySelector("[data-note]");
  const status = form.querySelector("[data-status]");
  const send = form.querySelector('[type="submit"]');
  textarea.focus();

  // If the address cannot be read, the form still works: the server decides.
  fetchOwnEmail()
    .then((email) => {
      note.textContent = `Je e-mailadres (${email}) wordt meegestuurd, zodat een beheerder per e-mail kan reageren.`;
    })
    .catch(() => {});

  form.querySelector("[data-cancel]").addEventListener("click", () => modal.querySelector(".gc-bk-doc-close").click());
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = textarea.value.trim();
    if (!text) return;
    send.disabled = true;
    status.hidden = true;
    try {
      await sendBeleidskompasGeneralFeedback(text, new FormData(form).get("category"));
      form.innerHTML = "<p>Bedankt, je feedback is verstuurd.</p>";
    } catch (err) {
      status.textContent = `Versturen mislukt (${String(err?.message || err)}), probeer opnieuw.`;
      status.hidden = false;
      send.disabled = false;
    }
  });
}

/** A modal closes with Escape, takes the focus when it opens and gives it
 *  back to the element that opened it. */
function wireModal(modal) {
  const previousFocus = document.activeElement;
  const close = () => {
    document.removeEventListener("keydown", onKeyDown);
    modal.remove();
    if (previousFocus && typeof previousFocus.focus === "function") previousFocus.focus();
  };
  const onKeyDown = (e) => {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };
  document.addEventListener("keydown", onKeyDown);
  modal.querySelector(".gc-bk-doc-close")?.addEventListener("click", close);
  modal.addEventListener("click", (e) => {
    if (e.target === modal) close();
  });
  modal.querySelector(".gc-bk-doc-close")?.focus();
}
