// Clickable sources from the central document library ("kennisbank") in the chat.
//
// The orchestrator cites a library source as a Markdown link whose target is a
// fragment: #kennisbank/<document-id>/<version-id>[/<passage-ordinal>]. LibreChat
// renders that as an ordinary <a>. This module only adds attributes to those
// anchors (the chip look is CSS) and opens a reader panel next to the chat on
// click. The panel lives outside LibreChat's React tree, so LibreChat itself is
// untouched. Where the installation allows it the panel shows the original file:
// a PDF in the browser's own viewer, other types as a download. It always offers
// the extracted text with the cited passage marked, through the authenticated
// preview route. Document text is untrusted data: only ever written with textContent.
import { librechatFetch } from "./librechat-api.js";

const PREFIX = "#kennisbank/";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const LINK = new RegExp(`^#kennisbank/(${UUID})/(${UUID})(?:/(0|[1-9][0-9]{0,3}))?$`);
const PAGE = 10; // passages per request, the most the preview route returns
const MAX_ORDINAL = 2000;

export function parseSourceLink(href) {
  const text = String(href || "");
  const hash = text.indexOf("#");
  const match = hash < 0 ? null : LINK.exec(text.slice(hash));
  if (!match) return null;
  const ordinal = match[3] === undefined ? null : Number(match[3]);
  if (ordinal !== null && ordinal > MAX_ORDINAL) return null;
  return { documentId: match[1], versionId: match[2], ordinal };
}

const KINDS = {
  pdf: { label: "PDF", extensions: ["pdf"] },
  word: { label: "Word", extensions: ["docx", "odt"] },
  sheet: { label: "Excel", extensions: ["xlsx"] },
  slides: { label: "PowerPoint", extensions: ["pptx"] },
  text: { label: "Tekst", extensions: ["txt"] },
};

export function fileKind(filename) {
  const extension = String(filename || "").split(".").pop().toLowerCase();
  return Object.keys(KINDS).find((kind) => KINDS[kind].extensions.includes(extension)) || "document";
}

export function kindLabel(kind) {
  return KINDS[kind]?.label || "Document";
}

const ERRORS = {
  stale_version: "Van dit document is inmiddels een nieuwere versie gepubliceerd. Vraag de assistent om de bron opnieuw op te zoeken.",
  document_not_published: "Dit document is niet meer beschikbaar in de kennisbank.",
  passage_not_found: "Deze passage is niet gevonden in het document.",
  TOOL_DISABLED: "De kennisbank is op dit moment niet beschikbaar in de chat.",
  CONFIG_UNAVAILABLE: "De kennisbank is op dit moment niet beschikbaar in de chat.",
  ORIGINAL_DISABLED: "Het originele bestand is niet beschikbaar. De uitgelezen tekst kun je wel lezen.",
  UNAUTHORIZED: "Je bent niet meer aangemeld. Laad de pagina opnieuw en probeer het nog eens.",
};

export function errorMessage(code) {
  return ERRORS[code] || "Het document kon niet worden geopend. Probeer het later opnieuw.";
}

// The offset to request so that the cited passage sits inside the first page
// with a little context before it.
export function firstOffset(ordinal) {
  return Math.max(0, (ordinal ?? 0) - 2);
}

async function fetchPassages(source, offset, limit = PAGE) {
  const params = new URLSearchParams({ version_id: source.versionId, offset: String(offset), limit: String(limit) });
  const response = await librechatFetch(`/govchat-api/document-library/documents/${encodeURIComponent(source.documentId)}/content?${params}`, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || !Array.isArray(data.passages)) {
    const error = new Error("source unavailable");
    error.code = data?.error?.code || (response.status === 401 ? "UNAUTHORIZED" : "");
    throw error;
  }
  return data;
}

async function fetchOriginal(source) {
  const params = new URLSearchParams({ version_id: source.versionId });
  const response = await librechatFetch(`/govchat-api/document-library/documents/${encodeURIComponent(source.documentId)}/original?${params}`, { cache: "no-store" });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const error = new Error("original unavailable");
    error.code = data?.error?.code || (response.status === 401 ? "UNAUTHORIZED" : "");
    throw error;
  }
  const type = String(response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  return { blob: await response.blob(), pdf: type === "application/pdf" };
}

// One small request per document tells the chips which file type they point to.
const descriptions = new Map();
function describe(source) {
  const key = `${source.documentId}/${source.versionId}`;
  if (!descriptions.has(key)) {
    descriptions.set(key, fetchPassages(source, 0, 1)
      .then((data) => ({ title: String(data.title || ""), filename: String(data.filename || "") }))
      .catch(() => null));
  }
  return descriptions.get(key);
}

function decorate(anchor) {
  const href = anchor.getAttribute("href");
  const source = parseSourceLink(href);
  if (!source || anchor.dataset.gcSource === href) return;
  anchor.dataset.gcSource = href;
  anchor.classList.add("gc-source");
  anchor.dataset.gcSourceKind = "document";
  // A fragment link must not open a second copy of the chat in a new tab.
  anchor.removeAttribute("target");
  anchor.setAttribute("role", "button");
  anchor.setAttribute("aria-haspopup", "dialog");
  describe(source).then((info) => {
    if (!info || !anchor.isConnected || anchor.dataset.gcSource !== href) return;
    const kind = fileKind(info.filename);
    anchor.dataset.gcSourceKind = kind;
    anchor.title = `${info.filename || info.title} · ${kindLabel(kind)} uit de kennisbank. Klik om te lezen.`;
  });
}

function decorateAll(root) {
  if (root.nodeType !== 1 && root.nodeType !== 9) return;
  if (root.nodeType === 1 && root.matches?.(`a[href^="${PREFIX}"]`)) decorate(root);
  root.querySelectorAll?.(`a[href^="${PREFIX}"]`).forEach(decorate);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

let panel = null;
let opener = null;
let current = null;

function closePanel() {
  if (!panel) return;
  for (const url of current?.urls || []) URL.revokeObjectURL(url);
  panel.remove();
  panel = null;
  current = null;
  document.documentElement.classList.remove("gc-source-open");
  if (window.location.hash.startsWith(PREFIX)) {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }
  if (opener?.isConnected) opener.focus();
  opener = null;
}

function buildPanel(fallbackTitle) {
  const root = element("aside", "gc-source-panel");
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "false");
  root.setAttribute("aria-labelledby", "gc-source-title");
  const header = element("header", "gc-source-header");
  const icon = element("span", "gc-source-icon");
  icon.dataset.gcSourceKind = "document";
  icon.setAttribute("aria-hidden", "true");
  const heading = element("div", "gc-source-heading");
  const title = element("h2", "gc-source-title", fallbackTitle || "Document uit de kennisbank");
  title.id = "gc-source-title";
  const subtitle = element("p", "gc-source-subtitle", "Kennisbank");
  heading.append(title, subtitle);
  const close = element("button", "gc-source-close");
  close.type = "button";
  close.setAttribute("aria-label", "Document sluiten");
  close.textContent = "×";
  close.addEventListener("click", closePanel);
  const download = element("button", "gc-source-download", "Downloaden");
  download.type = "button";
  download.hidden = true;
  header.append(icon, heading, download, close);
  const tabs = element("div", "gc-source-tabs");
  tabs.setAttribute("role", "tablist");
  tabs.setAttribute("aria-label", "Weergave van het document");
  tabs.hidden = true;
  const tab = (label, controls) => {
    const button = element("button", "gc-source-tab", label);
    button.type = "button";
    button.setAttribute("role", "tab");
    button.setAttribute("aria-controls", controls);
    return button;
  };
  const fileTab = tab("Document", "gc-source-file"), textTab = tab("Uitgelezen tekst", "gc-source-body");
  tabs.append(fileTab, textTab);
  const file = element("div", "gc-source-file");
  file.id = "gc-source-file";
  file.setAttribute("role", "tabpanel");
  file.hidden = true;
  const body = element("div", "gc-source-body");
  body.id = "gc-source-body";
  body.tabIndex = 0;
  const status = element("p", "gc-source-status", "Document laden…");
  status.setAttribute("role", "status");
  const earlier = element("button", "gc-source-more", "Eerdere tekst tonen");
  earlier.type = "button";
  earlier.hidden = true;
  const text = element("div", "gc-source-text");
  const later = element("button", "gc-source-more", "Meer tekst tonen");
  later.type = "button";
  later.hidden = true;
  body.append(status, earlier, text, later);
  const footer = element("footer", "gc-source-footer", "Dit is de uitgelezen tekst van het document. Opmaak, tabellen en paginanummers kunnen afwijken van het origineel.");
  root.append(header, tabs, file, body, footer);
  root.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.stopPropagation(); closePanel(); } });
  return { root, icon, title, subtitle, body, status, earlier, text, later, close, download, tabs, fileTab, textTab, file, footer };
}

function passageNode(passage, cited) {
  const span = element("span", cited ? "gc-source-passage gc-source-cited" : "gc-source-passage", passage.text);
  span.dataset.ordinal = String(passage.ordinal);
  return span;
}

async function openSource(source, { title = "", trigger = null } = {}) {
  closePanel();
  opener = trigger;
  const view = buildPanel(title);
  panel = view.root;
  const state = { source, first: null, next: null, urls: [], original: null };
  current = state;
  document.body.append(view.root);
  document.documentElement.classList.add("gc-source-open");
  view.close.focus();

  const fail = (error) => {
    if (current !== state) return;
    view.status.hidden = false;
    view.status.classList.add("gc-source-error");
    view.status.setAttribute("role", "alert");
    view.status.textContent = errorMessage(error?.code);
  };
  const guarded = (button, task) => button.addEventListener("click", async () => {
    button.disabled = true;
    try { await task(); } catch (error) { fail(error); } finally { button.disabled = false; }
  });

  guarded(view.later, async () => {
    const data = await fetchPassages(source, state.next);
    if (current !== state) return;
    view.text.append(...data.passages.map((passage) => passageNode(passage, false)));
    state.next = data.next_offset;
    view.later.hidden = state.next === null;
  });
  guarded(view.earlier, async () => {
    const offset = Math.max(0, state.first - PAGE);
    const data = await fetchPassages(source, offset, state.first - offset);
    if (current !== state) return;
    const before = view.body.scrollHeight;
    view.text.prepend(...data.passages.map((passage) => passageNode(passage, false)));
    view.body.scrollTop += view.body.scrollHeight - before;
    state.first = offset;
    view.earlier.hidden = state.first === 0;
  });

  const scrollToCited = () => {
    const cited = view.text.querySelector(".gc-source-cited");
    if (cited) view.body.scrollTop = Math.max(0, cited.offsetTop - view.body.offsetTop - 16);
  };
  const show = (which) => {
    const fileView = which === "file";
    view.file.hidden = !fileView;
    view.body.hidden = fileView;
    view.footer.hidden = fileView;
    view.fileTab.setAttribute("aria-selected", String(fileView));
    view.textTab.setAttribute("aria-selected", String(!fileView));
    if (!fileView) scrollToCited();
  };
  view.fileTab.addEventListener("click", () => show("file"));
  view.textTab.addEventListener("click", () => show("text"));
  // The original is fetched once, with the user's session, and shown from memory.
  const original = () => (state.original ||= fetchOriginal(source).then((result) => {
    const url = URL.createObjectURL(result.blob);
    state.urls.push(url);
    return { ...result, url };
  }));
  const offerOriginal = async (data, kind) => {
    view.download.hidden = false;
    view.download.addEventListener("click", async () => {
      view.download.disabled = true;
      try {
        const { url } = await original();
        const anchor = element("a");
        anchor.href = url;
        anchor.download = data.filename || "document";
        anchor.click();
      } catch (error) { fail(error); } finally { view.download.disabled = false; }
    });
    if (kind !== "pdf") return;
    try {
      const result = await original();
      if (current !== state || !result.pdf) return;
      const frame = element("iframe", "gc-source-frame");
      frame.title = data.title || data.filename || "Document";
      frame.src = result.url;
      view.file.append(frame);
      view.root.classList.add("gc-source-wide");
      view.textTab.textContent = source.ordinal === null ? "Uitgelezen tekst" : "Aangehaalde passage";
      view.tabs.hidden = false;
      show("file");
    } catch { /* the extracted text stays available */ }
  };

  try {
    const offset = firstOffset(source.ordinal);
    const data = await fetchPassages(source, offset);
    if (current !== state) return;
    const kind = fileKind(data.filename);
    view.icon.dataset.gcSourceKind = kind;
    if (data.title) view.title.textContent = data.title;
    view.subtitle.textContent = [data.filename, `${kindLabel(kind)} uit de kennisbank`].filter(Boolean).join(" · ");
    view.status.hidden = true;
    view.text.append(...data.passages.map((passage) => passageNode(passage, passage.ordinal === source.ordinal)));
    state.first = offset;
    state.next = data.next_offset;
    view.earlier.hidden = state.first === 0;
    view.later.hidden = state.next === null;
    view.text.querySelector(".gc-source-cited")?.setAttribute("aria-label", "Aangehaalde passage");
    scrollToCited();
    if (data.original === true) await offerOriginal(data, kind);
  } catch (error) {
    fail(error);
  }
}

export function initializeSourceLinks() {
  if (window.__govchatSourceLinks) return;
  window.__govchatSourceLinks = true;
  if (!document.querySelector('link[href*="/govchat-overlay/src/shared/source-links.css"]')) {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/govchat-overlay/src/shared/source-links.css?v=20261215-1";
    document.head.append(css);
  }
  // Capture phase: act before LibreChat's own link handling or the router.
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target instanceof Element ? event.target.closest(`a[href^="${PREFIX}"]`) : null;
    const source = anchor && parseSourceLink(anchor.getAttribute("href"));
    if (!source) return;
    event.preventDefault();
    event.stopPropagation();
    openSource(source, { title: anchor.textContent.trim(), trigger: anchor });
  }, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && panel) closePanel();
    if (event.key === " " && event.target instanceof Element && event.target.matches("a.gc-source")) { event.preventDefault(); event.target.click(); }
  });
  decorateAll(document);
  new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === "attributes") decorateAll(record.target);
      else record.addedNodes.forEach(decorateAll);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
  // A source opened in a new tab (or a reloaded page) shows the same document.
  const initial = parseSourceLink(window.location.hash);
  if (initial) openSource(initial);
}
