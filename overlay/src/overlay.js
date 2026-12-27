/**
 * GovChat overlay for LibreChat (no fork).
 * Injected into LibreChat's pages by nginx as an ES module, served as
 * /govchat-overlay/src/overlay.js.
 */
import { escapeHTML, escapeAttr } from "./shared/html.js";
import { initializeManual, openHelpModal as showHelpModal, closeHelpModal, manualRouteCheck, scheduleManualAuto, suspendManual } from "./shared/help.js?v=20261216-leren";
import "./launcher.js?v=20261209-header-controls";
import { deliverChatHandoff } from "./shared/app-handoff.js?v=20261216-3";
import { initializeChatContinue } from "./shared/chat-continue.js?v=20261216-2";
import { initializeArchiveExport } from "./shared/archive-export.js?v=20261218-1";
// Grafiekblokken in chatberichten; start zichzelf en doet niets als de grafiektool uit staat.
import "./shared/charts.js?v=20261215-1";
import { initializeFilePreview } from "./shared/file-preview.js?v=20261215-1";
import { initializeSourceLinks } from "./shared/source-links.js?v=20261215-1";
import { loadAppAccess, createAccess } from "./shared/app-access.js?v=20261216-1";
import { initializeTour, scheduleTourAuto, suspendTour } from "./shared/tour.js?v=20261218-2";
// Procesdiagramblokken in chatberichten; start zichzelf en doet niets als de diagramtool uit staat.
import "./shared/diagrams.js?v=20261215-1";
// Mededeling van de beheerder boven de pagina; start zichzelf en doet niets zonder mededeling.
import "./shared/announcement.js?v=20261216-1";
import { initializeChatErrorReferences } from "./shared/chat-error-reference.js?v=20261216-1";
import { initializeFeedbackSuggestions } from "./shared/feedback-suggestion.js?v=20261218-1";
import { initializeFeedbackForm, openFeedbackForm, feedbackFormEnabled } from "./shared/feedback-form.js?v=20261227-1";
import { initializeChatMask } from "./shared/chat-mask.js?v=20261218-2";

// Files made by the assistant open in a preview panel; independent of the launcher and its state.
initializeFilePreview();

(function () {
  "use strict";
  if (window.__govchatOverlayInitialized) return;
  window.__govchatOverlayInitialized = true;
  // Clickable kennisbank sources work in every mode, also without the app launcher.
  initializeSourceLinks();
  const launcherOnly = new URL(import.meta.url).searchParams.get("minimal") === "1";
  // Dedicated pages next to LibreChat that host the launcher themselves.
  const launcherMount = new URL(import.meta.url).searchParams.get("mount");
  // Referentiecode onder een foutmelding in de chat; niet op de eigen pagina's van de apps.
  if (!launcherMount) initializeChatErrorReferences();
  // Voorgestelde feedback onder een antwoord dat niet goed ging; doet niets als de beheerder het niet aanzette.
  if (!launcherMount) void initializeFeedbackSuggestions();
  // Feedback en ideeën: een knop in de kopregel van de chat en een regel in het appmenu; doet niets als de beheerder het niet aanzette.
  void initializeFeedbackForm({ headerButton: !launcherMount });
  // Schakelaar "Persoonsgegevens verbergen" boven het invoerveld; doet niets als de beheerder hem niet aanzet.
  if (!launcherMount) initializeChatMask();
  const dedicatedLauncher = launcherOnly && ["versimpelaar", "transcriptie", "vertaler", "anonimiseren", "alt-teksten"].includes(launcherMount);

  const CONFIG = {
    appsUrl: "/govchat-overlay/apps.json",
    appName: window.GOVCHAT_BRANDING?.appName || document.title || "GovChat-NL",
    // sessionStorage key for the app requested via the URL
    // (see rememberRequestedScreen).
    requestedScreenStorageKey: "gc_requested_screen",
  };

  // Random part of a transcript session id. Taken from the browser's
  // cryptographic generator so that ids cannot be predicted.
  function randomSuffix() {
    const bytes = new Uint8Array(6);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => (b % 36).toString(36)).join("");
  }

  // Only web addresses may be opened from the apps configuration; a
  // javascript: or data: address is ignored.
  function webUrl(url) {
    try {
      return ["http:", "https:"].includes(new URL(url || "", window.location.href).protocol) ? url || "" : "";
    } catch {
      return "";
    }
  }

  let appsData = null;
  // Until the answer is in, nothing counts as limited; loadAppsConfig replaces this.
  let appAccess = createAccess([], []);
  let overlayActive = false;
  let launcherShortcutBound = false;
  // App id that the URL asked for, until the overlay is active and can
  // open it.
  let requestedScreenId = null;

  // The start page, and its id as a requested screen (see
  // requestScreenAfterLogin).
  const START_PAGE_ID = "start";
  const START_PAGE_URL = "/start/";

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }

  function init() {
    if (launcherOnly) { observeRouteChanges(); refreshOverlayState(); return; }
    rememberRequestedScreen();
    if (forwardToStartPage()) return;
    deliverChatHandoff();
    void initializeChatContinue();
    initializeArchiveExport();
    observeRouteChanges();
    refreshOverlayState();
  }

  // /c/new?app=<id> opens the app with that id, the way its tile says. The
  // query cannot be read at the moment the overlay activates: when LibreChat
  // sets up a new conversation it rewrites the address to a bare /c/new (see
  // useNewConvo in its client), and that happens first. So the requested
  // app is stored in sessionStorage on page load and on every in-page
  // navigation while the overlay is inactive (including the navigation after
  // a login), and read back once the overlay is active.
  function rememberRequestedScreen() {
    const id = new URLSearchParams(window.location.search).get("app");
    if (!id) return;
    try {
      sessionStorage.setItem(CONFIG.requestedScreenStorageKey, id);
    } catch {
      // If the browser blocks storage, only the deep link stops working;
      // the rest of the overlay is unaffected.
    }
  }

  function takeRequestedScreen() {
    try {
      const id = sessionStorage.getItem(CONFIG.requestedScreenStorageKey);
      sessionStorage.removeItem(CONFIG.requestedScreenStorageKey);
      return id || null;
    } catch {
      return null;
    }
  }

  // LibreChat opens the chat after a login, while users should land on the
  // app their redirect asks for, or otherwise on the start page. The chat
  // cannot tell that a login just happened, so the requested screen is
  // stored while the login page is open. An app stored before the login
  // takes precedence.
  function requestScreenAfterLogin() {
    if (!window.location.pathname.toLowerCase().startsWith("/login")) return;
    try {
      if (!sessionStorage.getItem(CONFIG.requestedScreenStorageKey)) {
        sessionStorage.setItem(CONFIG.requestedScreenStorageKey, appInLoginRedirect() || START_PAGE_ID);
      }
    } catch {
      // Without storage the user simply lands in the chat.
    }
  }

  // The app in the address LibreChat opens after the login
  // (redirect_to=/c/new?app=<id>). It has to be known before the login,
  // because a single sign-on login returns to the root first and the
  // start page would be opened from there.
  function appInLoginRedirect() {
    const redirectTo = new URLSearchParams(window.location.search).get("redirect_to");
    if (!redirectTo) return null;
    try {
      return new URL(redirectTo, window.location.origin).searchParams.get("app");
    } catch {
      return null;
    }
  }

  // Opens the start page without waiting for the chat to load. The root is
  // included because a single sign-on login returns there. The start page
  // verifies the login itself and redirects to the chat when it is disabled.
  function forwardToStartPage() {
    const path = window.location.pathname;
    if (path !== "/" && !isMainAppRoute(path)) return false;
    try {
      if (sessionStorage.getItem(CONFIG.requestedScreenStorageKey) !== START_PAGE_ID) return false;
    } catch {
      return false;
    }
    takeRequestedScreen();
    window.location.replace(startPageUrl());
    return true;
  }

  function isAuthRoute(pathname) {
    const p = (pathname || "").toLowerCase();
    return (
      p.includes("/login") ||
      p.includes("/register") ||
      p.includes("/forgot") ||
      p.includes("/reset") ||
      p.includes("/verify")
    );
  }

  function isMainAppRoute(pathname) {
    const p = (pathname || "").toLowerCase();
    // LibreChat hoofdscherm (gesprekken) draait standaard onder /c/*
    return p === "/c" || p.startsWith("/c/");
  }

  function shouldActivateOverlay() {
    const path = window.location.pathname;
    if (isAuthRoute(path)) return false;
    if (dedicatedLauncher && path === `/${launcherMount}/` && document.querySelector(`[data-govchat-launcher-mount="${launcherMount}"]`)) return true;
    if (!isMainAppRoute(path)) return false;
    if (isLoginScreenVisible()) return false;
    if (!hasLoggedInUIMarkers()) return false;
    return true;
  }

  function refreshOverlayState() {
    manualRouteCheck();
    rewriteHelpFaqMenuLink();

    if (!launcherOnly) requestScreenAfterLogin();

    const shouldBeActive = shouldActivateOverlay();
    if (shouldBeActive && !overlayActive) {
      overlayActive = true;
      requestedScreenId = launcherOnly ? null : takeRequestedScreen();
      createButtons();
      Promise.all([loadHelpContent(), loadAppsConfig()])
        .then(openRequestedScreen)
        .catch((err) => {
          console.warn("GovChat overlay: could not load its configuration or open the requested screen.", err);
        });
      return;
    }
    if (shouldBeActive && overlayActive) createButtons();
    if (!shouldBeActive && overlayActive) {
      overlayActive = false;
      suspendManual();
      suspendTour();
      removeButtonsAndModals();
    }
  }

  function rewriteHelpFaqMenuLink() {
    const normalize = (s) =>
      (s || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();

    // Strictly target only the "Help & FAQ" item.
    document.querySelectorAll("a, button, [role='menuitem']").forEach((el) => {
      if (el.hasAttribute("data-govchat-manual-menu")) return;
      const label = normalize(el.textContent);
      if (label !== "help & faq") return;

      if (el.tagName === "A") {
        el.setAttribute("href", "/manual");
        el.removeAttribute("target");
      }

      if (el.getAttribute("data-govchat-helpfaq") === "1") return;
      el.setAttribute("data-govchat-helpfaq", "1");
      el.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!shouldActivateOverlay()) return;
        // The shared modal authenticates/rechecks the current API on every open;
        // disabled or unavailable content never falls back to public help assets.
        openHelpModal();
      });
    });
  }

  function isLoginScreenVisible() {
    // Hard gate: zolang een zichtbaar wachtwoordveld aanwezig is, nooit overlay tonen.
    const passwordInput = document.querySelector('input[type="password"]');
    if (passwordInput && isVisible(passwordInput)) return true;

    const emailInput = document.querySelector('input[type="email"]');
    if (emailInput && isVisible(emailInput)) {
      const submitBtn = document.querySelector('button[type="submit"], input[type="submit"]');
      if (submitBtn && isVisible(submitBtn)) return true;
    }

    return false;
  }

  function hasLoggedInUIMarkers() {
    return Boolean(
      // Betrouwbaarste marker: user menu rechtsboven na succesvolle login.
      document.querySelector('button[aria-label="User Menu"]') ||
        document.querySelector('button[aria-haspopup="menu"] img')?.closest("button") ||
        document.querySelector('textarea[data-testid="text-input"]')
    );
  }

  function isVisible(el) {
    if (!el) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function observeRouteChanges() {
    const _pushState = history.pushState;
    const _replaceState = history.replaceState;

    history.pushState = function () {
      _pushState.apply(this, arguments);
      if (!overlayActive) rememberRequestedScreen();
      if (!launcherOnly && forwardToStartPage()) return;
      refreshOverlayState();
    };
    history.replaceState = function () {
      _replaceState.apply(this, arguments);
      if (!overlayActive) rememberRequestedScreen();
      if (!launcherOnly && forwardToStartPage()) return;
      refreshOverlayState();
    };

    window.addEventListener("popstate", refreshOverlayState);
    window.addEventListener("hashchange", refreshOverlayState);

    setInterval(refreshOverlayState, 1000);
  }

  function removeButtonsAndModals() {
    const ownedScroll = ['gc-app-backdrop', 'gc-iframe', 'gc-vs'].some(id => document.getElementById(id));
    closeHelpModal();
    [
      "gc-help-btn",
      "gc-launcher-btn",
      "gc-feedback-dialog",
      "gc-help-backdrop",
      "gc-app-backdrop",
      "gc-iframe",
      "gc-vs",
    ].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.remove();
    });
    if (ownedScroll) document.body.style.overflow = "";
  }

  function createButtons() {
    if (!document.getElementById("gc-launcher-btn")) {
      const launcherBtn = document.createElement("button");
      launcherBtn.id = "gc-launcher-btn";
      launcherBtn.type = "button";
      launcherBtn.setAttribute("aria-label", "Apps openen");
      launcherBtn.setAttribute("aria-haspopup", "dialog");
      launcherBtn.setAttribute("aria-controls", "gc-app-backdrop");
      launcherBtn.setAttribute("aria-expanded", "false");
      launcherBtn.innerHTML = `
        <svg class="gc-launcher-grid-icon" xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <rect x="3" y="3" width="4" height="4" rx="0.8"></rect>
          <rect x="10" y="3" width="4" height="4" rx="0.8"></rect>
          <rect x="17" y="3" width="4" height="4" rx="0.8"></rect>
          <rect x="3" y="10" width="4" height="4" rx="0.8"></rect>
          <rect x="10" y="10" width="4" height="4" rx="0.8"></rect>
          <rect x="17" y="10" width="4" height="4" rx="0.8"></rect>
          <rect x="3" y="17" width="4" height="4" rx="0.8"></rect>
          <rect x="10" y="17" width="4" height="4" rx="0.8"></rect>
          <rect x="17" y="17" width="4" height="4" rx="0.8"></rect>
        </svg>`;
      launcherBtn.addEventListener("click", openAppLauncher);
      document.body.appendChild(launcherBtn);
    }
    if (!launcherShortcutBound) {
      launcherShortcutBound = true;
      document.addEventListener("keydown", onLauncherShortcut);
    }
    window.GovChatLauncher.placeButton(document.getElementById("gc-launcher-btn"));
    if (appsData?.enabled === false) document.getElementById("gc-launcher-btn").hidden = true;
  }

  // The tour for new users goes first: while it is about to start, the manual does not open by
  // itself as well. It starts after the header buttons it points at are in place.
  async function loadHelpContent() {
    const tourStarts = launcherOnly ? false : await initializeTour({ auto: !requestedScreenId }).catch(() => false);
    await initializeManual({ auto: !requestedScreenId && !tourStarts, nativeEntrypoints: true });
    if (tourStarts && overlayActive) scheduleTourAuto();
  }

  function scheduleHelpModal() {
    scheduleManualAuto();
  }

  async function loadAppsConfig() {
    try {
      const resp = await fetch(CONFIG.appsUrl, { cache: "no-store" });
      appsData = resp.ok ? await resp.json() : { title: "App Launcher", enabled: false, apps: [] };
    } catch {
      appsData = { title: "App Launcher", enabled: false, apps: [] };
    }

    // Apps the administrator has limited to groups this user is not in are
    // left out everywhere: the menu, the start page link and ?app=<id>.
    appAccess = await loadAppAccess();
    appsData.apps = appAccess.filter(appsData.apps);

    if (appsData.enabled === false) {
      const btn = document.getElementById("gc-launcher-btn");
      if (btn) btn.hidden = true;
    }
  }

  // Opens the shared help modal with the overlay's own settings, so the
  // other callers in this file do not have to repeat them.
  function openHelpModal() {
    return showHelpModal();
  }

  // Ctrl+K (Cmd+K on a Mac) opens and closes the app menu from the keyboard.
  const IS_MAC = /mac|iphone|ipad/i.test(navigator.userAgentData?.platform || navigator.platform || "");
  const LAUNCHER_SHORTCUT = IS_MAC ? "⌘K" : "Ctrl+K";

  function onLauncherShortcut(event) {
    if (event.key?.toLowerCase() !== "k" || event.altKey || event.shiftKey) return;
    if (IS_MAC ? !event.metaKey || event.ctrlKey : !event.ctrlKey || event.metaKey) return;
    const button = document.getElementById("gc-launcher-btn");
    if (!overlayActive || !button || button.hidden || appsData?.enabled === false) return;
    const open = document.getElementById("gc-app-backdrop");
    // Another open window (the manual, a file preview) keeps the keyboard.
    if (!open && document.querySelector("dialog[open]")) return;
    event.preventDefault();
    if (open) closeAppLauncher();
    else openAppLauncher();
  }

  // The menu hangs under its button; on a narrow screen it spans the width.
  function placeAppLauncher(menu) {
    const button = document.getElementById("gc-launcher-btn");
    const rect = button?.getBoundingClientRect();
    const anchored = rect && rect.width > 0 && window.innerWidth > 520;
    menu.classList.toggle("gc-app-anchored", Boolean(anchored));
    if (!anchored) return;
    menu.style.setProperty("--gc-app-top", `${Math.round(rect.bottom + 8)}px`);
    menu.style.setProperty("--gc-app-right", `${Math.max(8, Math.round(window.innerWidth - rect.right))}px`);
  }

  // Arrow keys, Home and End move through the apps; a letter jumps to the
  // next app whose name starts with it.
  function onAppLauncherKey(event, menu) {
    const cards = [...menu.querySelectorAll(".gc-app-card")];
    const at = cards.indexOf(document.activeElement);
    if (cards.length === 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    const columns = cards.filter((card) => card.offsetTop === cards[0].offsetTop).length || 1;
    const steps = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns };
    let next = -1;
    if (event.key in steps) next = at === -1 ? 0 : at + steps[event.key];
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = cards.length - 1;
    else if (event.key.length === 1 && /\S/.test(event.key)) {
      const letter = event.key.toLowerCase();
      const order = [...cards.slice(at + 1), ...cards.slice(0, at + 1)];
      next = cards.indexOf(order.find((card) => (card.dataset.name || "").toLowerCase().startsWith(letter)));
      if (next === -1) return;
    } else return;
    event.preventDefault();
    if (next >= 0 && next < cards.length) cards[next].focus();
  }

  function openAppLauncher() {
    if (!overlayActive || !appsData || appsData.enabled === false || !appsData.apps || document.getElementById("gc-app-backdrop")) return;

    const cards = appsData.apps
      .filter((app) => app.id !== START_PAGE_ID || startPageEnabled())
      .map((app) => {
        const here = (app.target || "blank") === "navigate" && alreadyThere(webUrl(app.url));
        return `
      <button class="gc-app-card" type="button" data-id="${escapeAttr(app.id)}" data-url="${escapeAttr(app.url)}" data-target="${escapeAttr(app.target || "blank")}" data-name="${escapeAttr(app.name || "App")}" data-desc="${escapeAttr(app.description || "")}"${here ? ' aria-current="page"' : ""}>
        <span class="gc-app-icon" aria-hidden="true">${escapeHTML(app.icon || "📦")}</span>
        <span class="gc-app-meta">
          <span class="gc-app-name">${escapeHTML(app.name || "App")}</span>
          <span class="gc-app-desc">${escapeHTML(app.description || "")}</span>
        </span>
      </button>`;
      })
      .join("");

    const hint = `Kies een app. Sneltoets: ${LAUNCHER_SHORTCUT}`;
    const backdrop = document.createElement("dialog");
    backdrop.id = "gc-app-backdrop";
    backdrop.setAttribute("aria-labelledby", "gc-app-title");
    backdrop.innerHTML = `
      <div id="gc-app-modal">
        <div class="gc-modal-head">
          <h2 id="gc-app-title">${escapeHTML(appsData.title || "Apps")}</h2>
          <button id="gc-app-close" type="button" aria-label="Apps sluiten">✕</button>
        </div>
        <div class="gc-app-grid">${cards}</div>
        <p id="gc-app-hint" aria-hidden="true">${escapeHTML(hint)}</p>
        ${feedbackFormEnabled() ? `<button id="gc-app-feedback" class="gc-app-feedback" type="button"><span class="gc-app-feedback-icon" aria-hidden="true">💡</span><span><strong>Mis je een app? Deel je idee</strong><span>Of stuur andere feedback naar de beheerders</span></span></button>` : ""}
      </div>`;

    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) closeAppLauncher();
    });
    backdrop.addEventListener("keydown", (e) => onAppLauncherKey(e, backdrop));
    document.body.appendChild(backdrop);
    const reposition = () => placeAppLauncher(backdrop);
    window.addEventListener("resize", reposition);
    backdrop.addEventListener("close", () => {
      window.removeEventListener("resize", reposition);
      backdrop.remove();
      document.getElementById("gc-launcher-btn")?.setAttribute("aria-expanded", "false");
      document.getElementById("gc-launcher-btn")?.focus();
    });
    document.getElementById("gc-launcher-btn")?.setAttribute("aria-expanded", "true");
    placeAppLauncher(backdrop);
    backdrop.showModal();

    const closeBtn = document.getElementById("gc-app-close");
    if (closeBtn) closeBtn.addEventListener("click", closeAppLauncher);
    // Het formulier opent pas als het appmenu dicht is: twee vensters over elkaar is verwarrend.
    document.getElementById("gc-app-feedback")?.addEventListener("click", () => {
      closeAppLauncher();
      void openFeedbackForm({ type: "idee" });
    });

    // The line under the apps tells what the app under the pointer or the
    // keyboard focus is for, so the tiles themselves can stay small.
    const hintLine = document.getElementById("gc-app-hint");
    const describe = (card) => {
      if (hintLine) hintLine.textContent = (card && card.dataset.desc) || hint;
    };
    backdrop.querySelectorAll(".gc-app-card").forEach((card) => {
      card.addEventListener("pointerenter", () => describe(card));
      card.addEventListener("pointerleave", () => describe(backdrop.querySelector(".gc-app-card:focus")));
      card.addEventListener("focus", () => describe(card));
      card.addEventListener("click", () => {
        const id = card.getAttribute("data-id");
        const url = card.getAttribute("data-url");
        const target = card.getAttribute("data-target");
        const app = (appsData.apps || []).find((a) => a.id === id) || { url, target };
        closeAppLauncher();
        openApp(app);
      });
    });
    // Start on the first app rather than on the close button.
    (backdrop.querySelector('.gc-app-card:not([aria-current="page"])') || backdrop.querySelector(".gc-app-card"))?.focus();
  }

  // fromUrl is true when the app was opened because the page's address
  // asked for it (a deep link) rather than by a click.
  function openApp(app, { fromUrl = false } = {}) {
    const target = app.target || "blank";
    const url = webUrl(app.url);
    // Nothing to open: without this an empty address would reload the page.
    if (!url && ["navigate", "iframe", "blank"].includes(target)) return;

    if (target === "versimpelaar") {
      if (fromUrl) window.location.replace("/versimpelaar/");
      else openVersimpelaar(app);
    } else if (target === "imagegen") {
      openImageGenerator(app);
    } else if (target === "transcriptie") {
      // The built-in live transcription view is gone. A tile saved with this
      // old target opens the Transcriptie app instead.
      if (fromUrl) window.location.replace("/transcriptie/");
      else window.location.href = "/transcriptie/";
    } else if (target === "navigate") {
      if (fromUrl) {
        // Requested in the URL rather than chosen in the App Launcher. If the
        // user is already on that page (they chose Chat on the start page),
        // only the help modal, held back while a forward was possible, is
        // still to be shown. Otherwise the current chat page is only a stop
        // on the way to the app's page, so it is replaced in the history:
        // with a normal navigation the back button would return to it, its
        // ?app=<id> would forward again, and the user could never go back.
        if (alreadyThere(url)) scheduleHelpModal();
        else window.location.replace(url);
      } else {
        window.location.href = url;
      }
    } else if (target === "iframe") {
      openIframe(url, app.name || "App");
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  // Opens the app requested in the URL once the overlay is active. The start
  // page is handled earlier, by forwardToStartPage.
  function openRequestedScreen() {
    const id = requestedScreenId;
    requestedScreenId = null;
    if (!id || !appsData) return;
    const app = (Array.isArray(appsData.apps) ? appsData.apps : []).find((a) => a && a.id === id);
    if (app) openApp(app, { fromUrl: true });
  }

  // The start page is switched on in apps.json and lists at least one app.
  function startPageEnabled() {
    const cfg = appsData.landing;
    return Boolean(cfg) && cfg.enabled !== false && Array.isArray(cfg.apps) && cfg.apps.length > 0;
  }

  // The start page, told which conversation the user was in (if any), so
  // its chat tile can take them back into it.
  function startPageUrl() {
    const path = window.location.pathname;
    const inConversation = /^\/c\/(?!new$)[^/]+/i.test(path);
    return inConversation ? `${START_PAGE_URL}?chat=${encodeURIComponent(path)}` : START_PAGE_URL;
  }

  // True when the link points at the page we are on: the same path, or both
  // the chat (any conversation counts as the chat).
  function alreadyThere(url) {
    try {
      const target = new URL(url, window.location.origin).pathname;
      const here = window.location.pathname;
      const isChat = (p) => /^\/c(\/|$)/i.test(p);
      return target === here || (isChat(target) && isChat(here));
    } catch {
      return false;
    }
  }

  function closeAppLauncher() {
    const el = document.getElementById("gc-app-backdrop");
    if (el) el.close();
  }

  function openAppOverviewFromMiniApp(container) {
    if (container) container.remove();
    setTimeout(() => {
      if (overlayActive) openAppLauncher();
    }, 40);
  }

  function openIframe(url, title) {
    if (document.getElementById("gc-iframe")) return;
    const container = document.createElement("div");
    container.id = "gc-iframe";
    container.innerHTML = `
      <div class="gc-iframe-head">
        <div class="gc-mini-head-left">
          <button id="gc-iframe-back" class="gc-mini-nav-btn" type="button">← Overzicht</button>
          <strong>${escapeHTML(title)}</strong>
        </div>
        <button id="gc-iframe-close">✕</button>
      </div>
      <iframe src="${escapeAttr(url)}" title="${escapeAttr(title)}"></iframe>`;
    document.body.appendChild(container);
    document.getElementById("gc-iframe-back")?.addEventListener("click", () => openAppOverviewFromMiniApp(container));
    document.getElementById("gc-iframe-close")?.addEventListener("click", () => container.remove());
  }

  function openVersimpelaar() {
    window.location.href = "/versimpelaar/";
  }

  function openImageGenerator(app) {
    if (document.getElementById("gc-img")) return;

    const apiBase = String(app.config?.image_jobs_api || app.url || "").trim();

    const container = document.createElement("div");
    container.id = "gc-img";
    container.innerHTML = `
      <div class="gc-img-head">
        <div class="gc-mini-head-left">
          <button id="gc-img-back" class="gc-mini-nav-btn" type="button">← Overzicht</button>
          <strong>Afbeeldingen maken</strong>
        </div>
        <button id="gc-img-close" type="button" aria-label="Sluiten">✕</button>
      </div>
      <div class="gc-img-intro">
        Beschrijf wat je wilt zien. Het maken kan even duren. Hieronder zie je hoe ver het is.
      </div>
      <div class="gc-img-form-row">
        <label for="gc-img-prompt">Beschrijving</label>
        <textarea id="gc-img-prompt" placeholder="Bijvoorbeeld: een fietspad langs een rivier bij zonsopgang, als aquarel."></textarea>
      </div>
      <div class="gc-img-grid">
        <label for="gc-img-size">Formaat
          <select id="gc-img-size">
            <option value="1024x1024" selected>Vierkant (1024 × 1024)</option>
            <option value="1536x1024">Liggend (1536 × 1024)</option>
            <option value="1024x1536">Staand (1024 × 1536)</option>
          </select>
        </label>
        <label for="gc-img-quality">Kwaliteit
          <select id="gc-img-quality">
            <option value="standard" selected>Standaard</option>
            <option value="hd">Hoog (duurt langer)</option>
          </select>
        </label>
      </div>
      <div class="gc-img-actions">
        <button id="gc-img-run" type="button">Afbeelding maken</button>
      </div>
      <div id="gc-img-status" class="gc-img-status" data-kind="idle" role="status" aria-live="polite">
        <span class="gc-spinner" aria-hidden="true" style="display:none"></span>
        <span class="gc-img-status-text">Nog geen afbeelding gemaakt.</span>
      </div>
      <div id="gc-img-result" class="gc-img-result" hidden>
        <div class="gc-img-preview-wrap">
          <img id="gc-img-preview" alt="Gemaakte afbeelding" />
        </div>
        <div class="gc-img-links">
          <a id="gc-img-open" href="#" target="_blank" rel="noopener noreferrer">Open afbeelding in nieuw tabblad</a>
          <button id="gc-img-copy-md" type="button">Kopieer als Markdown</button>
        </div>
      </div>`;

    document.body.appendChild(container);

    const closeBtn = document.getElementById("gc-img-close");
    const backBtn = document.getElementById("gc-img-back");
    const promptEl = document.getElementById("gc-img-prompt");
    const sizeEl = document.getElementById("gc-img-size");
    const qualityEl = document.getElementById("gc-img-quality");
    const runBtn = document.getElementById("gc-img-run");
    const statusEl = document.getElementById("gc-img-status");
    const resultEl = document.getElementById("gc-img-result");
    const previewEl = document.getElementById("gc-img-preview");
    const openEl = document.getElementById("gc-img-open");
    const copyMdBtn = document.getElementById("gc-img-copy-md");

    let pollingTimer = null;
    let lastMarkdown = "";

    function clearPolling() {
      if (pollingTimer) {
        clearTimeout(pollingTimer);
        pollingTimer = null;
      }
    }

    function closeModal() {
      clearPolling();
      container.remove();
    }

    function setStatus(text, kind = "info") {
      if (!statusEl) return;
      statusEl.dataset.kind = kind;
      const textEl = statusEl.querySelector(".gc-img-status-text");
      if (textEl) textEl.textContent = text || "";
      const spinner = statusEl.querySelector(".gc-spinner");
      if (spinner) {
        spinner.style.display = kind === "success" || kind === "error" ? "none" : "inline-block";
      }
    }

    function getAuthHeaders() {
      return { "Content-Type": "application/json" };
    }

    function isTerminalStatus(s) {
      return s === "succeeded" || s === "failed";
    }

    function renderJobResult(job) {
      const imageUrl = String(job?.image_url || "").trim();
      const markdown = String(job?.markdown || "").trim() || (imageUrl ? `![gegenereerde afbeelding](${imageUrl})` : "");
      lastMarkdown = markdown;

      if (!imageUrl) {
        if (resultEl) resultEl.hidden = true;
        return;
      }

      if (previewEl) previewEl.src = imageUrl;
      if (openEl) openEl.href = imageUrl;
      if (resultEl) resultEl.hidden = false;
    }

    async function pollJob(jobId, delayMs) {
      clearPolling();
      pollingTimer = setTimeout(async () => {
        try {
          const resp = await fetch(`${apiBase}/${encodeURIComponent(jobId)}`, {
            method: "GET",
            headers: await appAccess.headers("afbeelding-generator"),
            credentials: "same-origin",
            cache: "no-store",
          });

          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);

          const job = await resp.json();
          const status = String(job.status || "").trim();
          const message = String(job.message || "").trim();
          const errorMessage = String(job.error || "").trim();

          if (status === "failed") {
            setStatus(errorMessage || message || "Het maken van de afbeelding is mislukt. Probeer het opnieuw of pas je beschrijving aan.", "error");
            runBtn.disabled = false;
            clearPolling();
            return;
          }

          if (status === "succeeded") {
            setStatus(message || "Je afbeelding is klaar.", "success");
            renderJobResult(job);
            runBtn.disabled = false;
            clearPolling();
            return;
          }

          setStatus(message || "Je afbeelding wordt gemaakt...", "info");
          const nextDelay = Number(job.poll_after_ms) > 0 ? Number(job.poll_after_ms) : 1200;
          if (!isTerminalStatus(status)) {
            pollJob(jobId, nextDelay);
          }
        } catch (err) {
          setStatus(`De voortgang kon niet worden opgehaald: ${err.message}`, "error");
          runBtn.disabled = false;
          clearPolling();
        }
      }, Math.max(350, Number(delayMs) || 1200));
    }

    closeBtn?.addEventListener("click", closeModal);
    backBtn?.addEventListener("click", () => openAppOverviewFromMiniApp(container));

    copyMdBtn?.addEventListener("click", async () => {
      if (!lastMarkdown) {
        setStatus("Er is nog geen afbeelding om te kopiëren.", "info");
        return;
      }
      try {
        await navigator.clipboard.writeText(lastMarkdown);
        setStatus("Gekopieerd. Plak de tekst in een chatbericht of document.", "success");
      } catch {
        setStatus("Kopiëren mislukt in deze browser.", "error");
      }
    });

    runBtn?.addEventListener("click", async () => {
      const prompt = String(promptEl?.value || "").trim();
      if (!prompt) {
        setStatus("Beschrijf eerst welke afbeelding je wilt.", "error");
        return;
      }

      if (!apiBase) {
        setStatus("Afbeeldingen maken is nog niet ingesteld. Vraag je beheerder om de app in te stellen.", "error");
        return;
      }

      runBtn.disabled = true;
      if (resultEl) resultEl.hidden = true;
      setStatus("Je aanvraag wordt verstuurd...", "info");

      try {
        const resp = await fetch(apiBase, {
          method: "POST",
          headers: { ...getAuthHeaders(), ...(await appAccess.headers("afbeelding-generator")) },
          credentials: "same-origin",
          body: JSON.stringify({
            prompt,
            size: String(sizeEl?.value || "1024x1024"),
            quality: String(qualityEl?.value || "standard"),
          }),
        });

        const rawBody = await resp.text();
        let body;
        try {
          body = rawBody ? JSON.parse(rawBody) : {};
        } catch {
          body = { error: rawBody };
        }
        if (resp.status === 404) {
          // The image jobs endpoint answers 404 while the feature is switched off.
          throw Object.assign(new Error("Afbeeldingen maken staat in deze omgeving niet aan. Vraag je beheerder om het aan te zetten."), { complete: true });
        }
        if (resp.status === 401) {
          throw Object.assign(new Error("Je bent niet meer ingelogd. Vernieuw de pagina en probeer het opnieuw."), { complete: true });
        }
        if (!resp.ok) {
          const msg = String(body?.error || body?.message || `HTTP ${resp.status}`).trim();
          throw new Error(msg || `HTTP ${resp.status}`);
        }

        const jobId = String(body.job_id || "").trim();
        if (!jobId) throw new Error("De server gaf geen geldig antwoord.");

        const firstMessage = String(body.message || "").trim() || "Je afbeelding staat in de wachtrij.";
        setStatus(firstMessage, "info");

        const firstDelay = Number(body.poll_after_ms) > 0 ? Number(body.poll_after_ms) : 1200;
        pollJob(jobId, firstDelay);
      } catch (err) {
        setStatus(err.complete ? err.message : `Het starten is mislukt: ${err.message}`, "error");
        runBtn.disabled = false;
      }
    });
  }
})();
