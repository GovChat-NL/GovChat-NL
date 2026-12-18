import { applyLibreChatTheme } from "../../shared/theme.js";
import { takeDocumentHandoff } from "../../shared/document-handoff.js?v=20261215-1";
import { librechatFetch } from "../../shared/librechat-api.js";
import { createApi, errorMessage, parseTerms, validateFile } from "./api.js";
import { createController, isActive } from "./controller.js";
import { HANDOFF_APPS, chatMaterial, loadHandoffTargets, setupContinueMenu, takeHandoff } from "../../shared/app-handoff.js?v=20261216-3";
import { loadAppAccess } from "../../shared/app-access.js?v=20261216-1";
import { diffStats, diffWords, locate, readability, suggestTerms, warningKind } from "./insights.js";
import { startAppTour } from "../../shared/tour.js?v=20261218-1";

const $ = id => document.getElementById(id);
const events = new AbortController();
const on = (element, event, fn) => element.addEventListener(event, fn, { signal: events.signal });
const text = (id, value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
const show = (id, value) => { $(id).hidden = !value; };
const number = value => Number(value || 0).toLocaleString("nl-NL");
const chars = value => `${number(value)} ${Number(value) === 1 ? "teken" : "tekens"}`;
const date = value => new Date(value).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
const dateTime = value => new Date(value).toLocaleString("nl-NL", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function historyStatus(record) {
  if (record.status !== "completed") return statusNames[record.status] || "";
  if (record.resultStatus === "partial") return "Deels vereenvoudigd";
  if (record.resultStatus === "unchanged") return "Niet vereenvoudigd";
  return record.needsReview ? "Vereenvoudigd · controleren" : "Vereenvoudigd";
}
const statusNames = { queued: "In de wachtrij", running: "Wordt verwerkt", failed: "Mislukt", cancelled: "Geannuleerd", completed: "Gereed" };
let defaultTerms = [], configured = false, localError = "", listSignature = "", resultSignature = "", filename = "", dirty = false;
let controller, view = "text", highlight = null, insightSignature = "", termError = "";
applyLibreChatTheme();
function themeButton() {
  const dark = document.documentElement.classList.contains("dark");
  $("theme").setAttribute("aria-pressed", String(dark));
  $("theme").setAttribute("aria-label", "Donkere modus");
}
themeButton();
on($("theme"), "click", () => {
  document.documentElement.classList.toggle("dark"); themeButton();
  try { localStorage.setItem("color-theme", document.documentElement.classList.contains("dark") ? "dark" : "light"); } catch { /* optional preference */ }
});
on(window, "storage", event => { if (event.key === "color-theme") { applyLibreChatTheme(); themeButton(); } });
const media = window.matchMedia("(prefers-color-scheme: dark)");
on(media, "change", () => { applyLibreChatTheme(); themeButton(); });

// Native modal dialogs provide keyboard trapping/Escape and focus restoration.
for (const button of document.querySelectorAll("[data-close]")) on(button, "click", () => button.closest("dialog").close("cancel"));
for (const id of ["help", "help-tip"]) on($(id), "click", () => $("help-dialog").showModal());

// Account corner like LibreChat: avatar and name bottom-left, with a menu for
// settings, help, the chat and signing out. Only display data is read.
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
function storedLevel() { try { return localStorage.getItem("versimpelaar-level"); } catch { return null; } }
on($("open-settings"), "click", () => {
  setAccountMenu(false);
  for (const radio of document.querySelectorAll('[name="setting-theme"]')) radio.checked = radio.value === storedTheme();
  const level = storedLevel() || document.querySelector('[name="level"]:checked')?.value;
  for (const radio of document.querySelectorAll('[name="setting-level"]')) {
    radio.checked = radio.value === level;
    radio.disabled = Boolean(controller.state.config) && !controller.state.config.levels.includes(radio.value);
  }
  $("settings-dialog").showModal();
});
on($("settings-dialog"), "change", event => {
  if (event.target.name === "setting-theme") {
    try { localStorage.setItem("color-theme", event.target.value); } catch { /* optional preference */ }
    applyLibreChatTheme(); themeButton();
  }
  if (event.target.name === "setting-level") {
    try { localStorage.setItem("versimpelaar-level", event.target.value); } catch { /* optional preference */ }
    const radio = document.querySelector(`[name="level"][value="${event.target.value}"]`);
    if (radio && !radio.disabled && !controller.state.job) { radio.checked = true; render(controller.state); }
  }
});
let resolveDialog = null;
on($("confirm-dialog"), "close", () => {
  resolveDialog?.($("confirm-dialog").returnValue === "ok" ? $("rename-value").value.trim() || true : false);
  resolveDialog = null;
});
on($("rename-value"), "keydown", event => {
  if (event.key === "Enter") { event.preventDefault(); $("confirm-ok").click(); }
});
on($("confirm-ok"), "click", () => {
  if (!$("rename-value").hidden && !$("rename-value").value.trim()) {
    text("dialog-error", "Geef de tekst een naam."); show("dialog-error", true); $("rename-value").focus(); return;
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
  button.setAttribute("aria-label", `${label}: ${record.title || record.filename || "tekst"}`); return button;
}
// Same pattern as the Transcriptie app: one list of your texts in a sidebar,
// grouped by day, title + "time · level · size" + a status chip, selected item
// highlighted, actions on the item itself.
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
  if (record.resultStatus === "partial") return ["Deels vereenvoudigd", "attention"];
  if (record.resultStatus === "unchanged") return ["Niet vereenvoudigd", "attention"];
  if (record.needsReview) return ["Controleren", "attention"];
  return null;
}
function renderTexts(state) {
  const list = $("history"), query = $("history-search").value.trim().toLowerCase();
  const records = [...state.history.map(r => ({ ...r, kind: "history" })), ...state.jobs.filter(r => r.status !== "completed").map(r => ({ ...r, kind: "jobs" }))]
    .sort((a, b) => b.createdAt - a.createdAt)
    .filter(r => !query || String(r.title || "").toLowerCase().includes(query));
  const fragment = document.createDocumentFragment();
  if (!records.length) fragment.append(listItem(!state.listsLoaded ? "Laden…" : state.listError ? "Lijst niet beschikbaar. Vernieuw om opnieuw te proberen." : query ? "Geen teksten gevonden." : "Nog geen teksten. Je vereenvoudigde teksten verschijnen hier.", "list-empty"));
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
    meta.textContent = [time(record.createdAt), record.level || record.input?.level, record.progress?.totalChunks > 1 ? `${number(record.progress.totalChunks)} delen` : ""].filter(Boolean).join(" · ");
    open.append(meta);
    const status = chip(record);
    if (status) { const badge = document.createElement("span"); badge.className = `chip ${status[1]}`; badge.textContent = status[0]; open.append(badge); }
    item.append(open);
    const buttons = document.createElement("div"); buttons.className = "record-buttons";
    if (record.kind === "history") buttons.append(action("Naam wijzigen", "rename", record.kind, record));
    buttons.append(action("Verwijderen", "delete", record.kind, record));
    item.append(buttons); fragment.append(item);
  }
  list.replaceChildren(fragment);
}
function renderList(id, records, kind, empty) {
  const list = $(id); const fragment = document.createDocumentFragment();
  if (!records.length) fragment.append(listItem(empty, "list-empty"));
  for (const record of records) {
    const item = document.createElement("li");
    if (controller.state.job?.id === record.id) item.classList.add("selected");
    if (kind !== "uploads") item.dataset.tone = record.resultStatus === "partial" || record.resultStatus === "unchanged" || record.needsReview ? "attention" : "";
    if (kind === "uploads") {
      const title = document.createElement("div"); title.className = "record-title"; title.textContent = record.filename; item.append(title);
    } else item.append(action(record.title, "open", kind, record, "record-open"));
    const meta = document.createElement("p"); meta.className = "record-meta";
    meta.textContent = kind === "uploads" ? `${chars(record.characters)} · vervalt ${date(record.expiresAt)}` : [record.input?.level || record.level, dateTime(record.createdAt), historyStatus(record)].filter(Boolean).join(" · ");
    item.append(meta);
    const buttons = document.createElement("div"); buttons.className = "record-buttons";
    if (kind === "history") buttons.append(action("Naam wijzigen", "rename", kind, record));
    buttons.append(action("Verwijderen", "delete", kind, record)); item.append(buttons); fragment.append(item);
  }
  list.replaceChildren(fragment);
}
// Honest status labels: "partial" means some parts kept the original text;
// a doubtful independent check is surfaced, never hidden.
const alreadyClear = result => result?.status === "unchanged" && Boolean(result.chunk_report?.length) && result.chunk_report.every(part => part.outcome === "unchanged");
function resultLabel(result) {
  if (!result) return "";
  if (alreadyClear(result)) return "Al duidelijk · niet aangepast";
  if (result.status === "unchanged") return "Niet vereenvoudigd";
  if (result.status === "partial") return "Deels vereenvoudigd";
  return result.checks?.factual_equivalence === false ? "Vereenvoudigd · controleer aandachtspunten" : "Vereenvoudigd";
}
// Shown above the result, so nobody copies a text without seeing its caveats.
function resultNotice(result) {
  if (!result || result.status === "simplified" && result.checks?.factual_equivalence !== false) return null;
  if (alreadyClear(result)) return null;
  if (result.status === "unchanged") return ["Deze tekst is niet vereenvoudigd", "Hieronder staat je oorspronkelijke tekst. Bij de aandachtspunten lees je waarom. Je kunt het opnieuw proberen of de tekst zelf aanpassen."];
  if (result.status === "partial") return ["Een deel van de tekst is niet vereenvoudigd", "Die delen staan er nog in de oorspronkelijke vorm. Bij de aandachtspunten lees je welke delen en waarom."];
  return ["Controleer dit resultaat extra goed", "De automatische controle twijfelt over een of meer zinnen. Lees de aandachtspunten voordat je de tekst gebruikt."];
}
// Result text, with either highlighted doubtful passages or marked changes.
// Built from text nodes only: model output is never interpreted as HTML.
function renderOutput(result, job = controller.state.job) {
  const output = $("output"), body = result?.text || "";
  $("view-text").setAttribute("aria-pressed", String(view === "text"));
  $("view-diff").setAttribute("aria-pressed", String(view === "diff"));
  show("diff-legend", result && view === "diff");
  if (!result) { output.replaceChildren(); text("output-count", ""); return; }
  const fragment = document.createDocumentFragment();
  if (view === "diff") {
    const segments = diffWords(job?.input?.text || "", body);
    for (const segment of segments) {
      if (segment.type === "same") { fragment.append(segment.text); continue; }
      const mark = document.createElement(segment.type === "add" ? "ins" : "del"); mark.textContent = segment.text; fragment.append(mark);
    }
    const stats = diffStats(segments);
    text("output-count", `${number(stats.removed)} woorden weggehaald · ${number(stats.added)} nieuw`);
  } else {
    let cursor = 0;
    if (highlight && highlight.end <= body.length) {
      fragment.append(body.slice(0, highlight.start));
      const mark = document.createElement("mark"); mark.id = "passage"; mark.textContent = body.slice(highlight.start, highlight.end); fragment.append(mark);
      cursor = highlight.end;
    }
    fragment.append(body.slice(cursor));
    text("output-count", chars(body.length));
  }
  output.replaceChildren(fragment);
  output.setAttribute("aria-label", view === "diff" ? "Vereenvoudigde tekst met gemarkeerde wijzigingen" : "Vereenvoudigde tekst");
}
function renderWarnings(result) {
  const list = $("warnings");
  const warnings = result?.warnings || [];
  text("warning-count", warnings.length);
  if (!warnings.length) { list.replaceChildren(listItem("Geen aandachtspunten gemeld. Lees de tekst wel altijd zelf na.", "warning info")); return; }
  const order = { original: 0, review: 1, info: 2 };
  const sorted = [...warnings].sort((a, b) => order[warningKind(a)] - order[warningKind(b)]);
  list.replaceChildren(...sorted.map(warning => {
    const kind = warningKind(warning), item = document.createElement("li");
    item.className = `warning ${kind}`;
    const label = document.createElement("span"); label.className = "warning-kind";
    label.textContent = kind === "original" ? "Niet vereenvoudigd" : kind === "review" ? "Controleer" : "Info";
    const body = document.createElement("span"); body.className = "warning-text";
    body.textContent = warning.replace(/^Deel (\d+): /, "Deel $1 · ").replace(/Controleer dit zelf\. De automatische controle twijfelt: /, "");
    item.append(label, body);
    const range = locate(result.text, warning);
    if (range) {
      const button = document.createElement("button"); button.type = "button"; button.className = "quiet show-passage"; button.textContent = "Toon in tekst";
      button.addEventListener("click", () => {
        view = "text"; highlight = range; renderOutput(controller.state.job?.result);
        const mark = $("passage"); mark?.scrollIntoView({ block: "center", behavior: "smooth" }); $("output").focus({ preventScroll: true });
      }, { signal: events.signal });
      item.append(button);
    }
    return item;
  }));
}
// Live readability of the source; after a result: before → after.
function renderInsight(result, job) {
  const sourceText = result ? job?.input?.text || "" : $("source").value;
  const signature = JSON.stringify([sourceText.length, sourceText.slice(0, 64), sourceText.slice(-64), result?.text?.length, result?.text?.slice(0, 64)]);
  if (signature === insightSignature) return;
  insightSignature = signature;
  const before = readability(sourceText), after = result && result.status !== "unchanged" ? readability(result.text) : null;
  show("insight", before);
  if (!before) return;
  const tiles = [
    ["Leesgemak", "Flesch-Douma, hoger is makkelijker", m => m.douma, (a, b) => b >= a, v => number(v)],
    ["Woorden per zin", "B1: gemiddeld hooguit 15", m => m.avgSentence, (a, b) => b <= a, v => number(v)],
    ["Lange zinnen", "Meer dan 20 woorden", m => m.longSentences, (a, b) => b <= a, v => number(v)],
    ["Moeilijke woorden", "4+ lettergrepen of 13+ letters", m => m.hardPercent, (a, b) => b <= a, v => `${number(v)}%`],
    ["Niveau-indicatie", "Grove inschatting", m => m.level, (a, b) => b <= a, v => v],
  ];
  $("insight-tiles").replaceChildren(...tiles.map(([name, hint, pick, better, format]) => {
    const tile = document.createElement("div"); tile.className = "tile";
    const title = document.createElement("span"); title.className = "tile-name"; title.textContent = name;
    const values = document.createElement("span"); values.className = "tile-values";
    const from = document.createElement("span"); from.className = after ? "tile-from" : "tile-now"; from.textContent = format(pick(before));
    values.append(from);
    if (after) {
      const arrow = document.createElement("span"); arrow.className = "tile-arrow"; arrow.textContent = "→"; arrow.setAttribute("aria-label", "wordt");
      const to = document.createElement("span"); to.className = "tile-to"; to.textContent = format(pick(after));
      const same = pick(before) === pick(after);
      tile.dataset.trend = same ? "same" : better(pick(before), pick(after)) ? "better" : "worse";
      values.append(arrow, to);
    }
    const sub = document.createElement("span"); sub.className = "tile-hint"; sub.textContent = hint;
    tile.append(title, values, sub); return tile;
  }));
  text("insight-title", after ? "Leesbaarheid: voor en na" : "Leesbaarheid van je tekst");
}
function formValid(state) {
  try { parseTerms($("terms").value); } catch { return false; }
  return Boolean(state.config && $("source").value.trim() && $("source").value.length <= state.config.maxCharacters && !state.pending && !isActive(state.job));
}
function render(state) {
  if (state.config && !configured) {
    configured = true;
    // Administrator defaults are editable per request. Never store custom
    // terms: they may themselves contain private names or information.
    defaultTerms = state.config.defaultPreservedWords || []; $("terms").value = defaultTerms.join("\n");
    for (const radio of document.querySelectorAll('[name="level"]')) {
      radio.checked = radio.value === state.config.defaultLevel;
      radio.disabled = !state.config.levels.includes(radio.value);
    }
    const preferred = storedLevel();
    if (preferred && state.config.levels.includes(preferred)) document.querySelector(`[name="level"][value="${preferred}"]`).checked = true;
    $("file").accept = state.config.formats.map(format => "." + format).join(",");
    text("formats", `${state.config.formats.join(", ").toUpperCase()} · max. ${number(state.config.maxUploadBytes / 1024 / 1024)} MB`);
    text("retention", `Teksten worden ${state.config.retentionDays} dagen bewaard, maximaal ${state.config.historyLimit} stuks.`);
    text("help-retention", `Uploads vervallen na ${state.config.uploadRetentionHours} uur. Teksten en resultaten vervallen ${state.config.retentionDays} dagen na aanmaak, ook als je de naam wijzigt. Maximaal ${state.config.historyLimit} verwerkingen; oude afgeronde items kunnen eerder verdwijnen bij nieuwe verwerkingen.`);
  }
  const error = localError || state.error;
  text("error", error); show("error", error); show("login", /sessie.*verlopen/i.test(error || state.listError));
  show("boot-retry", !state.config && !state.pending);
  text("list-error", state.listError); show("list-error", state.listError);
  const length = $("source").value.length, tooLong = Boolean(state.config && length > state.config.maxCharacters);
  text("source-count", state.config ? `${number(length)} / ${chars(state.config.maxCharacters)}${tooLong ? " · te lang, maak de tekst korter" : ""}` : chars(length));
  $("source-count").classList.toggle("over-limit", tooLong);
  let terms = 0, termsError = "";
  try { terms = parseTerms($("terms").value).length; } catch (error) { terms = "!"; termsError = errorMessage(error); }
  text("term-count", terms); text("terms-error", termError || termsError); show("terms-error", termError || termsError);
  const locked = Boolean(state.pending || isActive(state.job) || !state.config);
  for (const id of ["choose", "terms", "terms-reset", "levels", "term-input", "term-add", "terms-bulk"]) $(id).disabled = locked;
  renderTermChips(locked);
  $("source").disabled = !state.config; $("source").readOnly = locked;
  $("new").disabled = Boolean(state.pending || !state.config); $("run").disabled = !formValid(state);
  $("cancel").disabled = Boolean(state.pending); $("resume").disabled = Boolean(state.pending); $("retry").disabled = Boolean(state.pending);
  $("refresh").disabled = Boolean(state.pending);
  $("workspace")?.setAttribute("aria-busy", String(Boolean(state.pending)));
  text("action-hint", state.pending === "config" ? "Je sessie en instellingen worden gecontroleerd…" : "Je resultaat wordt automatisch bewaard onder Mijn teksten.");
  text("run", state.pending === "start" ? "Verwerking starten…" : "Vereenvoudigen");
  const uploading = state.pending === "upload";
  show("upload-status", uploading || state.upload);
  text("upload-status", uploading ? "Bestand uploaden en tekst uitlezen… Dit kan enkele minuten duren." : state.upload ? `${state.upload.filename} · ${chars(state.upload.characters)} uitgelezen. Controleer de tekst hieronder.` : "");
  const job = state.job, result = job?.status === "completed" ? job.result : null;
  show("empty", !job); show("progress", isActive(job)); show("terminal", job && ["failed", "cancelled"].includes(job.status));
  show("output", result); show("result-actions", result); show("review", result); show("result-level", result); show("result-tools", result);
  renderInsight(result, job);
  show("resume", state.pollError);
  if (isActive(job)) {
    text("progress-title", state.pollError ? "Status niet bereikbaar" : job.status === "queued" ? "In de wachtrij, je bent zo aan de beurt" : "Even geduld, je tekst wordt vereenvoudigd");
    const progress = job.progress || {};
    text("progress-detail", `${progress.totalChunks > 1 ? `Deel ${number(progress.completedChunks)} van ${number(progress.totalChunks)} is klaar.` : progress.completedChunks ? "Bijna klaar." : "Dit duurt meestal minder dan een minuut."}${state.pollError ? " De server kan nog bezig zijn." : ""}`);
    $("progress-bar").value = progress.percent || 0;
  }
  if (job?.status === "failed" || job?.status === "cancelled") {
    text("terminal-title", job.status === "failed" ? "Vereenvoudigen is niet gelukt" : "Verwerking geannuleerd");
    text("terminal-detail", job.status === "failed" ? errorMessage(job.error) : "Er is geen resultaat opgeslagen. De externe AI-dienst is niet gegarandeerd gestopt. Opnieuw proberen start een nieuwe verwerking.");
  }
  const nextResult = JSON.stringify(result);
  if (nextResult !== resultSignature) {
    resultSignature = nextResult; text("copy", "Kopieer tekst"); highlight = null;
    renderOutput(result, job); text("result-level", result?.level || "");
    const notice = resultNotice(result);
    show("result-notice", notice);
    if (notice) { text("result-notice-title", notice[0]); text("result-notice-detail", notice[1]); }
    text("result-status", resultLabel(result));
    $("result-status").dataset.tone = !result ? "" : result.status === "simplified" && result.checks?.factual_equivalence !== false ? "ok" : "attention";
    $("changes").replaceChildren(...(result?.changes?.length ? result.changes : ["Geen wijzigingen gemeld."]).map(value => listItem(value)));
    text("changes-count", result?.changes?.length || 0);
    renderWarnings(result);
    if (result) $("source").scrollTop = 0;
    if (result && document.activeElement === document.body) $("output").focus({ preventScroll: true });
    // On phones the result is below the source: bring it into view.
    if (result && window.matchMedia("(max-width: 600px)").matches) $("output-title").scrollIntoView({ block: "start" });
    if (result) announce(result.status === "unchanged" ? "De tekst is ongewijzigd. Bekijk de aandachtspunten voor de reden." : result.status === "partial" || result.checks?.factual_equivalence === false ? "Je resultaat is gereed. Er zijn aandachtspunten: lees die voordat je de tekst deelt." : "Je resultaat is klaar en staat onder Mijn teksten. Controleer de tekst voor je deelt.");
  }
  const signature = JSON.stringify([state.history, state.jobs, state.uploads, job?.id, state.listsLoaded, state.listError, $("history-search").value]);
  if (signature !== listSignature) {
    listSignature = signature;
    const focused = document.activeElement?.dataset;
    const restore = focused?.action ? { ...focused } : null;
    renderTexts(state);
    text("history-count", state.history.length + state.jobs.filter(item => item.status !== "completed").length);
    text("history-recent", state.history.length ? `Laatste resultaat: ${state.history[0].title}` : "Je resultaten, verwerkingen en uploads op één plek.");
    renderList("uploads", state.uploads, "uploads", "Nog geen uploads."); text("upload-count", state.uploads.length);
    if (restore) {
      const match = [...document.querySelectorAll("[data-action]")].find(button => button.dataset.id === restore.id && button.dataset.action === restore.action);
      match?.focus();
    }
  }
  for (const button of document.querySelectorAll("[data-action]")) button.disabled = Boolean(state.pending);
}
controller = createController(createApi(), render);
function invalidate() {
  dirty = Boolean($("source").value); localError = "";
  if (controller.state.job && !isActive(controller.state.job)) controller.reset();
  render(controller.state);
}
on($("source"), "input", invalidate); on($("terms"), "input", invalidate); on($("levels"), "change", invalidate);
on($("terms-reset"), "click", () => { $("terms").value = defaultTerms.join("\n"); termError = ""; invalidate(); });
// Terms as removable labels. The textarea stays the single source of truth,
// so pasting a whole list (one per line) keeps working for power users.
function termList() { return [...new Set($("terms").value.split(/\r?\n/).map(term => term.trim()).filter(Boolean))]; }
function setTerms(list) { $("terms").value = list.join("\n"); invalidate(); }
function addTerms(values) {
  const list = termList(); termError = "";
  for (const raw of values) {
    const term = raw.replace(/\s+/g, " ").trim();
    if (!term) continue;
    if (term.length > 120 || /[\x00-\x1f]/.test(term)) { termError = "Een woord mag maximaal 120 tekens hebben."; continue; }
    if (list.some(item => item === term)) continue;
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
    const label = document.createElement("span"); label.textContent = term; label.title = !source ? "" : present ? "Staat in je tekst en blijft letterlijk behouden" : "Komt niet voor in je tekst";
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
  const next = $("term-chips").querySelectorAll(".term-remove")[Math.min(index, list.length - 2)];
  (next || $("term-input")).focus();
});
on($("term-suggestions"), "click", event => {
  const button = event.target.closest("[data-suggest]"); if (!button) return;
  addTerms([button.dataset.suggest]); announce(`${button.dataset.suggest} toegevoegd.`);
  ($("term-suggestions").querySelector("[data-suggest]") || $("term-input")).focus();
});
function addFromInput() { const value = $("term-input").value; if (!value.trim()) return; addTerms([value]); if (!termError) $("term-input").value = ""; $("term-input").focus(); }
on($("term-add"), "click", addFromInput);
on($("term-input"), "keydown", event => {
  if (event.key === "Enter") { event.preventDefault(); addFromInput(); }
  else if (event.key === "Backspace" && !$("term-input").value) { const list = termList(); if (list.length) { setTerms(list.slice(0, -1)); announce(`${list.at(-1)} verwijderd.`); } }
});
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
  if (!await canReplace("Je niet-opgeslagen bewerkingen verdwijnen. Een lopende verwerking blijft op de server doorgaan; open die opnieuw via Geschiedenis of annuleer eerst.")) return;
  controller.reset(); $("source").value = ""; filename = ""; dirty = false; localError = ""; show("handoff", false);
  $("terms").value = defaultTerms.join("\n"); render(controller.state); $("source").focus();
});
on($("form"), "submit", async event => {
  event.preventDefault(); localError = "";
  let terms;
  try { terms = parseTerms($("terms").value); } catch (error) { localError = errorMessage(error); render(controller.state); $("terms").focus(); return; }
  if (!formValid(controller.state)) { localError = "Voeg tekst toe binnen de aangegeven tekenlimiet."; render(controller.state); return; }
  const body = { text: $("source").value, level: document.querySelector('[name="level"]:checked').value, preserved_words: terms };
  if (filename) body.title = filename.slice(0, 160);
  const ok = await controller.start(body);
  if (ok) { dirty = false; announce("De verwerking is gestart. Je kunt de voortgang volgen of annuleren."); }
});
on($("cancel"), "click", async () => {
  if (await ask("Verwerking annuleren?", "Dit voorkomt een later opgeslagen resultaat. De externe AI-dienst stopt mogelijk niet direct.", "Annuleren")) await controller.cancel();
});
on($("resume"), "click", () => controller.resume());
on($("retry"), "click", async () => {
  if (!await ask("Opnieuw verwerken?", "Dit start een nieuwe verwerking van de huidige tekst. Het eerdere mislukte of geannuleerde item blijft in de serverlijst staan.", "Opnieuw proberen")) return;
  controller.reset(); render(controller.state); $("form").requestSubmit();
});
on($("refresh"), "click", () => controller.refresh());
on($("history-search"), "input", () => render(controller.state));
// Mobile: the list is a drawer behind the menu button, as in Transcriptie.
const narrow = window.matchMedia("(max-width: 900px)");
function menuState() {
  const open = narrow.matches ? document.body.classList.contains("sidebar-open") : !document.body.classList.contains("sidebar-collapsed");
  $("menu").setAttribute("aria-expanded", String(open));
  $("menu").setAttribute("aria-label", open ? "Mijn teksten verbergen" : "Mijn teksten tonen");
  $("menu").title = open ? "Zijbalk inklappen" : "Zijbalk uitklappen";
}
function setMenu(open) {
  document.body.classList.toggle("sidebar-open", open); show("scrim", open);
  menuState();
  if (open) $("history-search").focus();
}
function setCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  try { collapsed ? localStorage.setItem("versimpelaar-sidebar", "collapsed") : localStorage.removeItem("versimpelaar-sidebar"); } catch { /* optional preference */ }
  menuState();
}
try { document.body.classList.toggle("sidebar-collapsed", localStorage.getItem("versimpelaar-sidebar") === "collapsed"); } catch { /* optional preference */ }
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
  const ok = await controller.upload(file);
  if (ok) {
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
  const ok = await controller.open(recordId, completed);
  if (ok) {
    const job = controller.state.job; $("source").value = job.input.text; $("terms").value = job.input.preserved_words.join("\n");
    document.querySelector(`[name="level"][value="${job.input.level}"]`).checked = true;
    filename = job.source?.filename || ""; dirty = false; render(controller.state); $("source").focus();
  }
  return ok;
}
for (const id of ["history", "uploads"]) on($(id), "click", async event => {
  const button = event.target.closest("[data-action]"); if (!button || controller.state.pending) return;
  const { action: verb, kind, id: recordId } = button.dataset;
  const record = controller.state[kind].find(item => item.id === recordId); if (!record) return;
  localError = "";
  if (verb === "open") {
    if (!await canReplace("Je niet-opgeslagen bewerkingen verdwijnen. Een andere lopende verwerking blijft op de server doorgaan.")) return;
    await openRecord(recordId, kind === "history");
  } else if (verb === "rename") {
    const title = await ask("Naam wijzigen", "Alleen de naam verandert. De bewaartermijn blijft gelijk.", "Naam opslaan", record.title);
    if (title !== false) await controller.rename(recordId, title);
  } else if (verb === "delete") {
    const message = kind === "uploads" ? "De uitgelezen uploadtekst wordt verwijderd. Bestaande verwerkingen en hun tekst blijven bewaard; verwijder die apart. Je huidige werktekst blijft in de werkruimte staan." : "De oorspronkelijke tekst en het resultaat worden van de server verwijderd. Actieve verwerking wordt geannuleerd. Dit kun je niet ongedaan maken; back-ups kunnen langer blijven bestaan.";
    if (await ask("Definitief verwijderen?", message, "Verwijderen")) {
      const selected = controller.state.job?.id === recordId;
      const ok = await controller.remove(kind, recordId);
      if (ok) {
        if (selected && kind !== "uploads") { $("source").value = ""; dirty = false; filename = ""; render(controller.state); }
        announce("Item verwijderd."); $("refresh").focus();
      }
    }
  }
});
for (const [id, mode] of [["view-text", "text"], ["view-diff", "diff"]]) on($(id), "click", () => { view = mode; highlight = null; renderOutput(controller.state.job?.result); });
// Ctrl/Cmd + Enter starts simplifying from anywhere in the form.
on(document, "keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !$("run").disabled && !document.querySelector("dialog[open]")) { event.preventDefault(); $("form").requestSubmit(); }
});
// "Verder in…": take the result to the chat or another app, and receive a
// text that another app sent here. The text travels in the session storage of this tab for at
// most two minutes and is removed on arrival (see shared/app-handoff.js).
let continueTargets = [];
void loadHandoffTargets("versimpelaar", undefined, loadAppAccess()).then(targets => { continueTargets = targets; });
setupContinueMenu({
  button: $("continue"), menu: $("continue-menu"), signal: events.signal,
  targets: () => continueTargets,
  pick: target => {
    const output = controller.state.job?.result?.text; if (!output) return null;
    return { from: "versimpelaar", text: target.id === "chat" ? chatMaterial("een tekst uit de Versimpelaar", output) : output };
  },
  fail: message => { localError = message; render(controller.state); },
});
function receiveHandoff() {
  if (!controller.state.config) return;
  const handoff = takeHandoff("versimpelaar"); if (!handoff) return;
  const origin = HANDOFF_APPS[handoff.from];
  controller.reset(); $("source").value = handoff.text; filename = ""; dirty = true; localError = "";
  text("handoff-text", `Deze tekst komt uit ${origin.article}. Controleer de tekst en klik daarna op Vereenvoudigen.`);
  text("handoff-back", `Terug naar ${origin.article}`); $("handoff-back").href = handoff.back;
  show("handoff", true); render(controller.state); $("source").focus(); $("source").setSelectionRange(0, 0); $("source").scrollTop = 0;
  announce(`Tekst overgenomen uit ${origin.article}.`);
}
on($("handoff-close"), "click", () => show("handoff", false));
on($("copy"), "click", async () => {
  const output = controller.state.job?.result?.text; if (!output) return;
  try { await navigator.clipboard.writeText(output); announce("Tekst gekopieerd."); text("copy", "Gekopieerd ✓"); }
  catch { localError = "Kopiëren is niet toegestaan in deze browser. Selecteer de resultaattekst en kopieer zelf."; render(controller.state); $("output").focus(); }
});
on(window, "beforeunload", event => {
  if (dirty) { event.preventDefault(); event.returnValue = ""; }
});
// Abort on navigation, including bfcache. Returning creates fresh state rather
// than reviving a disposed watcher with stale private document text.
on(window, "pagehide", () => { controller.dispose(); events.abort(); resolveDialog?.(false); });
window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
// A link from the chat (#open=<id>) opens that result directly.
async function openFromLink() {
  const match = /^#open=([0-9a-f-]{36})$/.exec(window.location.hash);
  if (!match || !controller.state.config) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!await openRecord(match[1], true)) { localError = "Deze tekst is niet (meer) beschikbaar. Hij is misschien verwijderd of verlopen."; render(controller.state); }
}
// A document chosen on the start page arrives with its text already read.
function openFromStartPage() {
  if (!controller.state.config) return;
  const handed = takeDocumentHandoff("versimpelaar");
  if (!handed) return;
  $("source").value = handed.text; filename = handed.filename; dirty = true;
  render(controller.state); $("source").focus(); $("source").setSelectionRange(0, 0); $("source").scrollTop = 0; announce("Bestand uitgelezen. Controleer de tekst voordat je begint.");
}
void controller.boot().then(openFromLink).then(openFromStartPage).then(receiveHandoff);
on(window, "hashchange", () => { void openFromLink(); });
// The short tour of this app, the first time someone opens it (see shared/tour.js).
startAppTour("versimpelaar");
