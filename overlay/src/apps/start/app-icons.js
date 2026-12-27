// Icons of the apps on the start page. The apps that come with GovChat-NL get
// a drawn icon in the house style, the same on every computer. An app with an
// icon the administrator chose (an emoji in apps.json) keeps that emoji.

import { escapeHTML } from "../../shared/html.js";

// Per app: the emoji it has in the standard list (with and without the
// variation selector, and older spellings) and the lines of its icon.
const APP_ICONS = {
  start: { emoji: ["🏠"], svg: '<path d="M4 11.5 12 5l8 6.5"/><path d="M6.5 10v9h11v-9"/><path d="M10 19v-5h4v5"/>' },
  chat: { emoji: ["💬"], svg: '<path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4.5 19.5l1.3-4.2A7.5 7.5 0 1 1 20 11.5z"/>' },
  versimpelaar: { emoji: ["🔤"], svg: '<path d="M5 6.5h14M5 11h10M5 15.5h6"/><path d="m14 16.5 2.2 2.2L20.5 14"/>' },
  beleidskompas: { emoji: ["🧭"], svg: '<circle cx="12" cy="12" r="8.5"/><path d="m15.4 8.6-2 4.8-4.8 2 2-4.8z"/>' },
  transcriptie: { emoji: ["🎙", "🎤"], svg: '<rect x="9" y="3.5" width="6" height="10.5" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V20.5"/>' },
  vertaler: { emoji: ["🌐"], svg: '<path d="M4 6h8M8 4v2M6 6c.4 3.3 2.6 5.8 5.5 6.8M10 6c-.5 3.3-2.6 5.8-5.5 6.8"/><path d="m12.5 20 3.8-8.5L20 20M13.8 17.2h5"/>' },
  anonimiseren: { emoji: ["⬛"], svg: '<path d="M5 6.5h14M5 17.5h8"/><rect x="5" y="10" width="14" height="4" rx="1" fill="currentColor"/>' },
  "alt-teksten": { emoji: ["🏷"], svg: '<rect x="3.5" y="3.5" width="13" height="10" rx="2"/><circle cx="8" cy="7.5" r="1.4"/><path d="m16.5 11-3.5-3.5-7 6"/><path d="M3.5 17h17M3.5 20.5h11"/>' },
  vergelijken: { emoji: ["↔", "⚖"], svg: '<rect x="3.5" y="4.5" width="7" height="15" rx="1.5"/><rect x="13.5" y="4.5" width="7" height="15" rx="1.5"/><path d="M5.5 9h3M5.5 12h3M15.5 9h3M15.5 12h3M15.5 15h3"/>' },
  "afbeelding-generator": { emoji: ["🖼"], svg: '<rect x="3.5" y="4.5" width="17" height="15" rx="3"/><circle cx="9" cy="10" r="1.8"/><path d="m20.5 15.5-4.5-4.5-8.5 8.5"/>' },
  actielijst: { emoji: ["☑"], svg: '<path d="m4.5 7.5 1.8 1.8L9.5 6M4.5 15.5l1.8 1.8 3.2-3.3M12.5 8h7M12.5 16h7"/>' },
};

// The emoji without the variation selector, so "🎙️" and "🎙" are the same.
function bare(text) {
  return String(text || "").replace(/\uFE0F/g, "").trim();
}

// The markup of an app's icon. Without an icon of its own the app gets the
// drawn one; with an emoji the administrator chose, that emoji.
export function appIconHTML(app, className = "gc-app-icon") {
  const id = String(app?.id || "");
  const known = Object.hasOwn(APP_ICONS, id) ? APP_ICONS[id] : null;
  const emoji = bare(app?.icon);
  if (known && (!emoji || known.emoji.includes(emoji))) {
    return `<span class="${className} gc-app-icon-drawn gc-app-icon-${id}" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" focusable="false">${known.svg}</svg></span>`;
  }
  return `<span class="${className} gc-app-icon-emoji" aria-hidden="true">${escapeHTML(app?.icon || "📦")}</span>`;
}
