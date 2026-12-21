// Feedbacksuggestie in de chat (#442).
//
// Als het gesprek laat zien dat een antwoord niet goed ging, verschijnt onder dat
// antwoord een rustige kaart met een voorgestelde duim omlaag en een korte toelichting.
// De gebruiker kan de tekst aanpassen, verzenden of wegklikken. Er gaat pas iets naar
// LibreChat als de gebruiker op Verzenden klikt; dan komt de waardering op dezelfde
// plek als een gewone duim omlaag, zodat Inzicht → Waardering hem meetelt.
//
// De beheerder zet dit aan in GovChat Admin → Waardering (of met .env). Staat het uit,
// dan doet dit bestand niets na het lezen van die instelling.
import { TAGS, MAX_TEXT, detectSignal, validSettings, mayShow, feedbackBody } from "./feedback-signals.js?v=20261218-1";
import { librechatFetch } from "./librechat-api.js";

const SOURCE = "/govchat-overlay/feedback-suggestions.json";
const STORAGE_KEY = "gc_feedback_suggestions";
const MAX_CONVERSATIONS = 100;
const SETTLE_MS = 1500;
const CONVERSATION = /^\/c\/([0-9a-f-]{20,})\/?$/i;

let settings = { enabled: false, maxPerConversation: 0 };
let timer = null;
let lastChecked = "";
let checking = false;
// Kaarten die in beeld horen, per bericht. LibreChat tekent berichten soms opnieuw;
// dan wordt de kaart in dezelfde staat teruggezet.
const cards = new Map();

function readState() {
  try { const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}"); return value && typeof value === "object" ? value : {}; }
  catch { return {}; }
}
// Alleen per gesprek hoe vaak er een suggestie was en of hij is weggeklikt. Geen tekst.
function writeState(update) {
  try {
    const state = readState();
    update(state);
    const ids = Object.keys(state).sort((a, b) => (state[b].at || 0) - (state[a].at || 0));
    for (const id of ids.slice(MAX_CONVERSATIONS)) delete state[id];
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch { /* zonder opslag kan de kaart vaker verschijnen, verder niets */ }
}
function remember(conversationId, messageId, change) {
  writeState(state => {
    const entry = state[conversationId] || { shown: 0, messages: [] };
    change(entry, messageId);
    entry.at = Date.now();
    state[conversationId] = entry;
  });
}

function conversationId() {
  const match = CONVERSATION.exec(window.location.pathname);
  return match ? match[1] : null;
}

function element(name, className, text) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function ensureStyles() {
  if (document.querySelector("link[data-gc-feedback-suggestion-css]")) return;
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = new URL("./feedback-suggestion.css?v=20261218-1", import.meta.url).href;
  css.setAttribute("data-gc-feedback-suggestion-css", "");
  document.head.append(css);
}

function anchorFor(messageId) {
  const row = document.getElementById(messageId);
  if (!row) return null;
  return row.querySelector(".agent-turn") || row;
}

function build(card) {
  const box = element("section", "gc-feedback-suggestion");
  box.dataset.gcFeedbackSuggestion = card.messageId;
  box.setAttribute("aria-label", "Voorgestelde feedback");
  if (card.status === "sent") {
    box.classList.add("is-sent");
    const thanks = element("p", "gc-feedback-suggestion__thanks", "Bedankt, je feedback is verzonden. Zo kunnen de beheerders de antwoorden verbeteren.");
    thanks.setAttribute("role", "status");
    box.append(thanks);
    return box;
  }
  const head = element("div", "gc-feedback-suggestion__head");
  const title = element("p", "gc-feedback-suggestion__title", "Ging dit antwoord niet goed? Stuur deze feedback.");
  const close = element("button", "gc-feedback-suggestion__close", "✕");
  close.type = "button"; close.setAttribute("aria-label", "Suggestie sluiten"); close.title = "Sluiten";
  close.addEventListener("click", () => dismiss(card));
  head.append(title, close);

  const lead = element("p", "gc-feedback-suggestion__lead", "👎 Niet goed. Pas de toelichting gerust aan. Er wordt niets verzonden tot je op Verzenden klikt.");

  const reasonId = `gc-fs-reason-${card.messageId}`, textId = `gc-fs-text-${card.messageId}`;
  const reasonLabel = element("label", "gc-feedback-suggestion__label", "Wat ging er mis?");
  reasonLabel.htmlFor = reasonId;
  const reason = element("select", "gc-feedback-suggestion__select");
  reason.id = reasonId;
  for (const [key, label] of Object.entries(TAGS)) {
    const option = element("option", "", label);
    option.value = key; option.selected = key === card.tag;
    reason.append(option);
  }
  reason.addEventListener("change", () => { card.tag = reason.value; });

  const textLabel = element("label", "gc-feedback-suggestion__label", "Toelichting");
  textLabel.htmlFor = textId;
  const text = element("textarea", "gc-feedback-suggestion__text");
  text.id = textId; text.rows = 2; text.maxLength = MAX_TEXT; text.value = card.text;
  text.addEventListener("input", () => { card.text = text.value; });

  const actions = element("div", "gc-feedback-suggestion__actions");
  const send = element("button", "gc-feedback-suggestion__send", card.status === "sending" ? "Bezig met verzenden…" : "Feedback verzenden");
  send.type = "button"; send.disabled = card.status === "sending";
  send.addEventListener("click", () => submit(card));
  const later = element("button", "gc-feedback-suggestion__dismiss", "Nee, bedankt");
  later.type = "button";
  later.addEventListener("click", () => dismiss(card));
  actions.append(send, later);

  box.append(head, lead, reasonLabel, reason, textLabel, text, actions);
  if (card.status === "error") {
    const error = element("p", "gc-feedback-suggestion__error", "Verzenden is niet gelukt. Probeer het opnieuw.");
    error.setAttribute("role", "alert");
    box.append(error);
  }
  return box;
}

function render(card) {
  const anchor = anchorFor(card.messageId);
  const existing = document.querySelector(`[data-gc-feedback-suggestion="${CSS.escape(card.messageId)}"]`);
  if (!anchor) { existing?.remove(); return; }
  const next = build(card);
  if (existing) existing.replaceWith(next); else anchor.append(next);
}

function dismiss(card) {
  cards.delete(card.messageId);
  document.querySelector(`[data-gc-feedback-suggestion="${CSS.escape(card.messageId)}"]`)?.remove();
  remember(card.conversationId, card.messageId, entry => { entry.dismissed = true; });
}

async function submit(card) {
  card.status = "sending";
  render(card);
  try {
    const response = await librechatFetch(`/api/messages/${encodeURIComponent(card.conversationId)}/${encodeURIComponent(card.messageId)}/feedback`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(feedbackBody(card.tag, card.text)),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    card.status = "sent";
  } catch {
    card.status = "error";
  }
  render(card);
}

// Berichten in de volgorde waarin ze in beeld staan, zodat alleen de zichtbare tak telt.
function visibleThread(messages) {
  const byId = new Map(messages.map(message => [message.messageId, message]));
  const seen = new Set(), thread = [];
  for (const node of document.querySelectorAll("[id]")) {
    const message = byId.get(node.id);
    if (message && !seen.has(node.id)) { seen.add(node.id); thread.push(message); }
  }
  return thread;
}

async function check() {
  const id = conversationId();
  for (const card of cards.values()) if (card.conversationId === id && !document.querySelector(`[data-gc-feedback-suggestion="${CSS.escape(card.messageId)}"]`)) render(card);
  if (!id || checking) return;
  // Opnieuw kijken als er een bericht bij komt of het laatste antwoord klaar is met schrijven.
  const bodies = [...document.querySelectorAll("[data-testid='message-body']")];
  const ids = bodies.map(node => node.closest("[id]")?.id).filter(Boolean);
  const key = `${id}:${ids.length}:${ids[ids.length - 1] || ""}:${bodies[bodies.length - 1]?.textContent.length || 0}`;
  if (key === lastChecked) return;
  lastChecked = key;
  checking = true;
  try {
    const response = await librechatFetch(`/api/messages/${encodeURIComponent(id)}`);
    if (!response.ok) return;
    const messages = await response.json();
    if (!Array.isArray(messages) || conversationId() !== id) return;
    const signal = detectSignal(visibleThread(messages));
    if (!signal || cards.has(signal.messageId) || !mayShow(readState(), id, signal.messageId, settings.maxPerConversation)) return;
    const card = { conversationId: id, messageId: signal.messageId, kind: signal.kind, tag: signal.tag, text: signal.text, status: "open" };
    cards.set(card.messageId, card);
    ensureStyles();
    render(card);
    remember(id, card.messageId, (entry, messageId) => { entry.shown = (entry.shown || 0) + 1; entry.messages = [...(entry.messages || []), messageId].slice(-10); });
  } catch {
    // Een suggestie is een extraatje: bij een fout gebeurt er gewoon niets.
  } finally {
    checking = false;
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(check, SETTLE_MS);
}

export async function initializeFeedbackSuggestions() {
  if (window.__gcFeedbackSuggestions) return;
  window.__gcFeedbackSuggestions = true;
  try {
    const response = await fetch(SOURCE, { cache: "no-cache", credentials: "omit" });
    settings = response.ok ? validSettings(await response.json()) : validSettings(null);
  } catch { settings = validSettings(null); }
  if (!settings.enabled) return;
  const start = () => {
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    schedule();
  };
  if (document.body) start(); else window.addEventListener("DOMContentLoaded", start, { once: true });
}
