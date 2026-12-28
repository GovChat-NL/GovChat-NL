import { caseExportUrl } from "../beleidskompas-api.js";

export function setupCaseExport(root, state, fixedKind) {
  const toggle = root.querySelector("button");
  const form = root.querySelector("form");
  const documents = [...form.querySelectorAll("input")];
  const format = form.querySelector("select");
  const download = form.querySelector("button");
  let openCase;
  let openView;

  function close() {
    form.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
  }

  function updateDownload() {
    const selected = documents.filter((input) => input.checked);
    download.disabled = !fixedKind && selected.length === 0;
    download.textContent = selected.length === 2 ? "Downloaden als ZIP" : "Downloaden";
    if (!download.disabled) {
      const kind = fixedKind || (selected.length === 2 ? "both" : selected[0].value);
      form.action = caseExportUrl(state.conversationId, kind, format.value);
    }
  }

  toggle.addEventListener("click", () => {
    if (!form.hidden) return close();
    openCase = state.conversationId;
    openView = state.cardView;
    for (const input of documents) input.checked = input.value === (openView === "factsheet" ? "factsheet" : "rapport");
    format.value = "pdf";
    updateDownload();
    form.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
  });
  form.addEventListener("change", updateDownload);
  form.addEventListener("submit", (event) => {
    if (download.disabled) return event.preventDefault();
    close();
    toggle.focus();
  });
  root.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !form.hidden) {
      close();
      toggle.focus();
    }
  });
  root.addEventListener("focusout", (event) => {
    if (event.relatedTarget && !root.contains(event.relatedTarget)) close();
  });
  document.addEventListener("click", (event) => {
    if (!form.hidden && !root.contains(event.target)) close();
  });
  return function renderExport() {
    root.hidden = !state.conversationId;
    if (!form.hidden && (state.conversationId !== openCase || (!fixedKind && state.cardView !== openView))) close();
  };
}
