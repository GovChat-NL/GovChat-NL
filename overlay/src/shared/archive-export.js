// "Bewaren voor het archief" boven een geopend gesprek (docs/archief.md).
// Downloadt het gesprek als ZIP met Markdown, JSON en metagegevens volgens
// MDTO, zodat de medewerker het in het DMS van de organisatie vastlegt.
// GovChat-NL verwijdert gesprekken na de bewaartermijn; dit is de weg om
// vast te houden wat bewaard moet blijven. LibreChat's eigen knoppen en
// state worden niet aangeraakt. De beheerder kan de knop uitzetten.
import { attachTooltip, chatHeader, headerActionHost, styleHeaderAction } from "./header-actions.js?v=20261209-header-controls";
import { librechatFetch } from "./librechat-api.js";

const ID = "gc-archive-btn";
const LABEL = "Bewaren voor het archief";
const API = "/govchat-api/archief";
let button = null, scheduled = false, busy = false;
// Of de beheerder de knop aan heeft staan: onbekend (null), true of false.
// Op de inlogpagina lukt de vraag nog niet; dan proberen we het later opnieuw.
let enabled = null, asking = false, nextTry = 0;

/** Het gesprek in de adresbalk, of null voor een nieuw gesprek of een app. */
export function conversationIdFromPath(pathname) {
  const match = /^\/c\/([A-Za-z0-9_-]{1,100})\/?$/.exec(pathname || "");
  return match && match[1] !== "new" ? match[1] : null;
}

/** Bestandsnaam uit Content-Disposition, met voorkeur voor de UTF-8-vorm. */
export function filenameFrom(header, fallback = "gesprek (archief).zip") {
  const value = String(header || "");
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(value)?.[1];
  if (encoded) { try { return decodeURIComponent(encoded); } catch { /* val terug */ } }
  return /filename="([^"]+)"/i.exec(value)?.[1] || fallback;
}

function icon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", width: "20", height: "20", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(name, value);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M20.25 7.5l-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5M10 11.625h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z");
  svg.append(path);
  return svg;
}

function notify(message) {
  const note = document.createElement("div");
  note.className = "gc-continue-notice"; note.setAttribute("role", "status"); note.textContent = message;
  document.body.append(note);
  setTimeout(() => note.remove(), 7000);
}

async function download() {
  const id = conversationIdFromPath(window.location.pathname);
  if (id) await downloadConversationArchive(id, button);
}

/** Ook gebruikt door apps met een eigen scherm, zoals het Beleidskompas. */
export async function downloadConversationArchive(id, trigger = null) {
  if (!id) { notify("Start eerst een gesprek; daarna kun je het bewaren voor het archief."); return; }
  if (busy) return;
  busy = true; trigger?.setAttribute("aria-busy", "true");
  try {
    const response = await librechatFetch(`${API}/gesprek/${encodeURIComponent(id)}`);
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error?.message || "Het gesprek kon niet worden klaargezet voor het archief.");
    }
    const url = URL.createObjectURL(await response.blob());
    const link = document.createElement("a");
    link.href = url; link.download = filenameFrom(response.headers.get("Content-Disposition"));
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
    notify("Het gesprek is gedownload als pakket voor het archief. Leg het vast in het DMS; GovChat verwijdert gesprekken na de bewaartermijn.");
  } catch (error) {
    notify(error.message || "Het gesprek kon niet worden klaargezet voor het archief.");
  } finally {
    busy = false; trigger?.removeAttribute("aria-busy");
  }
}

async function askEnabled() {
  if (asking || Date.now() < nextTry) return;
  asking = true;
  try {
    const response = await librechatFetch(`${API}/config`);
    if (response.ok) enabled = (await response.json())?.knop === true;
    else if (response.status === 404) enabled = false;
    else nextTry = Date.now() + 30000;
  } catch {
    nextTry = Date.now() + 30000;
  } finally {
    asking = false;
  }
  if (enabled) schedule();
}

function schedule() { if (!scheduled) { scheduled = true; requestAnimationFrame(place); } }

function place() {
  scheduled = false;
  const header = chatHeader();
  const host = headerActionHost();
  const onConversation = Boolean(conversationIdFromPath(window.location.pathname));
  if (onConversation && enabled === null) void askEnabled();
  const show = Boolean(enabled && onConversation && host);
  if (!show) { button?.remove(); return; }
  if (!button) {
    button = document.createElement("button");
    button.type = "button"; button.id = ID;
    button.setAttribute("aria-label", LABEL);
    button.append(icon());
    button.addEventListener("click", download);
  }
  if (button.parentElement !== host) host.prepend(button);
  styleHeaderAction(button, header);
  attachTooltip(button, LABEL);
}

export function initializeArchiveExport() {
  if (window.__govchatArchiveExportInitialized) return;
  window.__govchatArchiveExportInitialized = true;
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("popstate", schedule);
  schedule();
}
