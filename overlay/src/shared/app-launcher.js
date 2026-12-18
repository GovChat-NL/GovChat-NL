// The App Launcher: the button's icon and the window with a tile per app
// of apps.json, the same on the chat page and on the pages next to it.

import { escapeHTML } from "./html.js";

const START_PAGE_ID = "start";
const CHAT_URL = "/c/new";

// Two toggles, the upper knob left and the lower one right.
export const LAUNCHER_ICON = `
  <svg class="gc-launcher-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
    <rect x="2" y="3" width="20" height="8" rx="4"></rect>
    <rect x="2" y="13" width="20" height="8" rx="4"></rect>
    <circle cx="6.5" cy="7" r="1.5" fill="currentColor" stroke="none"></circle>
    <circle cx="17.5" cy="17" r="1.5" fill="currentColor" stroke="none"></circle>
  </svg>`;

// The start page is switched on in apps.json and lists at least one app.
function startPageEnabled(appsData) {
  const cfg = appsData.landing;
  return Boolean(cfg) && cfg.enabled !== false && Array.isArray(cfg.apps) && cfg.apps.length > 0;
}

// Shows the tiles; onPick gets the app of the tile the user clicked.
export function openAppLauncher(appsData, onPick) {
  if (!appsData || !appsData.apps || document.getElementById("gc-app-backdrop")) return;

  const apps = appsData.apps.filter((app) => app.id !== START_PAGE_ID || startPageEnabled(appsData));
  const cards = apps
    .map(
      (app, i) => `
      <button class="gc-app-card" data-index="${i}">
        <span class="gc-app-icon">${escapeHTML(app.icon || "📦")}</span>
        <span class="gc-app-meta">
          <span class="gc-app-name">${escapeHTML(app.name || "App")}</span>
          <span class="gc-app-desc">${escapeHTML(app.description || "")}</span>
        </span>
      </button>`
    )
    .join("");

  const backdrop = document.createElement("div");
  backdrop.id = "gc-app-backdrop";
  backdrop.innerHTML = `
    <div id="gc-app-modal">
      <div class="gc-modal-head">
        <h2>${escapeHTML(appsData.title || "App Launcher")}</h2>
        <button id="gc-app-close">✕</button>
      </div>
      <div class="gc-app-grid">${cards}</div>
    </div>`;

  backdrop.addEventListener("click", (e) => {
    const card = e.target.closest(".gc-app-card");
    if (e.target !== backdrop && !e.target.closest("#gc-app-close") && !card) return;
    closeAppLauncher();
    if (card) onPick(apps[Number(card.dataset.index)]);
  });
  document.body.appendChild(backdrop);
  document.body.style.overflow = "hidden";
}

export function closeAppLauncher() {
  const el = document.getElementById("gc-app-backdrop");
  if (el) el.remove();
  document.body.style.overflow = "";
}

// Where a tile leads from a page next to the chat (herePath is that page's
// path): null for the page itself, the app's own page, or the chat with
// ?app=<id>, where the overlay opens the apps that are a window on the chat.
export function appHrefFromPage(app, herePath) {
  const target = app.target || "blank";
  if (target === "blank") return app.url || null;
  if (target !== "navigate") return `${CHAT_URL}?app=${encodeURIComponent(app.id)}`;
  return app.url === herePath ? null : app.url;
}
