// "Verder in…" under an answer in the chat: takes the text of that answer to
// the Versimpelaar or the Vertaler (see app-handoff.js). The button sits next
// to the native copy button and is only added when the administrator lists at
// least one receiving app. LibreChat's own buttons and state are never
// touched.
import { loadHandoffTargets, setupContinueMenu } from "./app-handoff.js?v=20261216-3";
import { loadAppAccess } from "./app-access.js?v=20261216-1";

const COPY = '[data-testid="copy-response-button"]';
const LABEL = "Verder in een app";
let menu = null, control = null, targets = [], scheduled = false;

// The text of one answer as the user reads it. Rendered text only: no markup
// and nothing from the buttons around it.
export function answerText(turn) {
  return [...turn.querySelectorAll(".markdown")]
    .filter(part => !part.parentElement.closest(".markdown"))
    .map(part => (part.innerText || part.textContent || "").trim()).filter(Boolean).join("\n\n");
}

function icon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", width: "18", height: "18", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(name, value);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5");
  svg.append(path);
  return svg;
}

function place(button) {
  const anchor = button.getBoundingClientRect();
  const width = menu.offsetWidth, height = menu.offsetHeight;
  const below = anchor.bottom + 6 + height <= window.innerHeight - 8;
  menu.style.left = `${Math.round(Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)))}px`;
  menu.style.top = `${Math.round(below ? anchor.bottom + 6 : Math.max(8, anchor.top - 6 - height))}px`;
}

// A short message at the bottom of the chat, for the rare case that the
// browser refuses storage.
function notify(message) {
  const note = document.createElement("div");
  note.className = "gc-continue-notice"; note.setAttribute("role", "alert"); note.textContent = message;
  document.body.append(note);
  setTimeout(() => note.remove(), 6000);
}

function ensureMenu() {
  if (menu) return;
  menu = document.createElement("div");
  menu.id = "gc-continue-menu"; menu.className = "gc-continue-menu"; menu.hidden = true;
  menu.setAttribute("role", "menu"); menu.setAttribute("aria-label", "Antwoord meenemen naar een app");
  document.body.append(menu);
  control = setupContinueMenu({
    menu, targets: () => targets,
    pick: (target, button) => {
      const turn = button?.closest(".message-render")?.querySelector(".agent-turn");
      const text = turn ? answerText(turn) : "";
      if (!text) return null;
      return { from: "chat", text, back: window.location.pathname };
    },
    fail: notify,
  });
  const hide = () => control.close(false);
  window.addEventListener("scroll", hide, true);
  window.addEventListener("resize", hide);
}

function addButtons() {
  scheduled = false;
  for (const copy of document.querySelectorAll(COPY)) {
    const row = copy.parentElement, message = copy.closest(".message-render");
    if (!row || !message?.querySelector(".agent-turn") || row.querySelector(".gc-continue-button")) continue;
    const button = document.createElement("button");
    button.type = "button";
    button.className = `${copy.className} gc-continue-button`;
    button.setAttribute("aria-label", LABEL); button.title = LABEL;
    button.setAttribute("aria-haspopup", "menu"); button.setAttribute("aria-expanded", "false"); button.setAttribute("aria-controls", "gc-continue-menu");
    button.append(icon());
    button.addEventListener("click", event => {
      event.stopPropagation();
      ensureMenu();
      control.toggle(button);
      if (control.isOpen()) place(button);
    });
    copy.after(button);
  }
}

export async function initializeChatContinue() {
  if (window.__govchatChatContinueInitialized) return;
  window.__govchatChatContinueInitialized = true;
  targets = await loadHandoffTargets("chat", undefined, loadAppAccess());
  if (!targets.length) return;
  const schedule = () => { if (!scheduled) { scheduled = true; requestAnimationFrame(addButtons); } };
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  schedule();
}
