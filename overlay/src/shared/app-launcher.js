// The App Launcher: a window with a card for every app in apps.json. The
// chat page and the Beleidskompas page both show it. Each page decides
// what choosing an app does.

import { escapeHTML } from "./html.js";

// The id of the start page in apps.json.
export const START_PAGE_ID = "start";

// The start page is switched on in apps.json and lists at least one app.
function startPageEnabled(appsData) {
  const cfg = appsData.landing;
  return Boolean(cfg) && cfg.enabled !== false && Array.isArray(cfg.apps) && cfg.apps.length > 0;
}

/** Opens the window with the apps of `appsData` (the content of apps.json).
 *  `onChoose` gets the app of the card the user clicked, after the window
 *  closed. The start page only has a card when it is switched on. */
export function openAppLauncher(appsData, onChoose) {
  if (!appsData || !appsData.apps || document.getElementById("gc-app-backdrop")) return;

  const apps = appsData.apps.filter((app) => app.id !== START_PAGE_ID || startPageEnabled(appsData));
  const cards = apps
    .map(
      (app, index) => `
      <button class="gc-app-card" data-index="${index}">
        <span class="gc-app-icon">${escapeHTML(app.icon || "📦")}</span>
        <span class="gc-app-meta">
          <span class="gc-app-name">${escapeHTML(app.name || "App")}</span>
          <span class="gc-app-desc">${escapeHTML(app.description || "")}</span>
        </span>
      </button>`,
    )
    .join("");

  const backdrop = document.createElement("div");
  backdrop.id = "gc-app-backdrop";
  backdrop.innerHTML = `
      <div id="gc-app-modal">
        <div class="gc-modal-head">
          <h2>${escapeHTML(appsData.title || "App Launcher")}</h2>
          <button id="gc-app-close" aria-label="Sluiten">✕</button>
        </div>
        <div class="gc-app-grid">${cards}</div>
      </div>`;

  backdrop.addEventListener("click", (e) => {
    const card = e.target.closest(".gc-app-card");
    if (card) {
      closeAppLauncher();
      onChoose(apps[Number(card.dataset.index)]);
    } else if (e.target === backdrop || e.target.closest("#gc-app-close")) {
      closeAppLauncher();
    }
  });
  document.body.appendChild(backdrop);
  document.body.style.overflow = "hidden";
}

export function closeAppLauncher() {
  const el = document.getElementById("gc-app-backdrop");
  if (el) el.remove();
  document.body.style.overflow = "";
}
