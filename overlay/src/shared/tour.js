// Rondleiding voor nieuwe gebruikers: licht de belangrijkste knoppen van de chat één voor één uit,
// met uitleg, en sluit af met een paar controlevragen over werken met AI. Overslaan kan altijd.
// De instelling komt uit /govchat-overlay/tour.json (omgevingsvariabele of beheerpaneel). Welke
// stappen iemand heeft gehad, onthoudt de server per gebruiker (en de browser als reserve), zodat
// de rondleiding niet terugkomt op een ander apparaat en een nieuwe stap later los getoond kan
// worden. Antwoorden op de controlevragen worden niet bewaard.
// Na een update toont de rondleiding ook "Wat is er nieuw": nieuwe functies die voor deze gebruiker
// aan staan, met een voorbeeldvraag die hij met één klik in het invoerveld zet en zelf verstuurt.
// De startpagina en de apps met een eigen scherm hebben een eigen, korte rondleiding (zie
// initializeTour met `scope`); op de startpagina kiest iemand voor welke apps hij die wil.
import { librechatFetch } from './librechat-api.js';
import { loadLearningLinks, learningListNode } from './learning-links.js?v=20261216-1';
import { loadTourFeatures } from './tour-features.js?v=20261217-1';
import { TOUR_STEPS, WHATS_NEW, START_STEPS, START_CHOICE, START_DONE_ID, APP_TOURS, appTourId, appPageId, parseTourConfig, parseProgress, mergeProgress, unseenSteps, unseenWhatsNew, whatsNewAvailable, whatsNewId, seenAfterTour, shouldAutoStart, shouldShowNew, shouldStartPageTour, shouldStartAppTour, startChoiceSeen, fillText, placePopover } from './tour-content.js?v=20261218-2';

const CONFIG_URL = '/govchat-overlay/tour.json';
const PROGRESS_URL = '/govchat-api/tour-progress';
const STYLE_ID = 'gc-tour-style';
// The account menu is the native menu that holds Settings. LibreChat v0.8.8 marks it with the
// class account-settings-popover; v0.8.9 no longer does, so the menu is found through that entry.
const SETTINGS_SELECTOR = '[role="menu"] [data-testid="nav-settings"]';
// Other parts of the overlay, such as the manual, start the tour with this event. The attribute
// on <html> tells them whether the tour is available for this user.
const START_EVENT = 'govchat:tour-start';
const AVAILABLE_ATTRIBUTE = 'data-gc-tour';
const COMPETING = '[role="dialog"]:not(#gc-tour-dialog),[role="alertdialog"],dialog[open],#gc-app-backdrop,#gc-iframe,#gc-vs,#gc-img,#gc-tr';
const AUTO_RETRY_MS = 1000, AUTO_RETRY_LIMIT = 300, NEW_RETRY_LIMIT = 20;
const SPOT_PADDING = 6;

let config = parseTourConfig(null);
let learning = [];         // links "Meer leren over AI" for the closing page
let features = null;       // tools, Office file types and apps that are on for this user
let state = null;          // { available, done, seen, record() } for the signed-in user
let booting = null, lifecycle = 0;
let active = null;         // the running tour
// Where the tour runs: the chat, the start page (with the apps it can offer a tour for) or one app.
let scope = { kind: 'chat' };
let autoTimer = null, menuObserver = null;

function element(name, className, text) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function loadStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const link = element('link');
  link.id = STYLE_ID; link.rel = 'stylesheet';
  link.href = new URL('./tour.css?v=20261218-1', import.meta.url).href;
  document.head.append(link);
}

function appName() { return window.GOVCHAT_BRANDING?.appName || document.title || ''; }

// What the signed-in user has had of the tour. The server remembers it per user; the browser keeps
// a copy for when the server cannot be reached. The browser key is a digest of the installation
// and the verified user id: no name or address is stored.
async function userState() {
  const unavailable = { available: false, done: false, seen: [], record() {} };
  try {
    const response = await librechatFetch('/api/user', { cache: 'no-store' });
    if (!response.ok) return unavailable;
    const user = await response.json();
    const id = user?.id || user?._id;
    if (typeof id !== 'string' || !id || !globalThis.crypto?.subtle) return unavailable;
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${window.location.origin}\n${id}`));
    const key = `gc_tour_v1_${Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')}`;

    let local = null, remote = null;
    const writeLocal = progress => {
      try { window.localStorage.setItem(key, JSON.stringify(progress)); return true; } catch { return false; }
    };
    try { local = parseProgress(JSON.parse(window.localStorage.getItem(key) || '{}')); } catch { local = null; }
    if (local && !writeLocal(local)) local = null;
    try {
      const answer = await librechatFetch(PROGRESS_URL, { cache: 'no-store' });
      if (answer.ok) remote = parseProgress(await answer.json());
    } catch { remote = null; }
    // Without any place to remember it, the tour would return on every visit.
    if (!local && !remote) return unavailable;

    const send = progress => librechatFetch(PROGRESS_URL, {
      method: 'POST', cache: 'no-store', keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(progress.done ? { done: true, seen: progress.seen } : { seen: progress.seen }),
    }).catch(() => {});
    const result = { available: true, ...mergeProgress(local, remote), record(progress) {
      Object.assign(result, mergeProgress(result, progress));
      const current = { done: result.done, seen: result.seen };
      writeLocal(current);
      send(current);
    } };
    writeLocal({ done: result.done, seen: result.seen });
    // What only this browser knew (the server was unreachable last time) is passed on now.
    if (remote && (result.done !== remote.done || result.seen.length !== remote.seen.length)) send({ done: result.done, seen: result.seen });
    return result;
  } catch { return unavailable; }
}

async function loadConfig() {
  try {
    const response = await fetch(CONFIG_URL, { cache: 'no-store', credentials: 'same-origin' });
    return parseTourConfig(response.ok ? await response.json() : null);
  } catch { return parseTourConfig(null); }
}

// Loads the setting and the user's state. Resolves to true when the tour is going to start by
// itself, so the caller can hold back other automatic windows such as the manual.
export function initializeTour({ auto = true, scope: where = null } = {}) {
  if (!booting) {
    if (where) scope = where;
    const generation = lifecycle;
    booting = (async () => {
      const [nextConfig, nextState, nextLearning, nextFeatures] = await Promise.all([loadConfig(), userState(), loadLearningLinks(), loadTourFeatures().catch(() => null)]);
      if (generation !== lifecycle) return false;
      config = nextConfig; state = nextState; learning = nextLearning; features = nextFeatures;
      if (config.mode === 'off') { removeMenuEntry(); setAvailable(false); return false; }
      loadStyles();
      setAvailable(true);
      if (scope.kind !== 'chat') return auto && autoWanted();
      watchAccountMenu();
      if (auto && shouldShowNew(config, state)) scheduleNewSteps();
      return auto && shouldAutoStart(config, state);
    })();
  }
  return booting;
}

// The steps of the tour where it runs now.
function scopeSteps() {
  if (scope.kind === 'start') return START_STEPS;
  if (scope.kind === 'app') return APP_TOURS[scope.id]?.steps || [];
  return TOUR_STEPS;
}

// Whether the tour starts by itself here.
function autoWanted() {
  if (scope.kind === 'start') return shouldStartPageTour(config, state);
  if (scope.kind === 'app') return shouldStartAppTour(config, state, scope.id);
  return shouldAutoStart(config, state);
}

// The page is ready when the first part the tour points at is in view.
// In the chat that is the message box; on another page any part will do, because not every
// installation shows every part of the start page.
function pageReady() {
  if (scope.kind === 'chat') return !!firstTarget(TOUR_STEPS[1]);
  return scopeSteps().some(step => step.targets && firstTarget(step));
}

// Apps on the start page that have a tour of their own, for the choice at the end.
function offeredApps() {
  return scope.kind === 'start' ? (scope.apps || []).filter(app => app && APP_TOURS[app.id]) : [];
}

// For an app with a screen of its own: loads the tour of that app and starts it when it is due.
export function startAppTour(id) {
  initializeTour({ scope: { kind: 'app', id } }).then(starts => { if (starts) scheduleTourAuto(); }, () => {});
}

// Starts the automatic tour once nothing else is open, such as the terms dialog for a new account.
export function scheduleTourAuto() {
  clearTimeout(autoTimer);
  let tries = 0;
  const generation = lifecycle;
  const attempt = () => {
    if (generation !== lifecycle || active || !autoWanted()) return;
    if (!document.querySelector(COMPETING) && pageReady()) { startTour({ automatic: true }); return; }
    if (++tries < AUTO_RETRY_LIMIT) autoTimer = setTimeout(attempt, AUTO_RETRY_MS);
  };
  autoTimer = setTimeout(attempt, 400);
}

// What is new for this user and on for them now. Without the "Wat is er nieuw" setting, nothing.
function freshWhatsNew() {
  return config.whatsNew ? unseenWhatsNew(WHATS_NEW, state, features) : [];
}

// For someone who already had the tour: shows only the steps they have not seen and whose button
// is in view now. That is a step added in a later version, or a feature that was switched on for
// them. Then "Wat is er nieuw": new functions without a button of their own, such as a tool of the
// assistant. Waits until the page has settled, so steps that appear together are shown together.
function scheduleNewSteps() {
  clearTimeout(autoTimer);
  let tries = 0, previous = '';
  const generation = lifecycle;
  const attempt = () => {
    if (generation !== lifecycle || active || !shouldShowNew(config, state)) return;
    const ready = !document.querySelector(COMPETING) && firstTarget(TOUR_STEPS[1]);
    const fresh = ready ? unseenSteps(TOUR_STEPS, state, step => !!firstTarget(step)) : [];
    const news = ready ? freshWhatsNew() : [];
    const ids = [...fresh.map(step => step.id), ...news.map(whatsNewId)].join(',');
    if (ids && ids === previous) { startTour({ automatic: true, steps: fresh, news }); return; }
    previous = ids;
    if (++tries < NEW_RETRY_LIMIT) autoTimer = setTimeout(attempt, AUTO_RETRY_MS);
  };
  autoTimer = setTimeout(attempt, 1500);
}

export function isTourActive() { return !!active; }

// Called on sign-out and when the chat is left: nothing of the tour stays behind.
export function suspendTour() {
  lifecycle++; booting = null; clearTimeout(autoTimer);
  closeTour({ finished: false });
  menuObserver?.disconnect(); menuObserver = null;
  removeMenuEntry();
  setAvailable(false);
  config = parseTourConfig(null); state = null; features = null;
}

function onStartRequest() {
  if (config.mode !== 'off' && !active) setTimeout(() => startTour({ automatic: false }), 150);
}

function setAvailable(available) {
  if (available) {
    document.documentElement.setAttribute(AVAILABLE_ATTRIBUTE, 'available');
    window.addEventListener(START_EVENT, onStartRequest);
  } else {
    document.documentElement.removeAttribute(AVAILABLE_ATTRIBUTE);
    window.removeEventListener(START_EVENT, onStartRequest);
  }
}

// ── Account menu entry ───────────────────────────────────────────────────────

function removeMenuEntry() { document.getElementById('gc-tour-menu-item')?.remove(); }

function syncMenuEntry() {
  if (config.mode === 'off') return;
  const settings = document.querySelector(SETTINGS_SELECTOR);
  const menu = settings?.closest('[role="menu"]');
  if (!menu || menu.querySelector('#gc-tour-menu-item')) return;
  const item = element('div', settings.className || 'select-item text-sm');
  item.id = 'gc-tour-menu-item';
  item.setAttribute('role', 'menuitem');
  item.tabIndex = 0;
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [name, value] of Object.entries({ viewBox: '0 0 24 24', width: '16', height: '16', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', class: 'icon-md' })) icon.setAttribute(name, value);
  for (const d of ['M12 3v18', 'M5 6h11l3 3-3 3H5z', 'M19 14H9l-3 3 3 3']) {
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', d); icon.append(path);
  }
  item.append(icon, document.createTextNode('Rondleiding'));
  const open = event => {
    event.preventDefault(); event.stopPropagation();
    // Close the native menu the way a user would, then start once it is gone.
    document.querySelector('[data-testid="nav-user"]')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    setTimeout(() => startTour({ automatic: false }), 150);
  };
  item.addEventListener('click', open);
  item.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') open(event);
    // Arrow keys keep working between this entry and the native ones around it.
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
      const next = items[items.indexOf(item) + (event.key === 'ArrowDown' ? 1 : -1)];
      if (next) { event.preventDefault(); event.stopPropagation(); next.focus(); }
    }
  });
  settings.after(item);
  // The native menu moves between its own entries only; let the arrow keys stop at this one too.
  if (!menu.hasAttribute('data-gc-tour-keys')) {
    menu.setAttribute('data-gc-tour-keys', 'true');
    menu.addEventListener('keydown', event => {
      const own = menu.querySelector('#gc-tour-menu-item');
      const current = document.activeElement;
      if (!own || current === own || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      const items = Array.from(menu.querySelectorAll('[role="menuitem"]'));
      const neighbour = items[items.indexOf(own) + (event.key === 'ArrowDown' ? -1 : 1)];
      if (neighbour && current === neighbour) { event.preventDefault(); event.stopPropagation(); own.focus(); }
    }, true);
  }
}

function watchAccountMenu() {
  if (menuObserver) return;
  menuObserver = new MutationObserver(syncMenuEntry);
  menuObserver.observe(document.body, { childList: true, subtree: true });
  syncMenuEntry();
}

// ── The tour itself ──────────────────────────────────────────────────────────

// A part that is still on the page but cannot be seen, such as the list of conversations while the
// sidebar is folded in: LibreChat keeps it, transparent and marked aria-hidden, next to the narrow bar.
function concealed(node) {
  if (node.closest('[aria-hidden="true"], [inert]')) return true;
  for (let current = node; current && current !== document.documentElement; current = current.parentElement) {
    if (window.getComputedStyle(current).opacity === '0') return true;
  }
  return false;
}

function inView(node) {
  if (!node || !node.isConnected || node.hidden) return false;
  const style = window.getComputedStyle(node);
  if (style.display === 'none' || style.visibility === 'hidden') return false;
  if (concealed(node)) return false;
  const rect = node.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && rect.right > 0 && rect.bottom > 0 && rect.left < window.innerWidth && rect.top < window.innerHeight;
}

function firstTarget(step) {
  if (!step.targets) return null;
  for (const selector of step.targets) {
    const node = document.querySelector(selector);
    if (!inView(node)) continue;
    const block = step.closest ? node.closest(step.closest) : null;
    return block && inView(block) ? block : node;
  }
  return null;
}

function buildPages() {
  if (scope.kind !== 'chat') {
    // Own texts of the organisation, per screen, or the defaults.
    const own = config.content.pages || {};
    const text = id => own[scope.kind === 'app' ? appPageId(scope.id, id) : id] || {};
    const pages = scopeSteps().filter(step => !step.targets || firstTarget(step)).map(step => ({ kind: 'step', step: { ...step, ...text(step.id) } }));
    const apps = offeredApps();
    if (apps.length) pages.push({ kind: 'choice', step: { ...START_CHOICE, ...text(START_CHOICE.id) }, apps });
    if (pages.length) pages[pages.length - 1].last = true;
    return pages;
  }
  // Titles and texts come from the publication (own texts of the organisation) or the defaults.
  const content = config.content;
  const pages = TOUR_STEPS.filter(step => !step.targets || firstTarget(step)).map(step => ({ kind: 'step', step: { ...step, ...content.steps[step.id] } }));
  if (config.quiz) {
    pages[0].step.text += ` ${content.quizIntro}`;
    content.questions.forEach((question, index) => pages.push({ kind: 'quiz', question, index, total: content.questions.length }));
  }
  pages.push({ kind: 'step', step: { id: 'klaar', ...content.done }, last: true });
  return pages;
}

// Pages of "Wat is er nieuw": an opening page when there is more than one item, then one page per item.
// An item stays in the tour when its target is out of view; the window is then in the middle.
function newsPages(items) {
  const content = config.content.whatsNew;
  const pages = items.map(item => ({ kind: 'step', news: true, step: { ...item, ...content.items[item.id], id: whatsNewId(item) } }));
  if (pages.length > 1) pages.unshift({ kind: 'step', news: true, intro: true, step: { id: 'nieuw-intro', ...content.intro } });
  return pages;
}

// Without `steps` and `news` this is the whole tour; with them only those, as a short "new" tour.
export function startTour({ automatic = false, steps = null, news = null } = {}) {
  if (active || config.mode === 'off') return false;
  loadStyles();
  const root = element('div', 'gc-tour');
  root.id = 'gc-tour';
  const spot = element('div', 'gc-tour-spot');
  const dialog = element('div', 'gc-tour-dialog');
  dialog.id = 'gc-tour-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'gc-tour-title');
  dialog.setAttribute('aria-describedby', 'gc-tour-body');
  dialog.tabIndex = -1;
  root.append(spot, dialog);
  document.body.append(root);

  const update = !!(steps || news);
  const pages = update
    ? [...(steps || []).map(step => ({ kind: 'step', step: { ...step, ...config.content.steps[step.id] } })), ...newsPages(news || [])]
    : buildPages();
  if (update) pages[pages.length - 1].last = true;
  if (!pages.length) { root.remove(); return false; }
  active = {
    root, spot, dialog, automatic, update, index: 0, target: null, firstTime: !state?.done,
    pages,
    answers: new Map(), firstTry: 0, returnFocus: document.activeElement, prompted: false,
    chosen: new Set(offeredApps().map(app => app.id)),
    watch: setInterval(reposition, 250),
  };
  window.addEventListener('resize', reposition);
  window.addEventListener('scroll', reposition, true);
  document.addEventListener('keydown', onKeydown, true);
  document.addEventListener('focusin', keepFocus, true);
  render();
  return true;
}

// `through`: only the pages up to this one count as seen. That is the case when someone takes an
// example question into the chat halfway: the items after it come back on the next visit.
export function closeTour({ finished = true, through = null } = {}) {
  const tour = active;
  if (!tour) return;
  active = null;
  clearInterval(tour.watch);
  window.removeEventListener('resize', reposition);
  window.removeEventListener('scroll', reposition, true);
  document.removeEventListener('keydown', onKeydown, true);
  document.removeEventListener('focusin', keepFocus, true);
  tour.root.remove();
  // Finishing and skipping both count: the tour does not come back by itself.
  if (finished && state && scope.kind === 'start') {
    // Skipped before the choice: the apps keep their own tour, as if all were chosen.
    const choice = tour.pages.find(page => page.kind === 'choice');
    const reached = choice && tour.pages[tour.index] === choice;
    const offered = offeredApps().map(app => app.id);
    state.record({ seen: startChoiceSeen(offered, reached ? [...tour.chosen] : offered) });
  } else if (finished && state && scope.kind === 'app') {
    state.record({ seen: [appTourId(scope.id)] });
  } else if (finished && state) {
    const pages = through === null ? tour.pages : tour.pages.slice(0, through + 1);
    const shown = pages.filter(page => page.kind === 'step' && !page.intro).map(page => page.step.id);
    // Someone who just had the whole tour for the first time knows the chat as it is now: what is on
    // for them does not come back as new. Something that is off stays unseen and comes when it goes on.
    if (!tour.update && tour.firstTime) for (const item of WHATS_NEW) if (whatsNewAvailable(item, features)) shown.push(whatsNewId(item));
    state.record({ done: true, seen: seenAfterTour(TOUR_STEPS, shown, step => !!firstTarget(step), !tour.update) });
  }
  // An example question was put in the message box: that is where the user goes on.
  const input = tour.prompted ? chatInput() : null;
  if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  else if (tour.returnFocus?.isConnected && typeof tour.returnFocus.focus === 'function') tour.returnFocus.focus();
  else document.querySelector('#prompt-textarea')?.focus?.();
}

function onKeydown(event) {
  if (!active) return;
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeTour(); return; }
  if (event.key !== 'Tab') return;
  const items = focusable();
  if (!items.length) { event.preventDefault(); active.dialog.focus(); return; }
  const first = items[0], last = items[items.length - 1];
  const current = document.activeElement;
  if (event.shiftKey && (current === first || !active.dialog.contains(current))) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && (current === last || !active.dialog.contains(current))) { event.preventDefault(); first.focus(); }
}

function keepFocus(event) {
  if (active && !active.dialog.contains(event.target)) active.dialog.focus();
}

function focusable() {
  return Array.from(active.dialog.querySelectorAll('button:not([disabled]),input:not([disabled])'));
}

function go(delta) {
  const tour = active;
  if (!tour) return;
  let next = tour.index + delta;
  // A target can disappear while the tour runs (a panel that closes): pass over that step.
  while (next > 0 && next < tour.pages.length - 1 && tour.pages[next].kind === 'step' && !tour.pages[next].news && tour.pages[next].step.targets && !firstTarget(tour.pages[next].step)) next += delta;
  if (next < 0) return;
  if (next >= tour.pages.length) { closeTour(); return; }
  tour.index = next;
  render();
}

function button(label, className, onClick) {
  const node = element('button', className, label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

function render() {
  const tour = active;
  const page = tour.pages[tour.index];
  const total = tour.pages.length;
  const dialog = tour.dialog;
  dialog.replaceChildren();

  const isStep = item => item.kind === 'step' || item.kind === 'choice';
  const steps = tour.pages.filter(isStep).length;
  const counter = page.kind === 'quiz'
    ? `Vraag ${page.index + 1} van ${page.total}`
    : `Stap ${tour.pages.slice(0, tour.index + 1).filter(isStep).length} van ${steps}`;
  const head = element('div', 'gc-tour-head');
  const label = element('span', 'gc-tour-counter');
  if (tour.update) label.append(element('span', 'gc-tour-new', 'Nieuw'));
  if (!tour.update || total > 1) label.append(document.createTextNode(counter));
  head.append(label);
  const close = button('', 'gc-tour-close', () => closeTour());
  close.setAttribute('aria-label', 'Rondleiding sluiten');
  close.append(element('span', null, '×'));
  close.firstChild.setAttribute('aria-hidden', 'true');
  head.append(close);
  const progress = element('div', 'gc-tour-progress');
  const bar = element('div', 'gc-tour-progress-bar');
  bar.style.width = `${Math.round(((tour.index + 1) / total) * 100)}%`;
  progress.append(bar);
  dialog.append(head, progress);

  const title = element('h2', 'gc-tour-title');
  title.id = 'gc-tour-title';
  const body = element('div', 'gc-tour-body');
  body.id = 'gc-tour-body';
  dialog.append(title, body);

  const nextLabel = page.last ? (tour.update && total === 1 ? 'Begrepen' : 'Afronden') : tour.index === 0 && !tour.update && !page.step?.targets ? 'Start rondleiding' : 'Volgende';
  const next = button(nextLabel, 'gc-tour-button gc-tour-primary', () => go(1));

  if (page.kind === 'quiz') {
    title.textContent = page.question.question;
    renderQuestion(tour, page, body, next);
    tour.target = null;
  } else if (page.kind === 'choice') {
    title.textContent = fillText(page.step.title, appName());
    body.append(element('p', null, fillText(page.step.text, appName())));
    renderChoice(tour, page, body);
    tour.target = null;
  } else {
    title.textContent = fillText(page.step.title, appName());
    body.append(element('p', null, fillText(page.step.text, appName())));
    if (page.news && page.step.prompt && chatInput()) body.append(examplePrompt(tour, page.step.prompt));
    if (page.last && config.quiz && !tour.update) {
      body.append(element('p', 'gc-tour-score', `Je had ${tour.firstTry} van de ${config.content.questions.length} vragen in één keer goed. Onthoud vooral: controleer wat de assistent schrijft, en jij blijft verantwoordelijk voor wat je ermee doet.`));
    }
    // Where to learn more, chosen by the organisation. Only in the full tour, not for a single new step.
    if (page.last && !tour.update && learning.length) {
      const section = element('section', 'gc-tour-learning');
      const heading = element('h3', 'gc-tour-learning-title', 'Meer leren over AI');
      heading.id = 'gc-tour-learning-title';
      section.setAttribute('aria-labelledby', heading.id);
      section.append(heading, learningListNode(learning, 'gc-tour-learning'));
      body.append(section);
    }
    tour.target = firstTarget(page.step);
  }

  const actions = element('div', 'gc-tour-actions');
  if (!page.last) actions.append(button('Overslaan', 'gc-tour-button gc-tour-skip', () => closeTour()));
  const group = element('div', 'gc-tour-nav');
  if (tour.index > 0) group.append(button('Vorige', 'gc-tour-button', () => go(-1)));
  group.append(next);
  actions.append(group);
  dialog.append(actions);

  dialog.classList.toggle('gc-tour-wide', page.kind === 'quiz');
  if (tour.target && typeof tour.target.scrollIntoView === 'function') tour.target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  reposition();
  // Focus the window itself so a screen reader reads the title and the text of the new step.
  dialog.focus({ preventScroll: true });
}

function chatInput() {
  for (const selector of ['#prompt-textarea', 'textarea[data-testid="text-input"]']) {
    const node = document.querySelector(selector);
    if (node instanceof HTMLTextAreaElement && !node.disabled) return node;
  }
  return null;
}

// Puts a text in LibreChat's message box the way typing would. Nothing is sent.
function fillChatInput(text) {
  const input = chatInput();
  if (!input) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
  setter.call(input, text);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.focus();
  input.setSelectionRange(text.length, text.length);
  return true;
}

// An example question for a new tool, with a button that puts it in the message box. The tour goes on
// with the next item; afterwards the question is ready to read, change and send.
function examplePrompt(tour, prompt) {
  const box = element('div', 'gc-tour-example');
  const label = element('p', 'gc-tour-example-label', 'Probeer bijvoorbeeld');
  const quote = element('blockquote', 'gc-tour-example-text', prompt);
  quote.id = 'gc-tour-example-text';
  const take = button('Zet in het invoerveld', 'gc-tour-button gc-tour-example-button', () => {
    if (!fillChatInput(prompt)) return;
    tour.prompted = true;
    go(1);
  });
  take.setAttribute('aria-describedby', 'gc-tour-example-text');
  box.append(label, quote, take);
  return box;
}

// The choice at the end of the start page tour: the chat always, the apps as the user likes.
function renderChoice(tour, page, body) {
  const group = element('fieldset', 'gc-tour-choice');
  const legend = element('legend', 'gc-tour-sr', 'Rondleidingen');
  group.append(legend);
  const option = (label, checked, disabled, onChange) => {
    const row = element('label', 'gc-tour-answer');
    const input = element('input');
    input.type = 'checkbox'; input.checked = checked; input.disabled = disabled;
    if (onChange) input.addEventListener('change', () => onChange(input.checked));
    row.append(input, element('span', null, label));
    group.append(row);
  };
  option('Chat (altijd)', true, true, null);
  for (const app of page.apps) {
    option(String(app.name || APP_TOURS[app.id].name).slice(0, 60), tour.chosen.has(app.id), false, checked => {
      if (checked) tour.chosen.add(app.id); else tour.chosen.delete(app.id);
    });
  }
  body.append(group);
}

function renderQuestion(tour, page, body, next) {
  const name = `gc-tour-question-${page.index}`;
  const group = element('div', 'gc-tour-answers');
  group.setAttribute('role', 'radiogroup');
  group.setAttribute('aria-labelledby', 'gc-tour-title');
  const feedback = element('p', 'gc-tour-feedback');
  feedback.setAttribute('role', 'status');
  feedback.hidden = true;
  const previous = tour.answers.get(page.index);
  const show = answer => {
    feedback.hidden = false;
    feedback.textContent = answer.why;
    feedback.classList.toggle('gc-tour-right', answer.correct);
    feedback.classList.toggle('gc-tour-wrong', !answer.correct);
    next.disabled = !answer.correct;
    reposition();
  };
  page.question.answers.forEach((answer, position) => {
    const label = element('label', 'gc-tour-answer');
    const input = element('input');
    input.type = 'radio'; input.name = name; input.value = String(position);
    if (previous?.position === position) input.checked = true;
    input.addEventListener('change', () => {
      const earlier = tour.answers.get(page.index);
      if (!earlier && answer.correct) tour.firstTry++;
      tour.answers.set(page.index, { position, solved: earlier?.solved || answer.correct });
      for (const other of group.querySelectorAll('.gc-tour-answer')) other.classList.remove('gc-tour-right', 'gc-tour-wrong');
      label.classList.add(answer.correct ? 'gc-tour-right' : 'gc-tour-wrong');
      show(answer);
    });
    label.append(input, element('span', null, answer.text));
    group.append(label);
  });
  body.append(group, feedback);
  // Going on requires the right answer; skipping the tour stays possible at any time.
  next.disabled = true;
  if (previous) {
    const answer = page.question.answers[previous.position];
    group.children[previous.position].classList.add(answer.correct ? 'gc-tour-right' : 'gc-tour-wrong');
    show(answer);
  }
}

function reposition() {
  const tour = active;
  if (!tour) return;
  const page = tour.pages[tour.index];
  let rect = null;
  if (page.kind === 'step' && page.step.targets) {
    if (!inView(tour.target)) tour.target = firstTarget(page.step);
    if (tour.target) rect = tour.target.getBoundingClientRect();
  }
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  if (rect) {
    const left = Math.max(0, rect.left - SPOT_PADDING), top = Math.max(0, rect.top - SPOT_PADDING);
    const right = Math.min(viewport.width, rect.right + SPOT_PADDING), bottom = Math.min(viewport.height, rect.bottom + SPOT_PADDING);
    Object.assign(tour.spot.style, { left: `${left}px`, top: `${top}px`, width: `${right - left}px`, height: `${bottom - top}px` });
    tour.spot.classList.remove('gc-tour-spot-none');
    rect = { left, top, width: right - left, height: bottom - top };
  } else {
    Object.assign(tour.spot.style, { left: '50%', top: '50%', width: '0px', height: '0px' });
    tour.spot.classList.add('gc-tour-spot-none');
  }
  const place = placePopover(rect, { width: tour.dialog.offsetWidth, height: tour.dialog.offsetHeight }, viewport);
  tour.dialog.style.left = `${place.left}px`;
  tour.dialog.style.top = `${place.top}px`;
  tour.dialog.setAttribute('data-side', place.side);
}
