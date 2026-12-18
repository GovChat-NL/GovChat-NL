// Persoonsgegevens verbergen in de chat (docs/persoonsgegevens-verbergen.md).
//
// Boven het invoerveld staat de schakelaar "Persoonsgegevens verbergen". Staat
// hij aan, dan vraagt de browser vlak voor het versturen aan de detectieservice
// van Anonimiseren waar namen, adressen en nummers staan, vervangt die door
// placeholders zoals [PERSOON_1] en stuurt pas dan het bericht. Wat LibreChat
// daarna toont (het eigen bericht, het antwoord, de titel) krijgt in beeld weer
// de echte waarden, net als wat de gebruiker kopieert.
//
// De koppeling tussen placeholder en waarde staat alleen in het geheugen van
// dit tabblad. Na herladen staan in oudere berichten dus de placeholders.
// De schakelaar verschijnt alleen als de beheerder de functie aanzet
// (/govchat-overlay/chat-mask.json).
import { createMasker, describeCounts, HINT, isChatSend, localHits, maskBody } from "./chat-mask-core.js?v=20261218-1";
import { librechatFetch } from "./librechat-api.js";

const CONFIG_URL = "/govchat-overlay/chat-mask.json";
const API = "/govchat-api/chat-mask";
const PREFERENCE_KEY = "gc_chat_mask";
const INPUTS = ["#prompt-textarea", 'textarea[data-testid="text-input"]'];
const SKIP = new Set(["SCRIPT", "STYLE", "TEXTAREA", "INPUT", "NOSCRIPT"]);
const BAR_ID = "gc-mask-bar";

export function initializeChatMask(win = globalThis.window) {
  if (!win || win.__gcChatMask) return;
  win.__gcChatMask = true;
  const doc = win.document;
  const masker = createMasker();
  const state = { enabled: false, on: false, names: null, last: null, open: false };
  const active = () => state.enabled && state.on;

  // --- Herkennen en maskeren ------------------------------------------------------
  async function detect(text) {
    try {
      const response = await librechatFetch(`${API}/detect`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data?.hits)) { state.names = true; return { hits: data.hits, complete: true }; }
      }
    } catch { /* vangnet hieronder */ }
    state.names = false;
    return { hits: [], complete: false };
  }
  async function maskText(text) {
    const found = await detect(text);
    const result = masker.mask(text, [...found.hits, ...localHits(text)]);
    return { ...result, complete: found.complete };
  }
  // Nooit het origineel versturen als er onderweg iets misgaat: dan alleen het vangnet,
  // en lukt ook dat niet, dan gaat het bericht niet weg.
  async function prepare(body) {
    const { body: next, report } = await maskBody(body, maskText).catch(() => maskBody(body, async (text) => ({ ...masker.mask(text, localHits(text)), complete: false })));
    if (report) { state.last = report; state.open = false; render(); }
    return next;
  }

  // fetch en XMLHttpRequest: LibreChat stuurt een bericht met een van beide.
  const originalFetch = win.fetch;
  win.fetch = async function (input, init) {
    const method = init?.method || (typeof input === "object" && input?.method) || "GET";
    const url = typeof input === "string" || input instanceof URL ? String(input) : input?.url;
    if (!active() || !isChatSend(method, url) || typeof init?.body !== "string") return originalFetch.apply(this, arguments);
    const body = await prepare(init.body);
    return originalFetch.call(this, input, { ...init, body });
  };
  const proto = win.XMLHttpRequest?.prototype;
  if (proto) {
    const open = proto.open, send = proto.send;
    proto.open = function (method, url) { this.__gcMask = { method, url: String(url) }; return open.apply(this, arguments); };
    proto.send = function (body) {
      const request = this.__gcMask;
      if (!active() || !request || !isChatSend(request.method, request.url) || typeof body !== "string") return send.apply(this, arguments);
      prepare(body).then((next) => send.call(this, next), () => this.abort());
      return undefined;
    };
  }

  // --- Echte waarden terug in beeld ----------------------------------------------
  const skipped = (node) => {
    for (let el = node.nodeType === 1 ? node : node.parentElement; el; el = el.parentElement) {
      if (SKIP.has(el.nodeName) || el.id === BAR_ID || el.isContentEditable) return true;
    }
    return false;
  };
  function restoreText(node) {
    const value = node.nodeValue;
    if (!value || !HINT.test(value) || skipped(node)) return;
    const next = masker.unmask(value);
    if (next !== value) node.nodeValue = next;
  }
  function restore(root) {
    if (!masker.size) return;
    if (root.nodeType === 3) return restoreText(root);
    if (root.nodeType !== 1 || skipped(root)) return;
    const walker = doc.createTreeWalker(root, win.NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) restoreText(node);
    if (HINT.test(doc.title)) { const title = masker.unmask(doc.title); if (title !== doc.title) doc.title = title; }
  }
  // Een bericht bewerken: in het invoervak de echte waarden, bij versturen worden ze weer verborgen.
  doc.addEventListener("focusin", (event) => {
    const field = event.target;
    if (!masker.size || field?.nodeName !== "TEXTAREA" || !HINT.test(field.value)) return;
    const value = masker.unmask(field.value);
    if (value === field.value) return;
    Object.getOwnPropertyDescriptor(win.HTMLTextAreaElement.prototype, "value").set.call(field, value);
    field.dispatchEvent(new win.Event("input", { bubbles: true }));
  }, true);
  // Kopiëren: ook de kopieerknop van LibreChat, die de opgeslagen tekst met placeholders kopieert.
  const setData = win.DataTransfer?.prototype?.setData;
  if (setData) win.DataTransfer.prototype.setData = function (format, data) { return setData.call(this, format, typeof data === "string" ? masker.unmask(data) : data); };
  const clipboard = win.navigator?.clipboard;
  if (clipboard?.writeText) { const write = clipboard.writeText.bind(clipboard); try { clipboard.writeText = (text) => write(typeof text === "string" ? masker.unmask(text) : text); } catch { /* alleen-lezen: dan niet */ } }
  doc.addEventListener("copy", (event) => {
    const selected = String(win.getSelection?.() || "");
    const value = masker.unmask(selected);
    if (value !== selected && event.clipboardData) { event.clipboardData.setData("text/plain", value); event.preventDefault(); }
  }, true);

  // --- De schakelaar ---------------------------------------------------------------
  let bar = null;
  function build() {
    bar = doc.createElement("div");
    bar.id = BAR_ID;
    bar.className = "gc-mask-bar";
    bar.innerHTML = '<button type="button" role="switch" class="gc-mask-switch"><span class="gc-mask-track" aria-hidden="true"><span class="gc-mask-thumb"></span></span><span class="gc-mask-label">Persoonsgegevens verbergen</span></button>'
      + '<span class="gc-mask-status" aria-live="polite"></span><button type="button" class="gc-mask-more" aria-expanded="false" hidden>Bekijk</button>'
      + '<div class="gc-mask-list" hidden><p class="gc-mask-list-intro">Zo ging je laatste bericht naar het taalmodel:</p><ul></ul></div>';
    bar.querySelector(".gc-mask-switch").addEventListener("click", () => {
      if (state.locked) return;
      state.on = !state.on;
      try { win.localStorage.setItem(PREFERENCE_KEY, state.on ? "aan" : "uit"); } catch { /* alleen voor deze pagina */ }
      if (state.on) void checkNames();
      render();
    });
    bar.querySelector(".gc-mask-more").addEventListener("click", () => { state.open = !state.open; render(); });
  }
  function statusText() {
    if (!state.on) return "Uit: je bericht gaat zoals je het typt naar het taalmodel.";
    const last = state.last;
    const files = last?.files ? " Bijlagen worden niet aangepast." : "";
    const names = state.names === false ? " Let op: namen worden nu niet herkend, alleen e-mailadressen, nummers en postcodes." : "";
    const locked = state.locked ? "Staat altijd aan (ingesteld door de beheerder). " : "";
    if (!last) return `${locked}Namen en nummers gaan als [PERSOON_1] naar het taalmodel; jij ziet de echte waarden.${names}`;
    if (!last.replaced.length) return `Geen persoonsgegevens gevonden in je laatste bericht.${files}${names}`;
    const n = last.replaced.length;
    return `${n === 1 ? "1 gegeven" : `${n} gegevens`} verborgen in je laatste bericht: ${describeCounts(last.replaced)}.${files}${names}`;
  }
  function render() {
    if (!bar) return;
    const toggle = bar.querySelector(".gc-mask-switch");
    toggle.setAttribute("aria-checked", String(state.on));
    // aria-disabled en geen disabled: zo blijft de schakelaar met het toetsenbord bereikbaar en leest een schermlezer hem voor.
    if (state.locked) toggle.setAttribute("aria-disabled", "true"); else toggle.removeAttribute("aria-disabled");
    if (state.locked) toggle.title = "De beheerder heeft dit altijd aangezet."; else toggle.removeAttribute("title");
    bar.classList.toggle("is-locked", state.locked === true);
    bar.classList.toggle("is-on", state.on);
    bar.classList.toggle("is-warning", state.on && state.names === false);
    bar.querySelector(".gc-mask-status").textContent = statusText();
    const more = bar.querySelector(".gc-mask-more"), list = bar.querySelector(".gc-mask-list");
    const items = state.on && state.last?.replaced?.length ? state.last.replaced : [];
    more.hidden = !items.length;
    more.textContent = state.open ? "Verberg" : "Bekijk";
    more.setAttribute("aria-expanded", String(state.open && items.length > 0));
    list.hidden = !(state.open && items.length);
    const ul = list.querySelector("ul");
    ul.replaceChildren(...[...new Map(items.map((item) => [item.placeholder, item])).values()].map((item) => {
      const li = doc.createElement("li");
      const value = doc.createElement("span"); value.className = "gc-mask-value"; value.textContent = item.value;
      const arrow = doc.createElement("span"); arrow.className = "gc-mask-arrow"; arrow.textContent = "→"; arrow.setAttribute("aria-label", "werd");
      const code = doc.createElement("code"); code.textContent = item.placeholder;
      li.append(value, arrow, code);
      return li;
    }));
  }
  function place() {
    if (!state.enabled) return;
    const input = INPUTS.map((selector) => doc.querySelector(selector)).find(Boolean);
    const form = input?.closest("form");
    if (!form?.parentElement) return;
    if (!bar) { build(); render(); }
    if (bar.nextElementSibling !== form) form.parentElement.insertBefore(bar, form);
  }
  async function checkNames() {
    try {
      const response = await librechatFetch(`${API}/status`, { headers: { Accept: "application/json" } });
      const data = response.ok ? await response.json() : null;
      state.names = data?.names === true;
    } catch { state.names = false; }
    render();
  }

  // --- Starten --------------------------------------------------------------------
  let pending = new Set(), scheduled = false;
  const flush = () => {
    scheduled = false;
    const nodes = pending; pending = new Set();
    for (const node of nodes) if (node.isConnected) restore(node);
    place();
  };
  function start() {
    new win.MutationObserver((records) => {
      for (const record of records) {
        if (record.type === "characterData") restoreText(record.target);
        else for (const node of record.addedNodes) pending.add(node);
      }
      // Tekst direct terugzetten, voor het tekenen; de schakelaar plaatsen mag later.
      for (const node of pending) if (node.isConnected) restore(node);
      pending.clear();
      if (!scheduled) { scheduled = true; win.requestAnimationFrame(flush); }
    }).observe(doc.body, { childList: true, subtree: true, characterData: true });
    place();
  }
  Promise.resolve()
    .then(() => originalFetch.call(win, CONFIG_URL, { cache: "no-store", credentials: "same-origin" }))
    .then((response) => (response && response.ok ? response.json() : null))
    .then((data) => {
      if (!data || data.version !== 1 || data.enabled !== true) return;
      state.enabled = true;
      let preference = null;
      try { preference = win.localStorage.getItem(PREFERENCE_KEY); } catch { /* geen voorkeur */ }
      // "Altijd aan": de beheerder heeft gekozen; een eerdere eigen keuze telt dan niet.
      state.locked = data.alwaysOn === true;
      state.on = state.locked || (preference === "aan" ? true : preference === "uit" ? false : data.defaultOn !== false);
      const css = doc.createElement("link");
      css.rel = "stylesheet"; css.href = new URL("./chat-mask.css?v=20261218-2", import.meta.url).href;
      doc.head.append(css);
      if (state.on) void checkNames();
      if (doc.body) start(); else win.addEventListener("DOMContentLoaded", start, { once: true });
    })
    .catch(() => {});
  return { masker, state };
}
