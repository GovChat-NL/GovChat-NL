import { applyLibreChatTheme } from "../../shared/theme.js";
import { takeDocumentHandoff } from "../../shared/document-handoff.js?v=20261215-1";
import { librechatFetch } from "../../shared/librechat-api.js";
import { createController, isActive } from "../versimpelaar/controller.js";
import { suggestTerms } from "../versimpelaar/insights.js";
import { createApi, errorMessage, parseTerms, validateFile, warningKind } from "./api.js";
import { HANDOFF_APPS, chatMaterial, loadHandoffTargets, setupContinueMenu, takeHandoff } from "../../shared/app-handoff.js?v=20261216-3";
import { loadAppAccess } from "../../shared/app-access.js?v=20261216-1";
import { startAppTour } from "../../shared/tour.js?v=20261218-1";

// The Vertaler follows the Versimpelaar: one workspace, a sidebar with your
// own history, server-side jobs that survive closing the page. Texts and
// custom terms are never kept in browser storage, except a result on its
// short way to another app ("Verder in…").
const $ = id => document.getElementById(id);
const events = new AbortController();
const on = (element, event, fn) => element.addEventListener(event, fn, { signal: events.signal });
const text = (id, value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
const show = (id, value) => { $(id).hidden = !value; };
const number = value => Number(value || 0).toLocaleString("nl-NL");
const chars = value => `${number(value)} ${Number(value) === 1 ? "teken" : "tekens"}`;
const date = value => new Date(value).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
let defaultTerms = [], configured = false, localError = "", listSignature = "", resultSignature = "", filename = "", dirty = false;
let controller, termError = "", languageNames = new Map(), rtl = new Set();
const languageName = code => code === "auto" ? "Taal herkennen" : languageNames.get(code) || code;

applyLibreChatTheme();
function themeButton() {
  $("theme").setAttribute("aria-pressed", String(document.documentElement.classList.contains("dark")));
}
themeButton();
on($("theme"), "click", () => {
  document.documentElement.classList.toggle("dark"); themeButton();
  try { localStorage.setItem("color-theme", document.documentElement.classList.contains("dark") ? "dark" : "light"); } catch { /* optional preference */ }
});
on(window, "storage", event => { if (event.key === "color-theme") { applyLibreChatTheme(); themeButton(); } });
on(window.matchMedia("(prefers-color-scheme: dark)"), "change", () => { applyLibreChatTheme(); themeButton(); });

// Native modal dialogs provide keyboard trapping, Escape and focus restoration.
for (const button of document.querySelectorAll("[data-close]")) on(button, "click", () => button.closest("dialog").close("cancel"));
for (const id of ["help", "help-tip"]) on($(id), "click", () => $("help-dialog").showModal());

// Account corner like the chat: avatar and name, with settings, help and sign out.
function initials(name) {
  return String(name || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase() || "?";
}
async function loadAccount() {
  try {
    const response = await librechatFetch("/api/user", { cache: "no-store", credentials: "include" });
    if (!response.ok) return;
    const user = await response.json();
    const name = String(user?.name || user?.username || user?.email || "").slice(0, 80);
    if (!name) return;
    text("account-name", name); text("account-email", String(user?.email || "").slice(0, 120));
    const avatar = $("account-avatar"), url = String(user?.avatar || "");
    if (/^(https:\/\/|\/(?!\/))/.test(url)) {
      const img = document.createElement("img"); img.alt = ""; img.referrerPolicy = "no-referrer"; img.src = url;
      img.addEventListener("error", () => { avatar.replaceChildren(initials(name)); }, { once: true });
      avatar.replaceChildren(img);
    } else avatar.replaceChildren(initials(name));
  } catch { /* the account corner is optional; the app works without it */ }
}
$("account-avatar").textContent = "?";
loadAccount();
function setAccountMenu(open) {
  show("account-menu", open); $("account").setAttribute("aria-expanded", String(open));
  if (open) $("account-menu").querySelector("[role=menuitem]").focus();
}
on($("account"), "click", () => setAccountMenu($("account-menu").hidden));
on(document, "click", event => { if (!$("account-menu").hidden && !event.target.closest(".account")) setAccountMenu(false); });
on($("account-menu"), "keydown", event => {
  const items = [...$("account-menu").querySelectorAll("[role=menuitem]")], index = items.indexOf(document.activeElement);
  if (event.key === "Escape") { event.stopPropagation(); setAccountMenu(false); $("account").focus(); }
  else if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); items[(index + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
});
on($("account-help"), "click", () => { setAccountMenu(false); $("help-dialog").showModal(); });
on($("logout"), "click", async () => {
  setAccountMenu(false);
  try { await librechatFetch("/api/auth/logout", { method: "POST", credentials: "include" }); } catch { /* go to login anyway */ }
  window.location.assign("/login");
});
function storedTheme() { try { return localStorage.getItem("color-theme") || "system"; } catch { return "system"; } }
// Only the preferred language code is remembered, never text or terms.
function storedTarget() { try { return localStorage.getItem("vertaler-target"); } catch { return null; } }
on($("open-settings"), "click", () => {
  setAccountMenu(false);
  for (const radio of document.querySelectorAll('[name="setting-theme"]')) radio.checked = radio.value === storedTheme();
  $("setting-target").value = storedTarget() || controller.state.config?.defaultTargetLanguage || "";
  $("settings-dialog").showModal();
});
on($("settings-dialog"), "change", event => {
  if (event.target.name === "setting-theme") {
    try { localStorage.setItem("color-theme", event.target.value); } catch { /* optional preference */ }
    applyLibreChatTheme(); themeButton();
  }
  if (event.target.id === "setting-target") {
    try { localStorage.setItem("vertaler-target", event.target.value); } catch { /* optional preference */ }
    if (!controller.state.job && !$("languages").disabled) { setTarget(event.target.value); render(controller.state); }
  }
});
let resolveDialog = null;
on($("confirm-dialog"), "close", () => {
  resolveDialog?.($("confirm-dialog").returnValue === "ok" ? $("rename-value").value.trim() || true : false);
  resolveDialog = null;
});
on($("rename-value"), "keydown", event => { if (event.key === "Enter") { event.preventDefault(); $("confirm-ok").click(); } });
on($("confirm-ok"), "click", () => {
  if (!$("rename-value").hidden && !$("rename-value").value.trim()) {
    text("dialog-error", "Geef de vertaling een naam."); show("dialog-error", true); $("rename-value").focus(); return;
  }
  $("confirm-dialog").close("ok");
});
function ask(title, message, label = "Bevestigen", rename) {
  if ($("confirm-dialog").open) return Promise.resolve(false);
  text("confirm-title", title); text("confirm-message", message); text("confirm-ok", label);
  show("rename-label", rename !== undefined); show("rename-value", rename !== undefined); show("dialog-error", false);
  $("rename-value").value = rename || "";
  $("confirm-dialog").returnValue = "cancel"; $("confirm-dialog").showModal();
  (rename !== undefined ? $("rename-value") : $("confirm-dialog").querySelector(".dialog-actions [data-close]")).focus();
  return new Promise(resolve => { resolveDialog = resolve; });
}
function announce(message) { text("announcement", message); }
function listItem(value, className) {
  const item = document.createElement("li"); item.className = className || ""; item.textContent = value; return item;
}
function action(label, verb, kind, record, className = "") {
  const button = document.createElement("button"); button.type = "button"; button.textContent = label; button.className = className;
  button.dataset.action = verb; button.dataset.kind = kind; button.dataset.id = record.id;
  button.setAttribute("aria-label", `${label}: ${record.title || record.filename || "vertaling"}`); return button;
}
const dayKey = value => new Date(value).toDateString();
function dayLabel(value) {
  const day = new Date(value), today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return "Vandaag";
  if (day.toDateString() === yesterday.toDateString()) return "Gisteren";
  return day.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
}
const time = value => new Date(value).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
function chip(record) {
  if (record.status === "queued" || record.status === "running") return ["Bezig", "busy"];
  if (record.status === "failed") return ["Mislukt", "error"];
  if (record.status === "cancelled") return ["Geannuleerd", "muted"];
  if (record.resultStatus === "partial") return ["Deels vertaald", "attention"];
  if (record.resultStatus === "unchanged") return ["Niet vertaald", "attention"];
  if (record.needsReview) return ["Controleren", "attention"];
  return null;
}
function renderHistory(state) {
  const query = $("history-search").value.trim().toLowerCase();
  const records = [...state.history.map(r => ({ ...r, kind: "history" })), ...state.jobs.filter(r => r.status !== "completed").map(r => ({ ...r, kind: "jobs" }))]
    .sort((a, b) => b.createdAt - a.createdAt)
    .filter(r => !query || String(r.title || "").toLowerCase().includes(query));
  const fragment = document.createDocumentFragment();
  if (!records.length) fragment.append(listItem(!state.listsLoaded ? "Laden…" : state.listError ? "Lijst niet beschikbaar. Vernieuw om het opnieuw te proberen." : query ? "Geen vertalingen gevonden." : "Nog geen vertalingen. Je vertalingen verschijnen hier.", "list-empty"));
  let lastDay = "";
  for (const record of records) {
    if (dayKey(record.createdAt) !== lastDay) {
      lastDay = dayKey(record.createdAt);
      const label = document.createElement("li"); label.className = "group-label"; label.setAttribute("role", "presentation"); label.textContent = dayLabel(record.createdAt);
      fragment.append(label);
    }
    const item = document.createElement("li"); item.className = "text-item";
    if (controller.state.job?.id === record.id) { item.classList.add("selected"); item.setAttribute("aria-current", "true"); }
    const open = action(record.title, "open", record.kind, record, "record-open");
    open.setAttribute("aria-label", `Openen: ${record.title}`);
    const name = document.createElement("span"); name.className = "record-name"; name.textContent = record.title; open.replaceChildren(name);
    const meta = document.createElement("span"); meta.className = "record-meta";
    meta.textContent = [time(record.createdAt), `naar ${languageName(record.targetLanguage)}`, record.progress?.totalChunks > 1 ? `${number(record.progress.totalChunks)} delen` : ""].filter(Boolean).join(" · ");
    open.append(meta);
    const status = chip(record);
    if (status) { const badge = document.createElement("span"); badge.className = `chip ${status[1]}`; badge.textContent = status[0]; open.append(badge); }
    item.append(open);
    const buttons = document.createElement("div"); buttons.className = "record-buttons";
    if (record.kind === "history") buttons.append(action("Naam wijzigen", "rename", record.kind, record));
    buttons.append(action("Verwijderen", "delete", record.kind, record));
    item.append(buttons); fragment.append(item);
  }
  $("history").replaceChildren(fragment);
}
function renderUploads(records) {
  const fragment = document.createDocumentFragment();
  if (!records.length) fragment.append(listItem("Nog geen uploads.", "list-empty"));
  for (const record of records) {
    const item = document.createElement("li");
    const title = document.createElement("div"); title.className = "record-title"; title.textContent = record.filename;
    const meta = document.createElement("p"); meta.className = "record-meta"; meta.textContent = `${chars(record.characters)} · vervalt ${date(record.expiresAt)}`;
    const buttons = document.createElement("div"); buttons.className = "record-buttons"; buttons.append(action("Verwijderen", "delete", "uploads", record));
    item.append(title, meta, buttons); fragment.append(item);
  }
  $("uploads").replaceChildren(fragment);
}
// Honest status labels: a doubt of the automatic check is shown, never hidden.
const doubtful = result => Object.values(result?.checks || {}).includes(false);
function resultLabel(result) {
  if (!result) return "";
  if (result.status === "unchanged") return "Niet vertaald";
  if (result.status === "partial") return "Deels vertaald";
  return doubtful(result) ? "Vertaald · controleer aandachtspunten" : "Vertaald";
}
// Shown above the result, so nobody copies a text without seeing its caveats.
function resultNotice(result) {
  if (!result || result.status === "translated" && !doubtful(result)) return null;
  if (result.status === "unchanged") return ["Deze tekst is niet vertaald", "Hieronder staat je oorspronkelijke tekst. Bij de aandachtspunten lees je waarom."];
  if (result.status === "partial") return ["Een deel van de tekst is niet vertaald", "Die delen staan er nog in de oorspronkelijke taal. Bij de aandachtspunten lees je welke delen en waarom."];
  return ["Controleer deze vertaling extra goed", "De automatische controle twijfelt over getallen, beschermde woorden of volledigheid. Lees de aandachtspunten voordat je de vertaling gebruikt."];
}
function renderWarnings(result) {
  const warnings = result?.warnings || [];
  text("warning-count", warnings.length);
  if (!warnings.length) { $("warnings").replaceChildren(listItem("Geen aandachtspunten gemeld. Lees de vertaling wel altijd zelf na.", "warning info")); return; }
  const order = { original: 0, review: 1, info: 2 };
  $("warnings").replaceChildren(...[...warnings].sort((a, b) => order[warningKind(a)] - order[warningKind(b)]).map(warning => {
    const kind = warningKind(warning), item = document.createElement("li"); item.className = `warning ${kind}`;
    const label = document.createElement("span"); label.className = "warning-kind";
    label.textContent = kind === "original" ? "Niet vertaald" : kind === "review" ? "Controleer" : "Info";
    const body = document.createElement("span"); body.className = "warning-text"; body.textContent = warning.replace(/^Deel (\d+): /, "Deel $1 · ");
    item.append(label, body); return item;
  }));
}
function options(select, list, value) {
  select.replaceChildren(...list.map(language => { const option = document.createElement("option"); option.value = language.code; option.textContent = language.name; return option; }));
  if (list.some(language => language.code === value)) select.value = value;
}
function setTarget(code) {
  if (![...$("target-language").options].some(option => option.value === code)) return;
  $("target-language").value = code;
  // The same language on both sides is never useful: recognise the source instead.
  if ($("source-language").value === code) $("source-language").value = "auto";
}
function formValid(state) {
  try { parseTerms($("terms").value); } catch { return false; }
  return Boolean(state.config && $("source").value.trim() && $("source").value.length <= state.config.maxCharacters && $("target-language").value && $("source-language").value !== $("target-language").value && !state.pending && !isActive(state.job));
}
function render(state) {
  if (state.config && !configured) {
    configured = true;
    languageNames = new Map(state.config.languages.map(language => [language.code, language.name]));
    rtl = new Set(state.config.languages.filter(language => language.rtl).map(language => language.code));
    options($("source-language"), state.config.sourceLanguages, "auto");
    options($("target-language"), state.config.languages, state.config.defaultTargetLanguage);
    options($("setting-target"), state.config.languages, state.config.defaultTargetLanguage);
    const preferred = storedTarget(); if (preferred) setTarget(preferred);
    $("tone").value = state.config.defaultTone;
    // Administrator defaults are editable per request. Custom terms are never
    // stored in the browser: they may contain private names.
    defaultTerms = state.config.defaultPreservedWords || []; $("terms").value = defaultTerms.join("\n");
    $("file").accept = state.config.formats.map(format => "." + format).join(",");
    text("formats", `${state.config.formats.join(", ").toUpperCase()} · max. ${number(Math.floor(state.config.maxUploadBytes / 1024 / 1024))} MB`);
    text("retention", `Vertalingen worden ${state.config.retentionDays} dagen bewaard, maximaal ${state.config.historyLimit} stuks.`);
    text("help-retention", `Uploads vervallen na ${state.config.uploadRetentionHours} uur. Teksten en vertalingen vervallen ${state.config.retentionDays} dagen na aanmaak. Je bewaart maximaal ${state.config.historyLimit} vertalingen; de oudste maakt plaats voor een nieuwe.`);
  }
  const error = localError || state.error;
  text("error", error); show("error", error); show("login", /sessie.*verlopen/i.test(error || state.listError));
  show("boot-retry", !state.config && !state.pending);
  text("list-error", state.listError); show("list-error", state.listError);
  const length = $("source").value.length, tooLong = Boolean(state.config && length > state.config.maxCharacters);
  text("source-count", state.config ? `${number(length)} / ${chars(state.config.maxCharacters)}${tooLong ? " · te lang, maak de tekst korter" : ""}` : chars(length));
  $("source-count").classList.toggle("over-limit", tooLong);
  let terms = 0, termsError = "";
  try { terms = parseTerms($("terms").value).length; } catch (e) { terms = "!"; termsError = errorMessage(e); }
  text("term-count", terms); text("terms-error", termError || termsError); show("terms-error", termError || termsError);
  const locked = Boolean(state.pending || isActive(state.job) || !state.config);
  for (const id of ["choose", "terms", "terms-reset", "languages", "term-input", "term-add", "terms-bulk"]) $(id).disabled = locked;
  renderTermChips(locked);
  $("source").disabled = !state.config; $("source").readOnly = locked;
  $("new").disabled = Boolean(state.pending || !state.config); $("run").disabled = !formValid(state);
  for (const id of ["cancel", "resume", "retry", "refresh"]) $(id).disabled = Boolean(state.pending);
  $("workspace").setAttribute("aria-busy", String(Boolean(state.pending)));
  text("run", state.pending === "start" ? "Vertaling starten…" : "Vertalen");
  const uploading = state.pending === "upload";
  show("upload-status", uploading || state.upload);
  text("upload-status", uploading ? "Bestand uploaden en tekst uitlezen… Dit kan enkele minuten duren." : state.upload ? `${state.upload.filename} · ${chars(state.upload.characters)} uitgelezen. Controleer de tekst hieronder.` : "");
  const job = state.job, result = job?.status === "completed" ? job.result : null;
  show("empty", !job); show("progress", isActive(job)); show("terminal", job && ["failed", "cancelled"].includes(job.status));
  for (const id of ["output", "result-actions", "review", "result-language", "result-tools"]) show(id, result);
  show("resume", state.pollError);
  if (isActive(job)) {
    text("progress-title", state.pollError ? "Status niet bereikbaar" : job.status === "queued" ? "In de wachtrij, je bent zo aan de beurt" : "Even geduld, je tekst wordt vertaald");
    const progress = job.progress || {};
    text("progress-detail", `${progress.totalChunks > 1 ? `Deel ${number(progress.completedChunks)} van ${number(progress.totalChunks)} is klaar.` : "Dit duurt meestal minder dan een minuut."}${state.pollError ? " De server kan nog bezig zijn." : ""}`);
    $("progress-bar").value = progress.percent || 0;
  }
  if (job?.status === "failed" || job?.status === "cancelled") {
    text("terminal-title", job.status === "failed" ? "Vertalen is niet gelukt" : "Vertaling geannuleerd");
    text("terminal-detail", job.status === "failed" ? errorMessage(job.error) : "Er is geen vertaling opgeslagen. Opnieuw proberen start een nieuwe vertaling.");
  }
  const nextResult = JSON.stringify(result);
  if (nextResult !== resultSignature) {
    resultSignature = nextResult; text("copy", "Kopieer tekst");
    // Text nodes only: model output is never interpreted as HTML.
    $("output").textContent = result?.text || "";
    $("output").dir = result && rtl.has(result.target_language) ? "rtl" : "auto";
    if (result) $("output").lang = result.target_language; else $("output").removeAttribute("lang");
    text("output-count", result ? chars(result.text.length) : "");
    text("result-language", result ? languageName(result.target_language) : "");
    const notice = resultNotice(result);
    show("result-notice", notice);
    if (notice) { text("result-notice-title", notice[0]); text("result-notice-detail", notice[1]); }
    text("result-status", resultLabel(result));
    $("result-status").dataset.tone = !result ? "" : result.status === "translated" && !doubtful(result) ? "ok" : "attention";
    renderWarnings(result);
    if (result && document.activeElement === document.body) $("output").focus({ preventScroll: true });
    // On phones the result is below the source: bring it into view.
    if (result && window.matchMedia("(max-width: 600px)").matches) $("output-title").scrollIntoView({ block: "start" });
    if (result) announce(result.status === "unchanged" ? "De tekst is niet vertaald. Bekijk de aandachtspunten voor de reden." : result.status === "partial" || doubtful(result) ? "Je vertaling is klaar. Er zijn aandachtspunten: lees die voordat je de vertaling gebruikt." : "Je vertaling is klaar en staat in Mijn vertalingen. Lees de tekst na voordat je hem deelt.");
  }
  const signature = JSON.stringify([state.history, state.jobs, state.uploads, job?.id, state.listsLoaded, state.listError, $("history-search").value, configured]);
  if (signature !== listSignature) {
    listSignature = signature;
    const focused = document.activeElement?.dataset, restore = focused?.action ? { ...focused } : null;
    renderHistory(state);
    text("history-count", state.history.length + state.jobs.filter(item => item.status !== "completed").length);
    renderUploads(state.uploads); text("upload-count", state.uploads.length);
    if (restore) [...document.querySelectorAll("[data-action]")].find(button => button.dataset.id === restore.id && button.dataset.action === restore.action)?.focus();
  }
  for (const button of document.querySelectorAll("[data-action]")) button.disabled = Boolean(state.pending);
}
controller = createController(createApi(), render, { errorMessage });
function invalidate() {
  dirty = Boolean($("source").value); localError = "";
  if (controller.state.job && !isActive(controller.state.job)) controller.reset();
  render(controller.state);
}
on($("source"), "input", invalidate); on($("terms"), "input", invalidate); on($("tone"), "change", invalidate);
on($("target-language"), "change", () => { setTarget($("target-language").value); invalidate(); });
on($("source-language"), "change", () => {
  // Choosing the target as source: move the target to another offered language.
  if ($("source-language").value === $("target-language").value) {
    const other = [...$("target-language").options].map(option => option.value).find(code => code !== $("source-language").value);
    if (other) $("target-language").value = other;
  }
  invalidate();
});
on($("swap"), "click", () => {
  const from = $("source-language").value, to = $("target-language").value;
  // With "recognise" as source there is nothing to swap to; Dutch is the usual other side.
  const nextTarget = from !== "auto" ? from : [...$("target-language").options].map(option => option.value).find(code => code !== to && code === "nl") || [...$("target-language").options].map(option => option.value).find(code => code !== to);
  if (!nextTarget) return;
  $("source-language").value = to; $("target-language").value = nextTarget;
  const result = controller.state.job?.status === "completed" ? controller.state.job.result : null;
  // After a translation, swapping continues with the translated text.
  if (result && result.status !== "unchanged") { $("source").value = result.text; filename = ""; }
  invalidate(); announce(`Vertalen van ${languageName(to)} naar ${languageName(nextTarget)}.`);
});
on($("terms-reset"), "click", () => { $("terms").value = defaultTerms.join("\n"); termError = ""; invalidate(); });
// Terms as removable labels. The textarea stays the single source of truth,
// so pasting a whole list (one per line) keeps working.
function termList() { return [...new Set($("terms").value.split(/\r?\n/).map(term => term.trim()).filter(Boolean))]; }
function setTerms(list) { $("terms").value = list.join("\n"); invalidate(); }
function addTerms(values) {
  const list = termList(); termError = "";
  for (const raw of values) {
    const term = raw.replace(/\s+/g, " ").trim();
    if (!term) continue;
    if (term.length > 120 || /[\x00-\x1f]/.test(term)) { termError = "Een woord mag maximaal 120 tekens hebben."; continue; }
    if (list.includes(term)) continue;
    if (list.length >= 100) { termError = "Je kunt maximaal 100 woorden opgeven."; break; }
    list.push(term);
  }
  setTerms(list);
}
let termSignature = "";
function renderTermChips(locked) {
  const list = termList(), source = $("source").value;
  const suggestions = locked ? [] : suggestTerms(source, list);
  const signature = JSON.stringify([list, list.map(term => source.includes(term)), suggestions, locked]);
  if (signature === termSignature) return;
  termSignature = signature;
  const chips = document.createDocumentFragment();
  for (const term of list) {
    const present = Boolean(source) && source.includes(term);
    const item = document.createElement("li"); item.className = `term-chip${present ? " present" : ""}`;
    const label = document.createElement("span"); label.textContent = term; label.title = !source ? "" : present ? "Staat in je tekst en blijft letterlijk staan" : "Komt niet voor in je tekst";
    const remove = document.createElement("button"); remove.type = "button"; remove.className = "term-remove"; remove.dataset.term = term; remove.disabled = locked;
    remove.setAttribute("aria-label", `${term} verwijderen`); remove.textContent = "×";
    item.append(label, remove); chips.append(item);
  }
  if (!list.length) { const empty = document.createElement("li"); empty.className = "term-empty"; empty.textContent = "Nog geen woorden. Voeg er hieronder een toe."; chips.append(empty); }
  $("term-chips").replaceChildren(chips);
  const offered = document.createDocumentFragment();
  for (const term of suggestions) {
    const item = document.createElement("li");
    const add = document.createElement("button"); add.type = "button"; add.className = "term-chip suggestion"; add.dataset.suggest = term;
    add.setAttribute("aria-label", `${term} toevoegen`); add.textContent = `+ ${term}`;
    item.append(add); offered.append(item);
  }
  $("term-suggestions").replaceChildren(offered); show("term-suggest", suggestions.length > 0);
}
on($("term-chips"), "click", event => {
  const button = event.target.closest("[data-term]"); if (!button) return;
  const list = termList(), index = list.indexOf(button.dataset.term);
  setTerms(list.filter(term => term !== button.dataset.term));
  ($("term-chips").querySelectorAll(".term-remove")[Math.min(index, list.length - 2)] || $("term-input")).focus();
});
on($("term-suggestions"), "click", event => {
  const button = event.target.closest("[data-suggest]"); if (!button) return;
  addTerms([button.dataset.suggest]); announce(`${button.dataset.suggest} toegevoegd.`);
  ($("term-suggestions").querySelector("[data-suggest]") || $("term-input")).focus();
});
function addFromInput() { const value = $("term-input").value; if (!value.trim()) return; addTerms([value]); if (!termError) $("term-input").value = ""; $("term-input").focus(); }
on($("term-add"), "click", addFromInput);
on($("term-input"), "keydown", event => { if (event.key === "Enter") { event.preventDefault(); addFromInput(); } });
on($("term-input"), "paste", event => {
  const pasted = event.clipboardData?.getData("text") || "";
  if (!/[\r\n;]/.test(pasted)) return;
  event.preventDefault(); addTerms(pasted.split(/[\r\n;]+/));
});
on($("terms-bulk"), "click", () => {
  const open = $("terms-list").hidden; show("terms-list", open);
  $("terms-bulk").setAttribute("aria-expanded", String(open)); $("terms-bulk").textContent = open ? "Klaar met bewerken" : "Lijst plakken of bewerken";
  if (open) $("terms").focus();
});
async function canReplace(message) {
  return !(dirty || controller.state.job) || await ask("Werkruimte vervangen?", message, "Doorgaan");
}
on($("new"), "click", async () => {
  if (!await canReplace("Je niet-opgeslagen bewerkingen verdwijnen. Een lopende vertaling blijft op de server doorgaan; open die opnieuw via Mijn vertalingen of annuleer eerst.")) return;
  controller.reset(); $("source").value = ""; filename = ""; dirty = false; localError = ""; show("handoff", false);
  $("terms").value = defaultTerms.join("\n"); render(controller.state); $("source").focus();
});
on($("form"), "submit", async event => {
  event.preventDefault(); localError = "";
  let terms;
  try { terms = parseTerms($("terms").value); } catch (error) { localError = errorMessage(error); render(controller.state); return; }
  if (!formValid(controller.state)) { localError = "Voeg tekst toe binnen de tekenlimiet en kies twee verschillende talen."; render(controller.state); return; }
  const body = { text: $("source").value, source_language: $("source-language").value, target_language: $("target-language").value, tone: $("tone").value, preserved_words: terms };
  if (filename) body.title = filename.slice(0, 160);
  if (await controller.start(body)) { dirty = false; announce("De vertaling is gestart. Je kunt de voortgang volgen of annuleren."); }
});
on($("cancel"), "click", async () => {
  if (await ask("Vertaling annuleren?", "Er wordt geen vertaling opgeslagen. De externe AI-dienst stopt mogelijk niet direct.", "Annuleren")) await controller.cancel();
});
on($("resume"), "click", () => controller.resume());
on($("retry"), "click", async () => {
  if (!await ask("Opnieuw vertalen?", "Dit start een nieuwe vertaling van de huidige tekst. Het eerdere item blijft in je lijst staan.", "Opnieuw proberen")) return;
  controller.reset(); render(controller.state); $("form").requestSubmit();
});
on($("refresh"), "click", () => controller.refresh());
on($("history-search"), "input", () => render(controller.state));
// Mobile: the list is a drawer behind the menu button, as in the other apps.
const narrow = window.matchMedia("(max-width: 900px)");
function menuState() {
  const open = narrow.matches ? document.body.classList.contains("sidebar-open") : !document.body.classList.contains("sidebar-collapsed");
  $("menu").setAttribute("aria-expanded", String(open));
  $("menu").setAttribute("aria-label", open ? "Mijn vertalingen verbergen" : "Mijn vertalingen tonen");
  $("menu").title = open ? "Zijbalk inklappen" : "Zijbalk uitklappen";
}
function setMenu(open) {
  document.body.classList.toggle("sidebar-open", open); show("scrim", open); menuState();
  if (open) $("history-search").focus();
}
function setCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  try { collapsed ? localStorage.setItem("vertaler-sidebar", "collapsed") : localStorage.removeItem("vertaler-sidebar"); } catch { /* optional preference */ }
  menuState();
}
try { document.body.classList.toggle("sidebar-collapsed", localStorage.getItem("vertaler-sidebar") === "collapsed"); } catch { /* optional preference */ }
menuState();
on(narrow, "change", () => { setMenu(false); });
on($("menu"), "click", () => narrow.matches ? setMenu(!document.body.classList.contains("sidebar-open")) : setCollapsed(!document.body.classList.contains("sidebar-collapsed")));
on($("scrim"), "click", () => setMenu(false));
on(document, "keydown", event => { if (event.key === "Escape" && document.body.classList.contains("sidebar-open")) { setMenu(false); $("menu").focus(); } });
on($("sidebar"), "click", event => { if (narrow.matches && event.target.closest('[data-action="open"], #new')) setMenu(false); });
on($("boot-retry"), "click", () => controller.boot());
on($("choose"), "click", () => $("file").click());
async function upload(file) {
  const state = controller.state;
  if (!file || !state.config || state.pending || isActive(state.job)) return;
  localError = validateFile(file, state.config);
  if (localError) { render(state); return; }
  if (!await canReplace("De uitgelezen tekst vervangt je werkruimte. Niet-opgeslagen bewerkingen verdwijnen.")) return;
  localError = "";
  if (await controller.upload(file)) {
    $("source").value = controller.state.upload.text; filename = file.name; dirty = true;
    render(controller.state); $("source").focus(); announce("Bestand uitgelezen. Controleer de tekst voordat je begint.");
  }
}
on($("file"), "change", () => { const file = $("file").files[0]; $("file").value = ""; void upload(file); });
for (const event of ["dragenter", "dragover"]) on($("dropzone"), event, e => { e.preventDefault(); if (!$("choose").disabled) $("dropzone").classList.add("dragging"); });
on($("dropzone"), "dragleave", () => $("dropzone").classList.remove("dragging"));
on($("dropzone"), "drop", e => {
  e.preventDefault(); $("dropzone").classList.remove("dragging");
  if (e.dataTransfer.files.length !== 1) { localError = "Kies één bestand tegelijk."; render(controller.state); return; }
  void upload(e.dataTransfer.files[0]);
});
// Prevent the browser navigating to documents dropped outside the upload area.
on(window, "dragover", e => e.preventDefault()); on(window, "drop", e => e.preventDefault());
async function openRecord(recordId, completed) {
  if (!await controller.open(recordId, completed)) return false;
  const input = controller.state.job.input;
  $("source").value = input.text; $("terms").value = input.preserved_words.join("\n"); $("tone").value = input.tone;
  // A language the administrator removed since then stays visible as its code.
  for (const [id, code] of [["source-language", input.source_language], ["target-language", input.target_language]]) {
    if (![...$(id).options].some(option => option.value === code)) { const option = document.createElement("option"); option.value = code; option.textContent = languageName(code); $(id).append(option); }
    $(id).value = code;
  }
  filename = ""; dirty = false; render(controller.state); $("source").focus();
  return true;
}
for (const id of ["history", "uploads"]) on($(id), "click", async event => {
  const button = event.target.closest("[data-action]"); if (!button || controller.state.pending) return;
  const { action: verb, kind, id: recordId } = button.dataset;
  const record = controller.state[kind].find(item => item.id === recordId); if (!record) return;
  localError = "";
  if (verb === "open") {
    if (!await canReplace("Je niet-opgeslagen bewerkingen verdwijnen. Een andere lopende vertaling blijft op de server doorgaan.")) return;
    await openRecord(recordId, kind === "history");
  } else if (verb === "rename") {
    const title = await ask("Naam wijzigen", "Alleen de naam verandert. De bewaartermijn blijft gelijk.", "Naam opslaan", record.title);
    if (title !== false) await controller.rename(recordId, title);
  } else if (verb === "delete") {
    const message = kind === "uploads" ? "De uitgelezen tekst van deze upload wordt verwijderd. Bestaande vertalingen blijven bewaard; verwijder die apart." : "De oorspronkelijke tekst en de vertaling worden van de server verwijderd. Een lopende vertaling wordt geannuleerd. Dit kun je niet ongedaan maken; back-ups kunnen langer blijven bestaan.";
    if (await ask("Definitief verwijderen?", message, "Verwijderen")) {
      const selected = controller.state.job?.id === recordId;
      if (await controller.remove(kind, recordId)) {
        if (selected && kind !== "uploads") { $("source").value = ""; dirty = false; filename = ""; render(controller.state); }
        announce("Item verwijderd."); $("refresh").focus();
      }
    }
  }
});
// Ctrl/Cmd + Enter starts translating from anywhere in the form.
on(document, "keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !$("run").disabled && !document.querySelector("dialog[open]")) { event.preventDefault(); $("form").requestSubmit(); }
});
// "Verder in…": take the result to the chat or another app, and receive a
// text that another app sent here. The text travels in the session storage of this tab for at
// most two minutes and is removed on arrival (see shared/app-handoff.js).
let continueTargets = [];
void loadHandoffTargets("vertaler", undefined, loadAppAccess()).then(targets => { continueTargets = targets; });
setupContinueMenu({
  button: $("continue"), menu: $("continue-menu"), signal: events.signal,
  targets: () => continueTargets.filter(target => target.id !== "versimpelaar" || controller.state.job?.result?.target_language === "nl"),
  pick: target => {
    const output = controller.state.job?.result?.text; if (!output) return null;
    return { from: "vertaler", text: target.id === "chat" ? chatMaterial("een vertaling uit de Vertaler", output) : output };
  },
  fail: message => { localError = message; render(controller.state); },
});
function receiveHandoff() {
  if (!controller.state.config) return;
  const handoff = takeHandoff("vertaler"); if (!handoff) return;
  const origin = HANDOFF_APPS[handoff.from];
  controller.reset(); $("source").value = handoff.text; filename = ""; dirty = true; localError = "";
  text("handoff-text", `Deze tekst komt uit ${origin.article}. Controleer de tekst en klik daarna op Vertalen.`);
  text("handoff-back", `Terug naar ${origin.article}`); $("handoff-back").href = handoff.back;
  show("handoff", true); render(controller.state); $("source").focus(); $("source").setSelectionRange(0, 0); $("source").scrollTop = 0;
  announce(`Tekst overgenomen uit ${origin.article}.`);
}
on($("handoff-close"), "click", () => show("handoff", false));
on($("copy"), "click", async () => {
  const output = controller.state.job?.result?.text; if (!output) return;
  try { await navigator.clipboard.writeText(output); announce("Vertaling gekopieerd."); text("copy", "Gekopieerd ✓"); }
  catch { localError = "Kopiëren is niet toegestaan in deze browser. Selecteer de vertaling en kopieer zelf."; render(controller.state); $("output").focus(); }
});
on(window, "beforeunload", event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } });
// Abort on navigation, including bfcache. Returning creates fresh state rather
// than reviving a disposed watcher with stale private document text.
on(window, "pagehide", () => { controller.dispose(); events.abort(); resolveDialog?.(false); });
window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
// A link from the start page (#open=<id>) opens that translation directly.
async function openFromLink() {
  const match = /^#open=([0-9a-f-]{36})$/.exec(window.location.hash);
  if (!match || !controller.state.config) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!await openRecord(match[1], true)) { localError = "Deze vertaling is niet (meer) beschikbaar. Ze is misschien verwijderd of verlopen."; render(controller.state); }
}
// A document chosen on the start page arrives with its text already read.
function openFromStartPage() {
  if (!controller.state.config) return;
  const handed = takeDocumentHandoff("vertaler");
  if (!handed) return;
  $("source").value = handed.text; filename = handed.filename; dirty = true;
  render(controller.state); $("source").focus(); $("source").setSelectionRange(0, 0); $("source").scrollTop = 0; announce("Bestand uitgelezen. Controleer de tekst voordat je begint.");
}
void controller.boot().then(openFromLink).then(openFromStartPage).then(receiveHandoff);
on(window, "hashchange", () => { void openFromLink(); });
// The short tour of this app, the first time someone opens it (see shared/tour.js).
startAppTour("vertaler");
