// Match the native ExportAndShareMenu control; never copy native handlers/state.
export function styleHeaderAction(button, header) {
  const native = header?.querySelector('#export-menu-button');
  const fallback = 'border-border-light bg-presentation text-text-primary hover:bg-surface-active-alt aria-expanded:bg-surface-active-alt rounded-theme-control relative inline-flex size-9 shrink-0 items-center justify-center border transition-all ease-in-out disabled:pointer-events-none disabled:opacity-50';
  const classes = (native?.className || fallback) + ' gc-header-action';
  if (button.className !== classes) button.className = classes;
}

export function chatHeader() {
  const toggle = document.querySelector('[data-testid="header-open-sidebar-button"]');
  const input = document.querySelector('textarea[data-testid="text-input"]');
  return toggle?.parentElement?.parentElement || input?.closest('main')?.querySelector('header') || document.querySelector('[data-testid="chat-header"]');
}

export function headerActionHost() {
  const header = chatHeader();
  if (!header) return null;
  let group = header.querySelector('[data-govchat-header-actions]');
  if (!group) {
    group = document.createElement('div');
    group.setAttribute('data-govchat-header-actions', 'true');
    group.className = 'gc-header-actions';
    header.append(group);
  }
  return group;
}

export function bookIcon() {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(name, value);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M12 7v14M3 3h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5v16h-5a4 4 0 0 0-4 2 4 4 0 0 0-4-2H3z');
  svg.append(path);
  return svg;
}

// Hover/focus label with the look and placement of the native TooltipAnchor on the
// share button. The browser's own `title` box is removed; aria-label keeps the name.
const TOOLTIP_DELAY = 500, TOOLTIP_GAP = 12, TOOLTIP_EDGE = 8;
const tooltipTexts = new WeakMap();
let tooltip = null;

export function attachTooltip(button, text) {
  if (!button || typeof button.addEventListener !== 'function') return;
  button.removeAttribute('title');
  const known = tooltipTexts.has(button);
  tooltipTexts.set(button, String(text || button.getAttribute('aria-label') || ''));
  if (known) return;
  button.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') scheduleTooltip(button, TOOLTIP_DELAY); });
  button.addEventListener('focus', () => { if (button.matches(':focus-visible')) scheduleTooltip(button, 0); });
  for (const type of ['pointerleave', 'pointerdown', 'blur', 'click']) button.addEventListener(type, hideTooltip);
  button.addEventListener('keydown', event => { if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') hideTooltip(); });
}

function scheduleTooltip(button, delay) {
  hideTooltip();
  tooltip = { button, timer: setTimeout(() => showTooltip(button), delay) };
}

function showTooltip(button) {
  const text = tooltipTexts.get(button);
  if (!text || !button.isConnected || tooltip?.button !== button) return;
  const node = document.createElement('div');
  // `tooltip` is the native class; `gc-tooltip` carries the same values where native CSS is absent.
  node.className = 'tooltip gc-tooltip';
  node.setAttribute('role', 'tooltip');
  node.setAttribute('aria-hidden', 'true'); // same text as the button's aria-label
  const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  arrow.setAttribute('viewBox', '0 0 30 30'); arrow.setAttribute('class', 'gc-tooltip-arrow'); arrow.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M23,27.8c1.1,1.2,3.4,2.2,5,2.2h2H0h2c1.7,0,3.9-1,5-2.2l6.6-7.2c0.7-0.8,2-0.8,2.7,0L23,27.8L23,27.8z');
  arrow.append(path);
  node.append(arrow, document.createTextNode(text));
  document.body.append(node);
  const place = () => {
    if (!button.isConnected) return hideTooltip();
    const anchor = button.getBoundingClientRect(), width = node.offsetWidth, height = node.offsetHeight;
    const below = anchor.bottom + TOOLTIP_GAP + height <= window.innerHeight - TOOLTIP_EDGE || anchor.top - TOOLTIP_GAP - height < TOOLTIP_EDGE;
    const center = anchor.left + anchor.width / 2;
    const left = Math.max(TOOLTIP_EDGE, Math.min(center - width / 2, window.innerWidth - width - TOOLTIP_EDGE));
    node.setAttribute('data-side', below ? 'bottom' : 'top');
    node.style.left = `${Math.round(left)}px`;
    node.style.top = `${Math.round(below ? anchor.bottom + TOOLTIP_GAP : anchor.top - TOOLTIP_GAP - height)}px`;
    arrow.style.left = `${Math.round(Math.max(4, Math.min(center - left - 8, width - 20)))}px`;
  };
  place();
  const watch = setInterval(place, 250);
  const onKey = event => { if (event.key === 'Escape') hideTooltip(); };
  window.addEventListener('scroll', hideTooltip, true);
  window.addEventListener('resize', hideTooltip);
  document.addEventListener('keydown', onKey, true);
  tooltip = { button, node, cleanup() {
    clearInterval(watch);
    window.removeEventListener('scroll', hideTooltip, true);
    window.removeEventListener('resize', hideTooltip);
    document.removeEventListener('keydown', onKey, true);
  } };
  requestAnimationFrame(() => node.setAttribute('data-visible', 'true'));
}

export function hideTooltip() {
  const current = tooltip;
  tooltip = null;
  if (!current) return;
  clearTimeout(current.timer);
  current.cleanup?.();
  current.node?.remove();
}
