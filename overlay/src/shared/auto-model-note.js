// Onder een antwoord laten zien welk model Auto koos (#455).
//
// Kiest de gebruiker Auto in de modelkiezer, dan bepaalt GovChat per vraag of Luna, Terra
// of Sol antwoordt. Dit bestand zet onder het antwoord een rustige regel met die keuze.
// GovChat Admin onthoudt per gesprek alleen de laatste keuze, kort en in het geheugen;
// de regel bij eerdere antwoorden komt uit de opslag van de browser.
//
// Staat Auto uit, dan doet dit bestand niets na het lezen van die instelling.
import { autoEnabled, targetMessage, acceptsChoice, noteText, rememberNote } from "./auto-model-note-core.js?v=20261221-1";
import { librechatFetch } from "./librechat-api.js";

const SOURCE = "/govchat-overlay/orchestrator-auto.json";
const STORAGE_KEY = "gc_auto_model_notes";
const SETTLE_MS = 1500;
const CONVERSATION = /^\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/?$/i;

let timer = null;
let lastChecked = "";
let checking = false;

function readNotes() {
  try { const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}"); return value && typeof value === "object" && !Array.isArray(value) ? value : {}; }
  catch { return {}; }
}
function writeNotes(notes) {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(notes)); } catch { /* zonder opslag verdwijnt de regel bij herladen, verder niets */ }
}

function conversationId() {
  const match = CONVERSATION.exec(window.location.pathname);
  return match ? match[1] : null;
}

function ensureStyles() {
  if (document.querySelector("style[data-gc-auto-model-note-css]")) return;
  const style = document.createElement("style");
  style.setAttribute("data-gc-auto-model-note-css", "");
  style.textContent = ".gc-auto-model-note{margin:.5rem 0 0;font:400 .8125rem/1.4 ui-sans-serif,system-ui,-apple-system,\"Segoe UI\",Helvetica,Arial,sans-serif;color:#475569}html.dark .gc-auto-model-note{color:#b4b4b4}";
  document.head.append(style);
}

// LibreChat tekent berichten soms opnieuw; zet de regels dan terug.
function render(notes) {
  for (const [messageId, label] of Object.entries(notes)) {
    const row = document.getElementById(messageId);
    if (!row || row.querySelector("[data-gc-auto-model-note]")) continue;
    ensureStyles();
    const line = document.createElement("p");
    line.className = "gc-auto-model-note";
    line.setAttribute("data-gc-auto-model-note", "");
    line.textContent = noteText(label);
    (row.querySelector(".agent-turn") || row).append(line);
  }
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
  if (!id) return;
  const notes = readNotes();
  render(notes);
  if (checking) return;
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
    const target = targetMessage(visibleThread(messages));
    if (!target || notes[target.messageId]) return;
    const answer = await librechatFetch(`/govchat-api/orchestrator/auto-choice?chat=${encodeURIComponent(id)}`, { cache: "no-store" });
    if (!answer.ok) return;
    const choice = await answer.json();
    if (!acceptsChoice(choice, target) || conversationId() !== id) return;
    const next = rememberNote(readNotes(), target.messageId, choice.label);
    writeNotes(next);
    render(next);
  } catch {
    // De regel is een extraatje: bij een fout gebeurt er gewoon niets.
  } finally {
    checking = false;
  }
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(check, SETTLE_MS);
}

export async function initializeAutoModelNote() {
  if (window.__gcAutoModelNote) return;
  window.__gcAutoModelNote = true;
  let enabled = false;
  try {
    const response = await fetch(SOURCE, { cache: "no-cache", credentials: "omit" });
    enabled = response.ok && autoEnabled(await response.json());
  } catch { enabled = false; }
  if (!enabled) return;
  const start = () => {
    new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
    schedule();
  };
  if (document.body) start(); else window.addEventListener("DOMContentLoaded", start, { once: true });
}
