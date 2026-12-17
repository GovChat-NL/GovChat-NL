// Leeraanbod over AI ("Meer leren over AI"): een korte lijst met links die de organisatie in
// GovChat Admin of met GOVCHAT_LEARNING_LINKS heeft ingesteld. De rondleiding toont de lijst na de
// controlevragen en de handleiding bij het onderwerp "Meer leren over AI". Een lege lijst toont niets.
// GovChat-NL linkt alleen: een link opent in een nieuw tabblad, zonder verwijzer en zonder gegevens
// over de gebruiker in het adres.

const CONFIG_URL = '/govchat-overlay/learning-links.json';
const LIMITS = Object.freeze({ links: 12, title: 100, description: 300, url: 500 });

let pending = null;

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...text].length > max ? '' : text;
}

function cleanUrl(value) {
  if (typeof value !== 'string' || value.length > LIMITS.url) return '';
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return '';
    return url.href;
  } catch { return ''; }
}

/** Neemt alleen geldige links over; de rest valt stil weg. Nooit HTML. */
export function parseLearningLinks(value) {
  const list = value && value.version === 1 && Array.isArray(value.links) ? value.links.slice(0, LIMITS.links) : [];
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const title = cleanText(item.title, LIMITS.title);
    const url = cleanUrl(item.url);
    if (!title || !url || out.some(link => link.url === url)) continue;
    out.push({ title, description: cleanText(item.description, LIMITS.description), url });
  }
  return out;
}

/** De geldende lijst, één keer per pagina opgehaald. Zonder bestand of bij een fout: geen links. */
export function loadLearningLinks({ fetchImpl = globalThis.fetch } = {}) {
  if (!pending) {
    pending = Promise.resolve()
      .then(() => fetchImpl(CONFIG_URL, { cache: 'no-store', credentials: 'same-origin' }))
      .then(response => (response && response.ok ? response.json() : null))
      .then(parseLearningLinks)
      .catch(() => []);
  }
  return pending;
}

/** Voor tests: vergeet de opgehaalde lijst. */
export function resetLearningLinks() { pending = null; }

/** Een lijst met links als DOM-knopen. `className` is het voorvoegsel van de klassen. */
export function learningListNode(links, className, doc = globalThis.document) {
  const list = doc.createElement('ul');
  list.className = `${className}-list`;
  for (const link of links) {
    const item = doc.createElement('li');
    const anchor = doc.createElement('a');
    anchor.href = link.url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.referrerPolicy = 'no-referrer';
    anchor.textContent = link.title;
    const hint = doc.createElement('span');
    hint.className = `${className}-new-tab`;
    hint.textContent = ' (opent in een nieuw tabblad)';
    anchor.append(hint);
    item.append(anchor);
    if (link.description) {
      const description = doc.createElement('span');
      description.className = `${className}-description`;
      description.textContent = link.description;
      item.append(description);
    }
    list.append(item);
  }
  return list;
}
