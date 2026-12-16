// Referentiecode bij een foutmelding in de chat.
//
// LibreChat toont een fout in het gesprek als een rood blok (role="alert").
// Dit script onthoudt de referentiecode (header X-Request-Id van de proxy) van
// het laatste chatverzoek. Verschijnt kort daarna een foutblok, dan zet het de
// code eronder en meldt het de code aan GovChat Admin, zodat de helpdesk hem
// onder Foutmeldingen terugvindt. Er gaat geen tekst uit het gesprek mee: alleen
// de code, het onderdeel ("chat") en de HTTP-status van het verzoek.
import { REFERENCE_FORMAT, loadReferenceSetting, referenceSentence, reportReference, showsReference } from "./error-reference.js?v=20261216-1";
import { librechatFetch } from "./librechat-api.js";

// Hoe lang na het laatste chatverzoek een nieuw foutblok bij die code hoort.
export const WINDOW_MS = 60_000;
const ERROR_BOX = 'div[role="alert"][class*="error"]';

// Verzoeken die een antwoord in de chat starten of volgen.
export function isChatRequest(method, url) {
  let path;
  try { path = new URL(url, globalThis.location?.href || "http://localhost/").pathname; } catch { return false; }
  if (/^\/api\/agents\/chat\/stream\//.test(path)) return true;
  return String(method || "GET").toUpperCase() === "POST" && /^\/api\/(agents\/chat|ask|edit|assistants\/chat)(\/|$)/.test(path);
}

export function createTracker({ now = () => Date.now() } = {}) {
  let last = { reference: "", status: null, at: 0 };
  return {
    seen(method, url, reference, status) {
      const value = String(reference || "").trim().toLowerCase();
      if (!REFERENCE_FORMAT.test(value) || !isChatRequest(method, url)) return;
      last = { reference: value, status: Number.isInteger(status) ? status : null, at: now() };
    },
    // Een verzoek dat nog loopt of net klaar is, telt als recente activiteit.
    touch(method, url) { if (isChatRequest(method, url) && last.reference) last.at = now(); },
    current() { return last.reference && now() - last.at <= WINDOW_MS ? { ...last } : null; },
  };
}

export function decorate(box, found, report) {
  if (!box || box.querySelector("[data-gc-error-ref]") || !found || !showsReference({ reference: found.reference })) return false;
  const line = box.ownerDocument.createElement("p");
  line.dataset.gcErrorRef = found.reference;
  line.className = "gc-error-ref";
  line.style.cssText = "margin:.5rem 0 0;font-size:.8rem;opacity:.85";
  line.textContent = referenceSentence(found.reference);
  box.append(line);
  report?.(found);
  return true;
}

export function initializeChatErrorReferences(win = globalThis.window) {
  if (!win || win.__gcChatErrorReferences) return;
  win.__gcChatErrorReferences = true;
  loadReferenceSetting(win.fetch.bind(win));
  const tracker = createTracker();
  const reported = new Set();
  const report = found => {
    if (reported.has(found.reference)) return;
    reported.add(found.reference);
    reportReference(librechatFetch, { reference: found.reference, part: "chat", status: found.status });
  };

  const originalFetch = win.fetch;
  win.fetch = async function (input, init) {
    const method = init?.method || (typeof input === "object" && input?.method) || "GET";
    const url = typeof input === "string" || input instanceof URL ? String(input) : input?.url;
    const response = await originalFetch.apply(this, arguments);
    try { tracker.seen(method, url, response.headers.get("x-request-id"), response.status); } catch { /* nooit de chat hinderen */ }
    return response;
  };
  const proto = win.XMLHttpRequest?.prototype;
  if (proto) {
    const open = proto.open;
    proto.open = function (method, url) {
      this.__gcRequest = { method, url: String(url) };
      return open.apply(this, arguments);
    };
    const send = proto.send;
    proto.send = function () {
      const request = this.__gcRequest;
      if (request && isChatRequest(request.method, request.url)) {
        this.addEventListener("readystatechange", () => {
          if (this.readyState === 2) tracker.seen(request.method, request.url, this.getResponseHeader("X-Request-Id"), this.status);
        });
        this.addEventListener("progress", () => tracker.touch(request.method, request.url));
        this.addEventListener("loadend", () => tracker.touch(request.method, request.url));
      }
      return send.apply(this, arguments);
    };
  }

  const scan = root => {
    const boxes = root.matches?.(ERROR_BOX) ? [root] : [...(root.querySelectorAll?.(ERROR_BOX) || [])];
    for (const box of boxes) if (!box.dataset.gcErrorSeen) { box.dataset.gcErrorSeen = "1"; decorate(box, tracker.current(), report); }
  };
  const start = () => {
    // Foutblokken die er al stonden bij het laden horen bij een eerder bezoek: die krijgen geen code.
    win.document.querySelectorAll(ERROR_BOX).forEach(box => { box.dataset.gcErrorSeen = "1"; });
    new win.MutationObserver(records => {
      for (const record of records) for (const node of record.addedNodes) if (node.nodeType === 1) scan(node);
    }).observe(win.document.body, { childList: true, subtree: true });
  };
  if (win.document.body) start(); else win.addEventListener("DOMContentLoaded", start, { once: true });
}
