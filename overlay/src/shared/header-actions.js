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
