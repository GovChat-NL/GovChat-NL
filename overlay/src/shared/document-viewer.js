// The document viewer: shows a PDF, either in a panel over the page, like
// Quick Look on a Mac, or inside an element of the page. PDF.js
// (vendor/pdfjs) draws the document and finds the quote; this file only
// builds what is around it. Any page can use it: it loads PDF.js and its
// own stylesheet the first time it shows a document.

import { escapeAttr, escapeHTML } from "./html.js";

const PDFJS = new URL("../vendor/pdfjs/", import.meta.url);

function addStylesheet(href) {
  return new Promise((resolve, reject) => {
    document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href, onload: resolve, onerror: reject }));
  });
}

/** The stylesheet of PDF.js, for use inside a shadow root. It has rules
 *  for the whole page and for class names a page may use itself, like
 *  .sidebar, so it never goes on the page. What it sets on :root, it sets
 *  on the element of the shadow root, and its images get their full
 *  address, because here they are not looked up next to the stylesheet. */
async function pdfjsStyles() {
  const css = await (await fetch(new URL("web/pdf_viewer.css", PDFJS))).text();
  const styles = new CSSStyleSheet();
  styles.replaceSync(css.replaceAll(":root", ":host").replaceAll(/url\((["']?)images\//g, `url($1${new URL("web/images/", PDFJS)}`));
  return styles;
}

let pdfjs = null;

/** PDF.js and the stylesheets, loaded once. */
function loadPdfjs() {
  pdfjs ??= (async () => {
    const [lib, styles] = await Promise.all([
      import(new URL("build/pdf.min.js", PDFJS)),
      pdfjsStyles(),
      addStylesheet(new URL("document-viewer.css", import.meta.url)),
    ]);
    lib.GlobalWorkerOptions.workerSrc = new URL("build/pdf.worker.min.js", PDFJS).href;
    // The viewer parts read PDF.js from globalThis.pdfjsLib, so they load after it.
    return { lib, styles, ...(await import(new URL("web/pdf_viewer.js", PDFJS))) };
  })();
  return pdfjs;
}

/** Draws `pdf` in `element`, which is on the page. With `quote` the viewer
 *  finds that text, scrolls to it and highlights it; `page` is where it
 *  starts to look. */
function draw(element, pdf, { page, quote }, { styles, EventBus, PDFLinkService, PDFFindController, PDFViewer }) {
  element.classList.add("gc-doc-viewer-body");
  // In a shadow root, so the styles of PDF.js stay inside it. PDF.js needs
  // the element that scrolls the pages to be positioned absolutely.
  const root = element.shadowRoot || element.attachShadow({ mode: "open" });
  root.adoptedStyleSheets = [styles];
  root.innerHTML = '<div style="position: absolute; inset: 0; overflow: auto"><div class="pdfViewer"></div></div>';

  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  const findController = new PDFFindController({ eventBus, linkService });
  const viewer = new PDFViewer({ container: root.firstElementChild, eventBus, linkService, findController });
  linkService.setViewer(viewer);

  // A page is as wide as the element, also after the element changes size.
  const fitWidth = () => {
    viewer.currentScaleValue = "page-width";
  };
  eventBus.on("pagesinit", () => {
    fitWidth();
    viewer.currentPageNumber = page;
    if (quote) eventBus.dispatch("find", { type: "", query: quote, phraseSearch: true });
  });
  new ResizeObserver(fitWidth).observe(element);
  viewer.setDocument(pdf);
  linkService.setDocument(pdf);
}

/**
 * Opens the PDF at `url` in a panel over the page. With `quote` the viewer
 * finds that text, scrolls to it and highlights it; `page` is where it
 * starts to look. `filename` is the title, and the name of the file the
 * user downloads.
 *
 * Rejects when the document cannot be loaded. Nothing is shown then, so the
 * caller can show something else.
 */
export async function openDocumentViewer({ url, filename, page = 1, quote = "" }) {
  const parts = await loadPdfjs();
  const loading = parts.lib.getDocument({ url });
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
      <div></div>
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

  draw(backdrop.querySelector(".gc-doc-viewer-panel").lastElementChild, pdf, { page, quote }, parts);
}

// The documents shown inside an element of the page: for every such
// element, what loads its document.
const shown = new Map();

/**
 * Shows the PDF at `url` inside `element`, with `page` and `quote` as
 * openDocumentViewer takes them. `element` needs a height of its own; the
 * document fills it.
 *
 * Rejects when the document cannot be loaded; `element` is not touched
 * then. A document is freed once its element is no longer on the page.
 */
export async function showDocument(element, { url, page = 1, quote = "" }) {
  const parts = await loadPdfjs();
  for (const [shownIn, loading] of shown) {
    if (shownIn.isConnected && shownIn !== element) continue;
    loading.destroy();
    shown.delete(shownIn);
  }

  const loading = parts.lib.getDocument({ url });
  const pdf = await loading.promise;
  shown.set(element, loading);
  // The page may have been drawn again while the document loaded.
  if (element.isConnected) draw(element, pdf, { page, quote }, parts);
}
