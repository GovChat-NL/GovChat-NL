// The one tooltip of the page: a card that shows at an element while the
// pointer or the keyboard focus is on it. An element says what its tooltip
// is in `data-tip`; a panel that makes the content itself calls showTip.
// A wide element can mark a part of itself with `data-tip-at`: the card
// then stands at that part, wherever on the element the pointer is.

import { escapeHTML } from "../../shared/html.js";

const EDGE = 8;
let cardEl = null;

/** Shows `html` in the card at `el`: above it, or under it when there is
 *  no room above, and within the window. The point of the card stands at
 *  the middle of `el`. */
export function showTip(el, html) {
  if (!cardEl) {
    cardEl = document.createElement("div");
    cardEl.className = "gc-bk-ref-card";
    document.body.append(cardEl);
  }
  cardEl.innerHTML = html;
  cardEl.hidden = false;
  const at = el.getBoundingClientRect();
  const left = at.left + at.width / 2 - cardEl.offsetWidth / 2;
  const above = at.top - cardEl.offsetHeight - EDGE;
  const cardLeft = Math.max(EDGE, Math.min(left, window.innerWidth - cardEl.offsetWidth - EDGE));
  cardEl.style.left = `${cardLeft}px`;
  cardEl.style.top = `${above >= EDGE ? above : at.bottom + EDGE}px`;
  cardEl.style.setProperty("--point", `${at.left + at.width / 2 - cardLeft}px`);
  cardEl.dataset.side = above >= EDGE ? "above" : "under";
}

export function hideTip() {
  if (cardEl) cardEl.hidden = true;
}

/** Shows the tooltip of every element with `data-tip`. A link of the
 *  folded-in menu shows only its icon, so its label is its tooltip. */
export function setupTooltips() {
  const show = (e) => {
    const menuLink = e.target.closest(".gc-bk-nav.is-collapsed .gc-bk-nav-link");
    const el = menuLink || e.target.closest("[data-tip]");
    const tip = menuLink ? menuLink.textContent.trim() : el?.dataset.tip;
    if (tip) showTip(el.querySelector("[data-tip-at]") || el, escapeHTML(tip));
  };
  for (const event of ["mouseover", "focusin"]) document.addEventListener(event, show);
  for (const event of ["mouseout", "focusout"]) document.addEventListener(event, hideTip);
}
