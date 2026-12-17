// One authenticated manual and dialog shared by chat, start and GovChat apps.
// Legacy signatures are intentional: passed raw helpData/URLs are NEVER rendered.
import { manualRequest, manualAuthBootstrap, ManualFailure, parseManualHref, failureText } from './manual-client.js';
import { preferenceScope, createManualPreferences } from './manual-preferences.js';
import { node, articleNode, manualButtonIcon, loadManualStyles } from './manual-render.js?v=20261216-leren';
import { syncManualEntrypoints, cleanupManualEntrypoints } from './manual-entrypoints.js?v=20261209-header-controls';
import { loadLearningLinks, learningListNode } from './learning-links.js?v=20261216-1';
import { installManualResize } from './manual-resize.js?v=20261216-tour';
import { captureManualComposer, prepareManualHandoff } from './manual-handoff.js';
import { projectManualTools } from './manual-tools.js';

let config = { enabled: false, autoOpen: 'never', revision: '' };
let authenticated = false, prefs = null, booting = null;
let dialog = null, toc = null, active = null, operation = 0;
let route = '', lastCheck = 0, autoTimer = null, manualWins = false;
let lifecycle = 0, checking = null, autoBusy = false;
let checkingContent = false;
let bootstrapFailure = null;
let getDocument = browserDocument;
let pendingDeepLink = typeof window !== 'undefined' ? parseManualHref(window.location.pathname + window.location.search) : null;
let hooks = false;
let printCleanup = null;
let identity = null;
const competingDialog = () => document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open],#gc-app-backdrop,#gc-iframe,#gc-vs,#gc-img,#gc-tr');
const authRoute = () => /^\/(login|register|forgot-password|reset-password|verify|oauth)(\/|$)/.test(window.location.pathname);
function clearPrint() { printCleanup?.(); printCleanup = null; document.getElementById('gc-manual-print')?.remove(); }

export function isManualEnabled() { return authenticated && config.enabled === true; }
export async function fetchHelpContent() { // compatibility: metadata only, never legacy assets
  try { const value = await manualRequest('config'); return value.enabled ? value : null; } catch { return null; }
}

function updateEntrypoints() {
  document.documentElement.setAttribute('data-govchat-manual-revision', isManualEnabled() ? config.revision : '');
  syncManualEntrypoints({ enabled: isManualEnabled(), open: target => openManual(target), getDocument, onError: () => {} });
  for (const entry of document.querySelectorAll('[data-gc-manual-entry]')) entry.hidden = !isManualEnabled();
  window.dispatchEvent(new CustomEvent('govchat:manual-config', { detail: { enabled: isManualEnabled() } }));
}

export async function initializeManual({ auto = true } = {}) {
  loadManualStyles();
  if (!hooks) {
    hooks = true;
    document.addEventListener('click', citationClick, true);
    window.addEventListener('focus', () => { if (authenticated) recheckManual(false, true); });
    window.addEventListener('popstate', () => manualRouteCheck());
  }
  if (!booting) {
    const generation = lifecycle;
    booting = (async () => {
    try {
      // Verify both identity and config after the standard shared refresh flow.
      const id = await manualAuthBootstrap();
      const scope = await preferenceScope(id, window.location.origin);
      if (generation !== lifecycle) return config;
      let local, session;
      try { local = window.localStorage; session = window.sessionStorage; } catch { /* disabled storage */ }
      prefs = createManualPreferences(scope, local, session);
      bootstrapFailure = null;
      authenticated = true;
      identity = id;
      await recheckManual(true);
      if (generation !== lifecycle) return config;
      route = window.location.pathname + window.location.search;
      if (pendingDeepLink) {
        const target = pendingDeepLink; pendingDeepLink = null;
        await openManual(target);
      } else if (auto) scheduleManualAuto();
    } catch (error) { if (generation === lifecycle) { bootstrapFailure = error; authenticated = false; config = { enabled: false }; updateEntrypoints(); } }
    return config;
    })().finally(() => { if (generation === lifecycle) booting = null; });
  }
  return booting;
}

export function suspendManual() {
  lifecycle++; checking = null; booting = null; prefs = null; manualWins = false; pendingDeepLink = null;
  bootstrapFailure = null;
  authenticated = false; identity = null; config = { enabled: false }; clearTimeout(autoTimer);
  toc = null; active = null;
  operation++; closeHelpModal(); cleanupManualEntrypoints(); updateEntrypoints();
}

export async function recheckManual(force = false, refreshContent = false) {
  if (!authenticated) return config;
  if (checking) { checkingContent ||= refreshContent; return checking; }
  if (!force && Date.now() - lastCheck < 1500) return config;
  lastCheck = Date.now();
  checkingContent = refreshContent;
  const generation = lifecycle;
  const owner = dialog;
  if (owner) setAccessBusy(owner, true);
  checking = (async () => {
  try {
    const next = await manualRequest('config');
    if (generation !== lifecycle) return config;
    const changed = next.revision !== config.revision || next.enabled !== config.enabled;
    config = next;
    if (checkingContent || changed) clearPrint();
    updatePreferences();
    // Contextual error indexes are scoped to the latest read lifecycle, never a
    // cross-route cache of formerly permitted articles.
    getDocument = options => browserDocument(options);
    // Adapter identity replacement drops only contextual indexes. Keep the
    // native trigger connected so async opening can restore keyboard focus.
    if (changed) {
      clearPrint();
      toc = null; active = null; operation++;
      if (dialog) { dialog.resizer.cancel(); dialog.tools.replaceChildren(); dialog.toolsSignature = null; }
      if (dialog) {
        clearNavigation(dialog); dialog.article.replaceChildren();
        if (!next.enabled) { dialog.title.textContent = 'Handleiding'; dialog.article.append(node('p', failureText({ code: 'MANUAL_DISABLED' }))); }
        status(next.enabled ? 'De handleiding is gewijzigd. Kies een actueel onderwerp; de vorige passage is niet meer getoond.' : failureText({ code: 'MANUAL_DISABLED' }));
        if (next.enabled) await loadToc();
      }
    } else if (checkingContent && dialog && next.enabled) {
      // Keep the verified view/scroll while checking; mutations are blocked.
      // One authenticated document validates TOC, passage and tools together.
      if (await manualAuthBootstrap() !== identity) throw new ManualFailure('UNAUTHORIZED');
      const document = await browserDocument();
      if (dialog !== owner || generation !== lifecycle) return config;
      if (!document.enabled) throw new ManualFailure('MANUAL_DISABLED');
      if (document.revision !== next.revision) throw new ManualFailure('REVISION_CHANGED');
      const previous = active, scroll = owner.article.scrollTop;
      const sections = userSections(document);
      const navChanged = JSON.stringify(sections) !== JSON.stringify(toc?.sections);
      toc = { ...document, sections, errorCategories: [], passages: [] };
      if (owner.title.textContent !== document.title) owner.title.textContent = document.title;
      const passage = document.passages.find(item => item.id === previous);
      if (previous && !passage) {
        active = null; operation++; owner.article.replaceChildren(); owner.passageSignature = null;
        status('Dit onderwerp is voor jouw account niet meer zichtbaar. Kies een actueel onderwerp.');
      } else if (passage && JSON.stringify(passage) !== owner.passageSignature) {
        renderPassage(passage, next.revision, false, false); owner.article.scrollTop = scroll;
      }
      if (navChanged || (previous && !passage)) renderNav();
      await loadTools(owner, operation, generation, document);
    }
  } catch (error) {
    if (error?.code === 'CANCELLED') return config;
    if (generation !== lifecycle) return config;
    clearPrint();
    config = { enabled: false }; toc = null; active = null; operation++;
    if (error?.code === 'UNAUTHORIZED') { authenticated = false; identity = null; prefs = null; }
    cleanupManualEntrypoints();
    if (dialog) { dialog.resizer.cancel(); dialog.title.textContent = 'Handleiding'; dialog.tools.replaceChildren(); dialog.toolsSignature = null; clearNavigation(dialog); dialog.article.replaceChildren(node('h2', 'Handleiding niet beschikbaar'), node('p', failureText(error))); status(failureText(error)); }
  }
  updateEntrypoints();
  return config;
  })();
  const pending = checking;
  try { return await pending; } finally { if (checking === pending) checking = null; if (dialog === owner && owner) setAccessBusy(owner, false); }
}

function setAccessBusy(owner, busy) {
  owner.validating = busy;
  owner.modal.setAttribute('aria-busy', String(busy));
  // Do not disable close/overview controls, only access-dependent mutations.
  for (const root of [owner.nav, owner.article, owner.tools]) for (const button of root.querySelectorAll('button')) {
    if (button.classList.contains('gc-manual-tools-toggle') || button.classList.contains('gc-manual-tools-close') || button.classList.contains('gc-manual-nav-close')) continue;
    if (busy && !button.disabled) { button.setAttribute('data-access-disabled', 'true'); button.disabled = true; }
    else if (!busy && button.hasAttribute('data-access-disabled')) { button.removeAttribute('data-access-disabled'); button.disabled = false; }
  }
}

// Called from the existing overlay route loop: DOM sync is idempotent, network
// rechecks only on actual route transitions, focus and explicit opening.
export function manualRouteCheck() {
  if (authRoute()) { if (authenticated) suspendManual(); return; }
  if (!authenticated) return;
  const next = window.location.pathname + window.location.search;
  if (next !== route) {
    route = next;
    const target = parseManualHref(next);
    if (target) openManual(target);
    else recheckManual(false, true);
  }
  syncManualEntrypoints({ enabled: isManualEnabled(), open: target => openManual(target), getDocument, onError: () => {} });
}

export function scheduleManualAuto() {
  clearTimeout(autoTimer);
  if (authRoute() || !isManualEnabled() || manualWins || !prefs?.shouldOpen(config.autoOpen, config.revision)) return;
  autoTimer = setTimeout(() => {
    // Do not wait/poll above someone else's dialog or app. A later manual click
    // remains available; storage denial disables auto across full page routes.
    if (authRoute() || manualWins || dialog || competingDialog()) return;
    if (!autoBusy) openManual({}, { automatic: true });
  }, 350);
}

function citationClick(event) {
  const link = event.target.closest?.('a[href]');
  if (!link || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const target = parseManualHref(link.getAttribute('href'));
  if (!target) return;
  event.preventDefault(); event.stopPropagation();
  // Intercepting only compiler-canonical links is not claiming the citation is
  // valid. /get under CURRENT context/revision is the authority before render.
  openManual(target);
}

export function openHelpModal(_legacyData, _legacyOptions) { return openManual(); }

export async function openManual(target = {}, { automatic = false } = {}) {
  const trigger = document.activeElement;
  const focusKind = trigger?.getAttribute?.('data-govchat-manual-owned');
  const focusHost = focusKind ? trigger.parentElement : null;
  const focusReturn = trigger?.hasAttribute?.('data-govchat-manual-menu') ? document.querySelector('[data-testid="nav-user"]') || trigger : trigger;
  if (!automatic) { manualWins = true; prefs?.cancelAuto(); clearTimeout(autoTimer); }
  if (!authenticated) await initializeManual({ auto: false });
  const generation = lifecycle;
  const current = await recheckManual(true);
  if (generation !== lifecycle) return;
  if (automatic && (authRoute() || !current.enabled || !prefs?.shouldOpen(current.autoOpen, current.revision))) return;
  if (automatic) {
    // A public enabled flag alone does not authorize a popup. Preflight the
    // authenticated, filtered TOC before interrupting the user's screen.
    autoBusy = true;
    try {
      const permitted = await manualRequest('toc');
      if (generation !== lifecycle || manualWins || dialog || !isManualEnabled() || !prefs?.shouldOpen(config.autoOpen, config.revision) || permitted.revision !== config.revision ||
           authRoute() || competingDialog()) return;
    } catch { prefs?.cancelAuto(); return; } finally { autoBusy = false; }
  }
  ensureDialog({ focusReturn, focusHost, focusKind });
  const serial = ++operation;
  if (!current.enabled) { clearNavigation(dialog); dialog.article.replaceChildren(); status(failureText(bootstrapFailure || { code: 'MANUAL_DISABLED' })); return; }
  prefs?.opened(current.revision);
  updatePreferences();
  status('Handleiding laden…');
  try {
    const openingDocument = await loadToc();
    if (!dialog || serial !== operation) return;
    if (target.id) await navigate(target.id, target.revision || current.revision, true, openingDocument);
    else if (target.toc) { dialog.article.replaceChildren(node('h2', 'Kies een onderwerp')); active = null; renderNav(); status('Kies een actueel onderwerp.'); }
    else if (!active) {
      if (toc.sections[0]) await navigate(toc.sections[0].id, toc.revision, true, openingDocument);
      else status('Er zijn geen onderwerpen zichtbaar voor jouw account.');
    } else status('');
  } catch (error) { if (dialog && serial === operation) showFailure(error); }
}

function ensureDialog({ focusReturn = document.activeElement, focusHost = null, focusKind = null } = {}) {
  if (dialog) return;
  const overflow = document.body.style.overflow;
  const backdrop = node('div', null, { id: 'gc-manual-backdrop', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'gc-manual-title' });
  const modal = node('section', null, { id: 'gc-manual-modal', tabindex: '-1', 'data-manual-layout': '20261216-tour' });
  const header = node('header', null, { class: 'gc-manual-header' });
  const title = node('h1', 'Handleiding', { id: 'gc-manual-title' });
  const actions = node('div', null, { class: 'gc-manual-actions' });
  const tools = node('section', null, { class: 'gc-manual-tools', 'aria-label': 'Beschikbare tools' });
  const navToggle = node('button', 'Inhoudsopgave', { type: 'button', 'aria-label': 'Inhoudsopgave', 'aria-controls': 'gc-manual-nav', 'aria-expanded': 'false', class: 'gc-manual-nav-toggle' });
  const full = node('button', 'Volledig scherm', { type: 'button', 'aria-pressed': 'false', class: 'gc-manual-full-toggle' });
  const print = node('button', 'Print / PDF', { type: 'button', class: 'gc-manual-print-toggle' });
  full.replaceChildren(manualButtonIcon('expand'), node('span', 'Volledig scherm'));
  print.replaceChildren(manualButtonIcon('print'), node('span', 'Print / PDF'));
  const tour = tourButton('gc-manual-tour-toggle');
  const close = node('button', '×', { type: 'button', class: 'gc-manual-close', 'aria-label': 'Handleiding sluiten', title: 'Handleiding sluiten' });
  const leading = node('div', null, { class: 'gc-manual-header-leading' });
  leading.append(navToggle, title);
  actions.append(full, print, tour, tools, close); header.append(leading, actions);
  const intro = node('p', null, { class: 'gc-manual-intro' });
  const introText = node('span', 'Je kunt ook je vraag aan de chatbot stellen. Antwoorden op basis van deze handleiding zijn alleen beschikbaar als de handleidingfunctie voor de chatbot is ingeschakeld.');
  const dismissIntro = node('button', '×', { type: 'button', class: 'gc-manual-intro-dismiss', 'aria-label': 'Melding over de chatbot verbergen', title: 'Melding verbergen' });
  dismissIntro.addEventListener('click', event => {
    event.stopPropagation(); intro.hidden = true; modal.focus({ preventScroll: true });
  });
  intro.append(introText, dismissIntro);
  const message = node('p', '', { role: 'status', 'aria-live': 'polite', 'aria-atomic': 'true', class: 'gc-manual-status' });
  const body = node('div', null, { class: 'gc-manual-body' });
  const nav = node('nav', null, { id: 'gc-manual-nav', 'aria-label': 'Inhoudsopgave handleiding' });
  const navHeader = node('div', null, { class: 'gc-manual-nav-header' });
  const navClose = node('button', '×', { type: 'button', class: 'gc-manual-nav-close', 'aria-label': 'Inhoudsopgave sluiten' });
  navHeader.append(node('h2', 'Onderwerpen'), navClose);
  const navList = node('div', null, { class: 'gc-manual-nav-list', tabindex: '0', role: 'region', 'aria-label': 'Onderwerpen in de inhoudsopgave' });
  nav.append(navHeader, navList);
  const navShade = node('button', null, { type: 'button', class: 'gc-manual-nav-shade', tabindex: '-1', 'aria-label': 'Inhoudsopgave sluiten' });
  navShade.hidden = true;
  const article = node('div', null, { class: 'gc-manual-pane', tabindex: '0', 'aria-label': 'Handleidingtekst' });
  const reader = node('div', null, { class: 'gc-manual-reader' });
  article.append(intro); reader.append(article); body.append(nav, reader);
  const footer = node('footer', null, { class: 'gc-manual-preferences' });
  const optLabel = node('label'); const opt = node('input', null, { type: 'checkbox' });
  optLabel.append(opt, document.createTextNode(' Niet meer automatisch openen'));
  const restore = node('button', 'Opnieuw toestaan', { type: 'button' });
  const prefNote = node('span');
  footer.append(optLabel, restore, prefNote);
  modal.append(header, message, body, footer, navShade); backdrop.append(modal);
  const inert = new Map();
  const makeInert = () => { for (const child of document.body.children) if (child !== backdrop && !inert.has(child)) { inert.set(child, child.inert); child.inert = true; } };
  document.body.append(backdrop); makeInert(); document.body.style.overflow = 'hidden';
  // Narrow observer exists only while modal is open, to inert newly mounted
  // native menus/routes. It does not fetch, scan content or poll activation.
  const observer = new MutationObserver(makeInert); observer.observe(document.body, { childList: true });
  dialog = { backdrop, modal, title, intro, tools, nav, navList, navToggle, navHeader, navClose, navShade, article, message, footer, opt, optLabel, restore, prefNote, observer, inert, focusReturn, focusHost, focusKind, overflow, drawerBackground: [header, intro, tools, message, reader, footer], desktopNavOpen: true, layoutCompact: false, openChapters: new Set(), composer: captureManualComposer(), toolsOpen: false, validating: false };
  dialog.resizer = installManualResize(modal, backdrop);
  dialog.layoutCompact = compactManual();
  setNavOpen(!dialog.layoutCompact, false);
  const toolsObserver = new ResizeObserver(() => {
    if (dialog?.modal !== modal) return;
    syncNavigationLayout();
    if (dialog.toolsOpen) setToolsOpen(true, false);
  });
  toolsObserver.observe(modal); toolsObserver.observe(header); dialog.toolsObserver = toolsObserver;
  const keydown = event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation();
      if (modal.classList.contains('gc-manual-nav-overlay')) setNavOpen(false);
      else if (dialog?.toolsOpen) setToolsOpen(false);
      else closeHelpModal();
    }
    if (event.key === 'Tab') {
      const root = modal.classList.contains('gc-manual-nav-overlay') ? nav : backdrop;
      const focusable = [...root.querySelectorAll('button,input,select,textarea,a[href],[tabindex="0"]')].filter(el => !el.disabled && !el.hidden && !el.closest('[inert]') && el.getClientRects().length);
      const first = focusable[0], last = focusable.at(-1);
      if (!first) { event.preventDefault(); modal.focus({ preventScroll: true }); }
      else if (event.shiftKey && (document.activeElement === first || !root.contains(document.activeElement))) { event.preventDefault(); last.focus({ preventScroll: true }); }
      else if (!event.shiftKey && (document.activeElement === last || !root.contains(document.activeElement))) { event.preventDefault(); first.focus({ preventScroll: true }); }
    }
  };
  dialog.keydown = keydown; document.addEventListener('keydown', keydown, true);
  dialog.focusin = () => {
    if (!dialog) return;
    if (modal.classList.contains('gc-manual-nav-overlay') && !nav.contains(document.activeElement)) navClose.focus({ preventScroll: true });
    else {
      if (dialog.toolsOpen && !tools.contains(document.activeElement)) setToolsOpen(false, false);
      if (!backdrop.contains(document.activeElement)) modal.focus({ preventScroll: true });
    }
  };
  document.addEventListener('focusin', dialog.focusin);
  dialog.toolsOutsideClick = event => {
    if (dialog?.toolsOpen && !tools.contains(event.target)) setToolsOpen(false, false);
  };
  document.addEventListener('click', dialog.toolsOutsideClick, true);
  close.addEventListener('click', closeHelpModal);
  backdrop.addEventListener('click', event => { if (event.target === backdrop) closeHelpModal(); });
  full.addEventListener('click', () => {
    const on = modal.classList.toggle('gc-manual-full'); full.setAttribute('aria-pressed', String(on));
    full.replaceChildren(manualButtonIcon(on ? 'collapse' : 'expand'), node('span', on ? 'Vensterweergave' : 'Volledig scherm'));
    dialog.resizer.sync();
  });
  navToggle.addEventListener('click', () => setNavOpen(!modal.classList.contains('gc-manual-show-nav')));
  navClose.addEventListener('click', () => setNavOpen(false));
  navShade.addEventListener('click', event => { event.stopPropagation(); setNavOpen(false); });
  print.addEventListener('click', printManual);
  opt.addEventListener('change', () => { prefs?.suppress(opt.checked); updatePreferences(); });
  restore.addEventListener('click', () => { prefs?.restore(); updatePreferences(); status('Voorkeur hersteld. Automatische opening wordt vanaf een volgende sessie opnieuw beoordeeld.'); });
  updatePreferences(); modal.focus({ preventScroll: true });
}

function compactManual() {
  return !!dialog && (window.innerWidth <= 760 || dialog.modal.getBoundingClientRect().width <= 760);
}

function syncNavigationLayout() {
  if (!dialog) return;
  const compact = compactManual();
  if (compact === dialog.layoutCompact) return;
  const focusedNav = dialog.nav.contains(document.activeElement);
  dialog.layoutCompact = compact;
  // Entering the phone/narrow layout always starts with a closed overlay.
  // Returning to desktop restores the explicit desktop sidebar preference.
  setNavOpen(compact ? false : dialog.desktopNavOpen, false);
  if (compact && focusedNav) dialog.navToggle.focus({ preventScroll: true });
}

function setNavOpen(open, focus = true) {
  if (!dialog) return;
  const on = !!open;
  const compact = compactManual(), overlay = on && compact;
  if (!compact) dialog.desktopNavOpen = on;
  if (on) setToolsOpen(false, false);
  if (on) dialog.modal.classList.add('gc-manual-show-nav'); else dialog.modal.classList.remove('gc-manual-show-nav');
  if (overlay) dialog.modal.classList.add('gc-manual-nav-overlay'); else dialog.modal.classList.remove('gc-manual-nav-overlay');
  dialog.navToggle.setAttribute('aria-expanded', String(on));
  dialog.nav.inert = !on;
  dialog.navShade.hidden = !overlay;
  for (const element of dialog.drawerBackground) element.inert = overlay;
  if (on) {
    if (!dialog.nav.contains(dialog.navList)) dialog.nav.replaceChildren(dialog.navHeader, dialog.navList);
    dialog.modal.scrollTop = 0;
    renderNav(); // Scroll the selected item only once the drawer is visible.
    if (focus) (overlay ? dialog.navClose : dialog.navToggle).focus({ preventScroll: true });
  } else if (focus) dialog.navToggle.focus({ preventScroll: true });
}

function setToolsOpen(open, focus = true) {
  if (!dialog) return;
  const body = dialog.tools.querySelector('.gc-manual-tool-groups');
  const toggle = dialog.tools.querySelector('.gc-manual-tools-toggle');
  if (!body || !toggle) { dialog.toolsOpen = false; return; }
  const on = !!open;
  if (on) {
    if (compactManual()) setNavOpen(false, false);
    // Keep the anchored menu inside even a narrow or short manual window.
    const modal = dialog.modal.getBoundingClientRect(), anchor = toggle.getBoundingClientRect();
    const width = Math.max(1, Math.min(360, modal.width - 32));
    const left = Math.max(modal.left + 16, Math.min(anchor.left + anchor.width - width, modal.left + modal.width - width - 16));
    body.style.width = `${width}px`; body.style.left = `${left - anchor.left}px`;
    body.style.maxHeight = `${Math.max(96, Math.min(420, modal.top + modal.height - anchor.top - anchor.height - 16))}px`;
  }
  dialog.toolsOpen = on; body.hidden = !on;
  toggle.setAttribute('aria-expanded', String(on));
  if (!on && focus) toggle.focus({ preventScroll: true });
}

function updatePreferences() {
  if (!dialog) return;
  dialog.footer.hidden = !isManualEnabled() || config.autoOpen === 'never';
  dialog.opt.checked = prefs?.optOut === true;
  dialog.optLabel.hidden = dialog.opt.checked;
  dialog.opt.disabled = !prefs?.available;
  dialog.restore.disabled = !prefs?.available;
  dialog.restore.hidden = !prefs?.optOut;
  dialog.prefNote.textContent = !prefs?.available ? 'Browseropslag niet beschikbaar: automatisch openen staat uit.' : dialog.opt.checked ? 'Automatisch openen staat uit.' : '';
  dialog.prefNote.hidden = !!prefs?.available && !dialog.opt.checked;
}

export function closeHelpModal() {
  clearPrint();
  if (!dialog) return;
  const previous = dialog; dialog = null; active = null; ++operation;
  previous.observer.disconnect();
  previous.toolsObserver.disconnect();
  previous.resizer.destroy(); previous.composer = null;
  document.removeEventListener('keydown', previous.keydown, true); document.removeEventListener('focusin', previous.focusin);
  document.removeEventListener('click', previous.toolsOutsideClick, true);
  previous.backdrop.remove();
  for (const [element, value] of previous.inert) element.inert = value;
  document.body.style.overflow = previous.overflow;
  const restoredTrigger = previous.focusReturn?.isConnected ? previous.focusReturn : previous.focusHost?.isConnected && previous.focusKind ? previous.focusHost.querySelector('[data-govchat-manual-owned]') : null;
  restoredTrigger?.focus({ preventScroll: true });
}

function status(text) {
  if (!dialog) return;
  dialog.message.textContent = text;
  // Keep the status out of layout for both loading and success announcements.
  dialog.message.classList.add('gc-manual-status-quiet');
}

// The browser never consumes the agent's error catalog, even if an older or
// malformed response still includes it. TOC entries need not carry a kind.
function userSections(document) {
  const excluded = new Set((document.errorCategories || []).flatMap(category => [category.id, ...(category.articles || []).map(article => article.id)]));
  for (const passage of document.passages || []) if (!userKind(passage) || passage.hiddenReasons) excluded.add(passage.id);
  const visible = passage => passage && !excluded.has(passage.id) && !passage.hiddenReasons && (!passage.kind || userKind(passage));
  return (document.sections || []).filter(visible).map(section => ({ ...section, items: (section.items || []).filter(visible) }));
}
function userKind(passage) { return ['chapters', 'topics'].includes(passage?.kind); }
function userPassages(document) { return userSections(document).flatMap(section => [section, ...section.items]); }
async function browserDocument(options) {
  const result = await manualRequest('document', {}, options);
  const sections = userSections(result), ids = new Set(sections.flatMap(section => [section, ...section.items]).map(passage => passage.id));
  return { ...result, sections, errorCategories: [], passages: (result.passages || []).filter(passage => ids.has(passage.id) && userKind(passage) && !passage.hiddenReasons) };
}

async function loadToc() {
  const owner = dialog, serial = operation, generation = lifecycle;
  // One fresh authenticated read validates TOC, tools and the opening passage
  // together. It is local to this operation, never a cross-open access cache.
  const current = await browserDocument();
  if (!dialog || dialog !== owner || serial !== operation || generation !== lifecycle) throw new ManualFailure('CANCELLED');
  if (current.revision !== config.revision) throw new ManualFailure('REVISION_CHANGED');
  toc = { ...current, sections: userSections(current), errorCategories: [], passages: [] };
  dialog.title.textContent = current.title;
  renderNav();
  await loadTools(owner, serial, generation, current);
  return current;
}

async function loadTools(owner, serial, generation, verifiedDocument = null) {
  try {
    const document = verifiedDocument || await browserDocument();
    if (dialog !== owner || serial !== operation || generation !== lifecycle) return;
    if (!isManualEnabled() || !document.enabled) throw new ManualFailure('MANUAL_DISABLED');
    if (document.revision !== config.revision) throw new ManualFailure('REVISION_CHANGED');
    const docIds = new Set(userPassages(document).map(passage => passage.id));
    const ids = new Set(userPassages(toc).filter(passage => docIds.has(passage.id)).map(passage => passage.id));
    // Plain list mode: show only permitted, configured tools. Health and
    // availability labels are deliberately not part of the visible projection.
    const tools = projectManualTools(document, ids)?.filter(tool => tool.navigable).map(tool => ({
      id: tool.id, category: tool.category, name: tool.name, passageId: tool.passageId,
    })) || null;
    const unknownCategories = tools ? ['action', 'retrieval'].filter(category => document.tools.some(tool => tool.category === category && tool.status === 'unknown')) : [];
    const signature = JSON.stringify({ tools, unknownCategories });
    if (signature === owner.toolsSignature) return;
    owner.toolsSignature = signature;
    const scroll = owner.tools.querySelector('.gc-manual-tool-groups')?.scrollTop || 0;
    const toggle = node('button', 'Beschikbare tools', {
      type: 'button', class: 'gc-manual-tools-toggle', 'aria-label': 'Beschikbare tools', 'aria-expanded': String(owner.toolsOpen), 'aria-controls': 'gc-manual-tool-groups' });
    toggle.replaceChildren(manualButtonIcon('wrench'), node('span', 'Beschikbare tools'));
    const heading = node('h2'); heading.append(toggle);
    const body = node('div', null, { id: 'gc-manual-tool-groups', class: 'gc-manual-tool-groups', role: 'region', 'aria-label': 'Kies een beschikbare tool' });
    const panelHeader = node('div', null, { class: 'gc-manual-tools-header' });
    const panelClose = node('button', '×', { type: 'button', class: 'gc-manual-tools-close', 'aria-label': 'Tooloverzicht sluiten' });
    panelClose.addEventListener('click', () => setToolsOpen(false));
    panelHeader.append(node('h2', 'Beschikbare tools'), panelClose); body.append(panelHeader);
    body.hidden = !owner.toolsOpen;
    toggle.addEventListener('click', event => { event.stopPropagation(); setToolsOpen(!owner.toolsOpen, false); });
    toggle.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
      event.preventDefault(); setToolsOpen(true, false);
      const entries = [...body.querySelectorAll('.gc-manual-tool button')].filter(button => !button.disabled);
      (event.key === 'ArrowUp' ? entries.at(-1) : entries[0])?.focus({ preventScroll: true });
    });
    body.addEventListener('keydown', event => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const entries = [...body.querySelectorAll('.gc-manual-tool button')].filter(button => !button.disabled);
      if (!entries.length) return;
      event.preventDefault();
      const index = entries.indexOf((owner.modal.ownerDocument || globalThis.document).activeElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
      entries[next].focus();
    });
    owner.tools.replaceChildren(heading, body);
    if (!tools) {
      body.append(node('p', 'Tooloverzicht niet beschikbaar.'));
      if (owner.toolsOpen) setToolsOpen(true, false);
      return;
    }
    for (const [category, title] of [['action', 'Tools'], ['retrieval', 'Informatie ophalen']]) {
      const entries = tools.filter(tool => tool.category === category);
      const group = node('section', null, { class: 'gc-manual-tool-group', 'data-tool-category': category });
      group.append(node('h3', title));
      if (!entries.length) group.append(node('p', unknownCategories.includes(category)
        ? 'De beschikbaarheid van tools kon niet worden vastgesteld.' : 'Geen tools beschikbaar.'));
      for (const tool of entries) {
        const row = node('div', null, { class: 'gc-manual-tool' });
        const name = node('button', tool.name, { type: 'button', 'aria-label': tool.name });
        name.addEventListener('click', event => { event.stopPropagation(); setToolsOpen(false, false); navigate(tool.passageId, document.revision); });
        row.append(name);
        group.append(row);
      }
      body.append(group);
    }
    body.scrollTop = scroll;
    if (owner.toolsOpen) setToolsOpen(true, false);
    if (owner.validating) setAccessBusy(owner, true);
   } catch (error) { if (dialog === owner && serial === operation && generation === lifecycle) throw error; }
}

function passageButton(passage, revision, className = '') {
  const button = node('button', passage.title, { type: 'button', class: className, 'data-manual-id': passage.id });
  button.addEventListener('click', event => { event.stopPropagation(); navigate(passage.id, revision); });
  return button;
}

function clearNavigation(owner) {
  owner.navList.replaceChildren();
  owner.nav.replaceChildren(owner.navHeader, owner.navList);
}

function renderNav() {
  if (!dialog || !toc) return;
  const scroll = dialog.navList.scrollTop;
  dialog.navList.replaceChildren();
  for (const section of toc.sections) {
    const group = node('div', null, { class: 'gc-manual-nav-group' });
    const heading = node('h2');
    const children = node('div', null, { id: `gc-manual-children-${section.id}` });
    children.hidden = !dialog.openChapters.has(section.id);
    const chapter = node('button', section.title, { type: 'button', class: 'gc-manual-chapter', 'data-manual-id': section.id,
      'aria-expanded': String(!children.hidden), 'aria-controls': children.id });
    chapter.addEventListener('click', event => {
      event.stopPropagation();
      if (dialog.validating) return;
      if (dialog.openChapters.has(section.id)) dialog.openChapters.delete(section.id); else dialog.openChapters.add(section.id);
      navigate(section.id, toc.revision, false);
    });
    heading.append(chapter); group.append(heading, children);
    for (const item of section.items) children.append(passageButton(item, toc.revision, 'gc-manual-topic'));
    dialog.navList.append(group);
  }
  for (const button of dialog.nav.querySelectorAll('[data-manual-id]')) if (button.getAttribute('data-manual-id') === active) button.setAttribute('aria-current', 'page');
  dialog.navList.scrollTop = scroll;
  const selected = dialog.nav.querySelector('[aria-current="page"]');
  if (selected) {
    // Scroll only this sidebar, never modal/document/native chat ancestors.
    const box = selected.getBoundingClientRect(), navBox = dialog.navList.getBoundingClientRect();
    if (box.top < navBox.top) dialog.navList.scrollTop += box.top - navBox.top;
    else if (box.bottom > navBox.bottom) dialog.navList.scrollTop += box.bottom - navBox.bottom;
  }
  if (dialog.validating) setAccessBusy(dialog, true);
}

async function navigate(id, revision, expand = true, openingDocument = null) {
  if (!dialog || dialog.validating || dialog.sending) return;
  if (active === id && toc?.revision === revision) {
    // A click back on the visible passage cancels any intervening pending read.
    if (dialog.article.getAttribute('aria-busy') === 'true') {
      operation++; dialog.article.setAttribute('aria-busy', 'false');
      const passage = toc.sections.flatMap(section => [section, ...section.items]).find(item => item.id === id);
      status(`Geopend: ${passage?.title || ''}`);
    }
    renderNav(); showReader(); dialog.article.scrollTop = 0; return;
  }
  const serial = ++operation;
  dialog.article.setAttribute('aria-busy', 'true'); status('Passage laden…');
  try {
    if (!toc || toc.revision !== revision) throw new ManualFailure('REVISION_CHANGED');
    if (!userPassages(toc).some(passage => passage.id === id)) throw new ManualFailure('PASSAGE_NOT_FOUND');
    const result = openingDocument
      ? { revision: openingDocument.revision, passage: openingDocument.passages.find(passage => passage.id === id) }
      : await manualRequest('get', { id, revision });
    if (!dialog || dialog.validating || serial !== operation) return;
    if (result.revision !== revision || !result.passage || result.passage.hiddenReasons) throw new ManualFailure('REVISION_CHANGED');
    if (result.passage.id !== id || !userKind(result.passage)) throw new ManualFailure('PASSAGE_NOT_FOUND');
    renderPassage(result.passage, revision, expand);
  } catch (error) { if (serial === operation) showFailure(error); }
  finally { if (dialog && serial === operation) dialog.article.setAttribute('aria-busy', 'false'); }
}

function showReader() {
  if (!dialog) return;
  if (compactManual()) setNavOpen(false, false);
  // Choosing a passage returns to the same uncluttered reader on every device.
  // Authorization-only refreshes do not change the user's expansion state.
  setToolsOpen(false, false);
  dialog.article.focus({ preventScroll: true });
}

function renderPassage(passage, revision, expand = true, focus = true) {
    active = passage.id;
    dialog.passageSignature = JSON.stringify(passage);
    const chapter = toc.sections.find(section => [section, ...section.items].some(passage => passage.id === active));
    if (expand || chapter?.id !== active) dialog.openChapters.add(chapter.id);
    const article = articleNode(passage);
    const related = node('div', null, { class: 'gc-manual-related' });
    for (const ref of passage.related || []) {
      const target = userPassages(toc).find(p => p.id === ref.id);
      if (target) related.append(passageButton(target, revision));
    }
    dialog.article.replaceChildren(...[dialog.intro, article, tourAction(passage), learningAction(passage), questionAction(passage, revision), related].filter(Boolean)); dialog.article.scrollTop = 0;
    renderNav();
    if (focus) showReader(); status(`Geopend: ${passage.title}`);
}

// The tour lives in its own module (tour.js). It marks <html> when it is available for this user
// and starts on an event, so the manual can offer it without loading a second copy of it.
function tourAvailable() { return document.documentElement.getAttribute('data-gc-tour') === 'available'; }

function tourButton(className, label = 'Rondleiding') {
  const button = node('button', label, { type: 'button', class: className });
  button.replaceChildren(manualButtonIcon('tour'), node('span', label));
  button.hidden = !tourAvailable();
  button.addEventListener('click', () => {
    if (!tourAvailable()) return;
    closeHelpModal();
    window.dispatchEvent(new CustomEvent('govchat:tour-start'));
  });
  return button;
}

function tourAction(passage) {
  if (passage.id !== 'rondleiding' || !tourAvailable()) return null;
  const panel = node('section', null, { class: 'gc-manual-tour', 'aria-label': 'Rondleiding' });
  panel.append(tourButton('gc-manual-tour-start', 'Rondleiding starten'));
  return panel;
}

// "Meer leren over AI": the links the organisation chose, loaded when the topic opens. The topic
// itself only exists when there are links; an empty or unreadable list shows nothing here.
function learningAction(passage) {
  if (passage.id !== 'meer-leren-over-ai') return null;
  const panel = node('section', null, { class: 'gc-manual-learning', 'aria-label': 'Leeraanbod over AI' });
  panel.hidden = true;
  const owner = dialog;
  loadLearningLinks().then(links => {
    if (!links.length || owner !== dialog || active !== passage.id) return;
    panel.replaceChildren(learningListNode(links, 'gc-manual-learning'));
    panel.hidden = false;
  });
  return panel;
}

function questionAction(passage, revision) {
  const owner = dialog, generation = lifecycle, userId = identity;
  const panel = node('section', null, { class: 'gc-manual-question', 'aria-label': 'Vraag dit aan de chatbot' });
  const label = node('label', 'Je vraag', { for: 'gc-manual-question' });
  const input = node('input', null, { id: 'gc-manual-question', type: 'text', maxlength: '2000', placeholder: `Wat wil je weten over ${passage.title}?` });
  const ask = node('button', 'Vraag dit aan de chatbot', { type: 'button' });
  const note = node('p', '', { role: 'status', 'aria-live': 'polite' });
  panel.append(label, input, ask, note);
  const current = () => dialog === owner && !owner.validating && owner.article.getAttribute('aria-busy') !== 'true' && panel.isConnected && generation === lifecycle && active === passage.id &&
    isManualEnabled() && config.revision === revision && identity === userId;
  let busy = false;
  const prepare = async () => {
    if (busy || !current()) return;
    if (!input.value?.trim()) { note.textContent = 'Vul eerst je vraag in.'; input.focus({ preventScroll: true }); return; }
    busy = true; owner.sending = true; ask.disabled = true; panel.setAttribute('aria-busy', 'true');
    try {
      const result = await prepareManualHandoff({ session: owner.composer, userId, id: passage.id, revision, question: input.value,
        current, close: () => { if (dialog === owner) closeHelpModal(); },
        validate: async () => {
          if (await manualAuthBootstrap() !== userId) throw new ManualFailure('UNAUTHORIZED');
          const latest = await manualRequest('config');
          if (!latest.enabled) throw new ManualFailure('MANUAL_DISABLED');
          if (latest.revision !== revision) throw new ManualFailure('REVISION_CHANGED');
          const permitted = await manualRequest('toc');
          if (permitted.revision !== revision) throw new ManualFailure('REVISION_CHANGED');
          if (!userPassages(permitted).some(item => item.id === passage.id)) throw new ManualFailure('PASSAGE_NOT_FOUND');
          const verified = await manualRequest('get', { id: passage.id, revision });
          if (verified.revision !== revision) throw new ManualFailure('REVISION_CHANGED');
          if (await manualAuthBootstrap() !== userId) throw new ManualFailure('UNAUTHORIZED');
          return verified.passage;
        } });
      if (!current()) return;
      if (!result) note.textContent = 'Verzenden gestopt: je concept, account of toegang is gewijzigd, of de native chatkoppeling is niet beschikbaar. Er wordt niet automatisch opnieuw verzonden.';
    } catch (error) {
      if (current()) {
        if (error instanceof ManualFailure) showFailure(error);
        else note.textContent = 'De verzendstatus is onbekend. Controleer je gesprek; de vraag wordt niet opnieuw verzonden.';
      }
    }
    finally { busy = false; owner.sending = false; ask.disabled = owner.validating; panel.setAttribute('aria-busy', 'false'); }
  };
  ask.addEventListener('click', event => {
    event.stopPropagation();
    if (!owner.composer) { note.textContent = 'De native chatkoppeling is hier niet beschikbaar. Je gesprek blijft ongewijzigd.'; return; }
    prepare();
  });
  return panel;
}

function showFailure(error) {
  if (!dialog || error?.code === 'CANCELLED') return;
  if (['UNAUTHORIZED', 'MANUAL_DISABLED', 'MANUAL_UNAVAILABLE', 'REVISION_CHANGED'].includes(error?.code)) {
    toc = null; dialog.resizer.cancel(); dialog.tools.replaceChildren(); dialog.toolsSignature = null; clearNavigation(dialog); dialog.title.textContent = 'Handleiding';
    dialog.openChapters.clear();
    clearPrint(); cleanupManualEntrypoints();
    if (error.code === 'UNAUTHORIZED') { authenticated = false; identity = null; config = { enabled: false }; prefs = null; updateEntrypoints(); }
    else if (error.code === 'MANUAL_DISABLED') { config = { enabled: false }; updateEntrypoints(); }
  }
  active = null; dialog.article.replaceChildren(node('h2', 'Passage niet beschikbaar'), node('p', failureText(error)));
  renderNav();
  showReader();
  status(failureText(error));
  const retry = node('button', 'Actuele onderwerpen laden', { type: 'button' });
  retry.addEventListener('click', async () => { await recheckManual(true); if (isManualEnabled()) { try { await loadToc(); dialog?.article.replaceChildren(node('h2', 'Kies een actueel onderwerp')); status('Actuele onderwerpen geladen. Het oude citaat is niet opnieuw geopend.'); } catch (err) { status(failureText(err)); } } });
  dialog.article.append(retry);
}

async function printManual() {
  if (dialog?.validating || dialog?.sending) return;
  const owner = dialog, generation = lifecycle;
  clearPrint();
  status('Alle toegestane inhoud voor print laden…');
  try {
    await recheckManual(true);
    if (!isManualEnabled()) throw new ManualFailure('MANUAL_DISABLED');
    const serial = operation;
    const result = await manualRequest('document');
    if (dialog !== owner || generation !== lifecycle || serial !== operation) return;
    if (!dialog || result.revision !== config.revision || !result.enabled) throw new ManualFailure('REVISION_CHANGED');
    clearPrint();
    const print = node('section', null, { id: 'gc-manual-print' });
    print.append(node('h1', result.title), node('p', `Handleidingrevisie: ${result.revision}`));
    // Group by the authenticated compiled document, never private defaults.
    const passages = new Map(result.passages.filter(passage => userKind(passage) && !passage.hiddenReasons).map(passage => [passage.id, passage]));
    for (const section of userSections(result)) for (const item of [section, ...section.items]) {
      if (passages.has(item.id)) print.append(articleNode(passages.get(item.id), item.id === section.id ? 'h2' : 'h3'));
    }
    document.body.append(print); print.inert = false;
    const cleanup = () => { print.remove(); window.removeEventListener('afterprint', cleanup); if (printCleanup === cleanup) printCleanup = null; };
    printCleanup = cleanup;
    window.addEventListener('afterprint', cleanup);
    window.print(); status('Printweergave bevat alleen zichtbare hoofdstukken en onderwerpen, geen foutencatalogus.');
  } catch (error) { if (dialog === owner && generation === lifecycle) showFailure(error); }
}
