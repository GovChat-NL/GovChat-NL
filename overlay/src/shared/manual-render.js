export function node(tag, text, attributes = {}) {
  const element = document.createElement(tag);
  if (text !== null && text !== undefined) element.textContent = text;
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

const TAGS = new Set('P BR STRONG EM B I UL OL LI H3 H4 BLOCKQUOTE CODE PRE A HR'.split(' '));
function safeLink(href) {
  if (!href || /[\\\u0000-\u0020]/.test(href) || href.startsWith('//')) return false;
  if (href.startsWith('/') || href.startsWith('#')) return true;
  try { const url = new URL(href); return ['https:', 'http:', 'mailto:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
}

// Defence in depth: even the authenticated compiler HTML is copied through an
// inert allowlist. No bootstrap/string title or snippet is inserted as HTML.
export function compiledHTML(html) {
  const template = document.createElement('template');
  template.innerHTML = String(html || '');
  const copy = source => {
    if (source.nodeType === 3) return document.createTextNode(source.textContent);
    if (source.nodeType !== 1) return document.createDocumentFragment();
    if (!TAGS.has(source.tagName)) return document.createDocumentFragment();
    const target = node(source.tagName);
    if (source.tagName === 'A' && safeLink(source.getAttribute('href'))) {
      target.setAttribute('href', source.getAttribute('href'));
      target.setAttribute('rel', 'noopener noreferrer');
    }
    for (const child of source.childNodes) target.appendChild(copy(child));
    return target;
  };
  const fragment = document.createDocumentFragment();
  for (const child of template.content.childNodes) fragment.appendChild(copy(child));
  return fragment;
}

export function articleNode(passage, heading = 'h2') {
  const article = node('article', null, { class: 'gc-manual-article', 'data-manual-passage': passage.id });
  article.append(node(heading, passage.title), compiledHTML(passage.html));
  return article;
}

export function manualButtonIcon(kind) {
  const paths = {
    expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5',
    collapse: 'M3 8h5V3m8 0v5h5M8 21v-5H3m18 0h-5v5',
    print: 'M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2M6 14h12v7H6zM17 12h1',
    tour: 'M12 3v18M5 6h11l3 3-3 3H5zM19 14H9l-3 3 3 3h10z',
    wrench: 'M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94z',
  };
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries({ class: 'gc-manual-button-icon', viewBox: '0 0 24 24', width: '18', height: '18', 'aria-hidden': 'true', focusable: 'false' })) svg.setAttribute(name, value);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  for (const [name, value] of Object.entries({ d: paths[kind] || paths.expand, fill: 'none', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) path.setAttribute(name, value);
  svg.append(path);
  return svg;
}

export function loadManualStyles() {
  const href = new URL('./manual.css?v=20261216-leren', import.meta.url).href;
  const existing = document.getElementById('gc-manual-style');
  if (existing) {
    if (existing.getAttribute('href') !== href) existing.setAttribute('href', href);
    return;
  }
  document.head.appendChild(node('link', null, { id: 'gc-manual-style', rel: 'stylesheet', href }));
}
