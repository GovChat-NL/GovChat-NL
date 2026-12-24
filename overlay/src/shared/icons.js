import { escapeAttr } from "./html.js";

const sprite = new URL("../vendor/lucide/sprite.svg", import.meta.url).href;

// Use any name from lucide-static, e.g. iconHTML("search").
function iconHTML(name, size = 16, className = "") {
  return `<svg class="${escapeAttr(className)}" width="${Number(size)}" height="${Number(size)}" aria-hidden="true" focusable="false"
    fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    <use href="${sprite}#${encodeURIComponent(name)}"></use></svg>`;
}

export const CHART_ICON = iconHTML("chart-column-increasing");
export const CHEVRON_DOWN_ICON = iconHTML("chevron-down");
export const CLOSE_ICON = iconHTML("x");
export const DELETE_ICON = iconHTML("trash-2", 18);
export const HELP_ICON = iconHTML("circle-question-mark");
export const LAUNCHER_ICON = iconHTML("grip", 18, "gc-launcher-grid-icon");
export const STAR_ICON = iconHTML("star", 20);
