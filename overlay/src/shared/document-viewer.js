// The document viewer: shows a PDF in a panel over the page, like Quick
// Look on a Mac. PDF.js (vendor/pdfjs) draws the document and finds the
// quote; this file only builds the panel around it. Any page can use it:
// it loads PDF.js and its own stylesheet the first time it opens.

import { escapeAttr, escapeHTML } from "./html.js";

const PDFJS = new URL("../vendor/pdfjs/", import.meta.url);

function addStylesheet(href) {
  return new Promise((resolve, reject) => {
    document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href, onload: resolve, onerror: reject }));
  });
}

let pdfjs = null;

/** PDF.js and the stylesheets, loaded once. */
function loadPdfjs() {
  pdfjs ??= (async () => {
    const [lib] = await Promise.all([
      import(new URL("build/pdf.min.js", PDFJS)),
      addStylesheet(new URL("web/pdf_viewer.css", PDFJS)),
      addStylesheet(new URL("document-viewer.css", import.meta.url)),
    ]);
    lib.GlobalWorkerOptions.workerSrc = new URL("build/pdf.worker.min.js", PDFJS).href;
    // The viewer parts read PDF.js from globalThis.pdfjsLib, so they load after it.
    return { lib, ...(await import(new URL("web/pdf_viewer.js", PDFJS))) };
  })();
  return pdfjs;
}

/**
 * Opens the PDF at `url` in the viewer. With `quote` the viewer finds that
 * text, scrolls to it and highlights it; `page` is where it starts to look.
 * `filename` is the title, and the name of the file the user downloads.
 *
 * Rejects when the document cannot be loaded. Nothing is shown then, so the
 * caller can show something else.
 */
export async function openDocumentViewer({ url, filename, page = 1, quote = "" }) {
  const { lib, EventBus, PDFLinkService, PDFFindController, PDFViewer } = await loadPdfjs();
  const loading = lib.getDocument({ url });
  const pdf = await loading.promise;

  const backdrop = document.createElement("div");
  backdrop.className = "gc-doc-viewer";
  backdrop.innerHTML = `
    <div class="gc-doc-viewer-panel" role="dialog" aria-modal="true" aria-label="${escapeAttr(filename)}">
      <div class="gc-doc-viewer-bar">
        <button type="button" class="gc-doc-viewer-close" aria-label="Sluiten">✕</button>
        <div class="gc-doc-viewer-title">${escapeHTML(filename)}</div>
        <a class="gc-doc-viewer-download" href="${escapeAttr(url)}" download="${escapeAttr(filename)}">Downloaden</a>
      </div>
      <div class="gc-doc-viewer-body"><div class="gc-doc-viewer-pages"><div class="pdfViewer"></div></div></div>
    </div>`;
  document.body.append(backdrop);

  // Closes with Escape, the close button or a click next to the panel, and
  // gives the focus back to what opened it.
  const previousFocus = document.activeElement;
  const closeButton = backdrop.querySelector(".gc-doc-viewer-close");
  const close = () => {
    document.removeEventListener("keydown", onKeyDown);
    backdrop.remove();
    loading.destroy();
    previousFocus?.focus?.();
  };
  const onKeyDown = (e) => {
    if (e.key === "Escape") close();
  };
  document.addEventListener("keydown", onKeyDown);
  closeButton.addEventListener("click", close);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) close();
  });
  closeButton.focus();

  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({ container: backdrop.querySelector(".gc-doc-viewer-pages"), eventBus, linkService, findController });
  linkService.setViewer(viewer);

  eventBus.on("pagesinit", () => {
    viewer.currentScaleValue = "page-width";
    viewer.currentPageNumber = page;
    if (quote) eventBus.dispatch("find", { type: "", query: quote, phraseSearch: true });
  });
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);
}
