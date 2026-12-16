// Mededeling aan gebruikers: een korte balk boven de chat, het startscherm en de
// apps. De tekst komt uit het beheerpaneel (zie docs/mededelingen.md) en wordt als
// platte tekst geplaatst. Start zichzelf; zonder mededeling gebeurt er niets.
const SOURCE = "/govchat-overlay/announcement.json";
const DISMISSED_KEY = "gc_announcement_dismissed";
const REFRESH_MS = 5 * 60 * 1000;
const LEVELS = { info: "Mededeling", waarschuwing: "Let op", storing: "Storing" };
const MAX_TIMER_MS = 2 ** 31 - 1;

// De browser vertrouwt het bestand niet blind: alleen een bekende vorm wordt getoond.
export function validAnnouncement(data) {
  if (!data || typeof data !== "object" || data.version !== 1 || data.enabled !== true) return null;
  if (typeof data.id !== "string" || !/^[a-f0-9]{8,64}$/.test(data.id)) return null;
  if (typeof data.text !== "string" || !data.text.trim() || data.text.length > 400) return null;
  if (!Object.hasOwn(LEVELS, data.level)) return null;
  const moment = (value) => (value === null || value === undefined ? null : typeof value === "string" && !Number.isNaN(Date.parse(value)) ? Date.parse(value) : NaN);
  const startsAt = moment(data.startsAt), endsAt = moment(data.endsAt);
  if (Number.isNaN(startsAt) || Number.isNaN(endsAt)) return null;
  let link = null;
  if (data.link !== null && data.link !== undefined) {
    const { url, label } = data.link;
    if (typeof url !== "string" || typeof label !== "string" || !label.trim() || label.length > 60) return null;
    const internal = /^\/(?![/\\])[^\s\\]*$/.test(url);
    if (!internal && !/^https:\/\/[^\s]+$/.test(url)) return null;
    link = { url, label: label.trim(), internal };
  }
  return { id: data.id, text: data.text.trim(), level: data.level, link, startsAt, endsAt, dismissible: data.dismissible !== false };
}

// zichtbaar, of het moment (ms) waarop opnieuw gekeken moet worden.
export function visibility(announcement, now, dismissedId) {
  if (!announcement) return { visible: false, next: null };
  if (announcement.endsAt !== null && now >= announcement.endsAt) return { visible: false, next: null };
  if (announcement.startsAt !== null && now < announcement.startsAt) return { visible: false, next: announcement.startsAt };
  if (announcement.dismissible && dismissedId === announcement.id) return { visible: false, next: null };
  return { visible: true, next: announcement.endsAt };
}

function dismissedId() { try { return window.localStorage.getItem(DISMISSED_KEY); } catch { return null; } }
function rememberDismissed(id) { try { window.localStorage.setItem(DISMISSED_KEY, id); } catch { /* alleen voor deze pagina weggeklikt */ } }

let current = null;
let timer = null;
let observer = null;

function remove() {
  observer?.disconnect(); observer = null;
  document.getElementById("gc-announcement")?.remove();
  document.documentElement.classList.remove("gc-has-announcement");
  document.documentElement.style.removeProperty("--gc-announcement-height");
}

function build(announcement) {
  const bar = document.createElement("div");
  bar.id = "gc-announcement";
  bar.className = `gc-announcement gc-announcement--${announcement.level}`;
  bar.dataset.announcementId = announcement.id;
  // Een storing wordt direct voorgelezen; de rest wacht tot de schermlezer klaar is.
  bar.setAttribute("role", announcement.level === "storing" ? "alert" : "status");
  const text = document.createElement("p");
  text.className = "gc-announcement__text";
  const label = document.createElement("strong");
  label.textContent = `${LEVELS[announcement.level]}: `;
  text.append(label, document.createTextNode(announcement.text));
  if (announcement.link) {
    const link = document.createElement("a");
    link.className = "gc-announcement__link";
    link.textContent = announcement.link.label;
    link.href = announcement.link.url;
    if (!announcement.link.internal) { link.target = "_blank"; link.rel = "noopener noreferrer"; }
    text.append(" ", link);
  }
  bar.append(text);
  if (announcement.dismissible) {
    const close = document.createElement("button");
    close.type = "button";
    close.className = "gc-announcement__close";
    close.setAttribute("aria-label", "Mededeling sluiten");
    close.textContent = "✕";
    close.addEventListener("click", () => { rememberDismissed(announcement.id); update(); });
    bar.append(close);
  }
  return bar;
}

function show(announcement) {
  const existing = document.getElementById("gc-announcement");
  if (existing?.dataset.announcementId === announcement.id) return;
  remove();
  if (!document.querySelector("link[data-gc-announcement]")) {
    const css = document.createElement("link");
    css.rel = "stylesheet"; css.href = new URL("./announcement.css?v=20261216-1", import.meta.url).href; css.setAttribute("data-gc-announcement", "");
    document.head.append(css);
  }
  const bar = build(announcement);
  document.body.prepend(bar);
  document.documentElement.classList.add("gc-has-announcement");
  // De pagina schuift precies de hoogte van de balk op, ook als de tekst over meer regels loopt.
  const measure = () => document.documentElement.style.setProperty("--gc-announcement-height", `${Math.ceil(bar.getBoundingClientRect().height)}px`);
  measure();
  if (typeof ResizeObserver === "function") { observer = new ResizeObserver(measure); observer.observe(bar); }
}

function update() {
  clearTimeout(timer); timer = null;
  const now = Date.now();
  const state = visibility(current, now, dismissedId());
  if (state.visible) show(current); else remove();
  if (state.next !== null) timer = setTimeout(update, Math.min(MAX_TIMER_MS, Math.max(1000, state.next - now)));
}

async function refresh() {
  try {
    const response = await fetch(SOURCE, { cache: "no-cache", credentials: "omit" });
    current = response.ok ? validAnnouncement(await response.json()) : null;
  } catch { current = null; }
  update();
}

function start() {
  if (window.__govchatAnnouncementStarted) return;
  window.__govchatAnnouncementStarted = true;
  refresh();
  setInterval(refresh, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") refresh(); });
  // Een ander tabblad klikte de mededeling weg.
  window.addEventListener("storage", (event) => { if (event.key === DISMISSED_KEY) update(); });
}

if (typeof document !== "undefined") {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
}
