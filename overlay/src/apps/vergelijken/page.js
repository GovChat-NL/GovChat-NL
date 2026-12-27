import { applyLibreChatTheme } from "../../shared/theme.js";
import { librechatFetch } from "../../shared/librechat-api.js";
import { createApi, errorMessage, validateFile, visibleRows, isMinor, tableText, tableMarkup, versions, TYPE_LABELS, FLAG_LABELS } from "./api.js?v=20261227-1";
import { HANDOFF_APPS, chatMaterial, loadHandoffTargets, setupContinueMenu, takeHandoff } from "../../shared/app-handoff.js?v=20261227-1";
import { loadAppAccess } from "../../shared/app-access.js?v=20261216-1";
import { startAppTour } from "../../shared/tour.js?v=20261218-2";

// Vergelijken follows the other apps: one workspace, a sidebar with your own
// history, everything stored on the server per account. Texts are never kept
// in browser storage, except a result on its short way to another app
// ("Verder in…"). Text from documents and from the language model is put on
// the page as text nodes only, never as markup.
const $ = id => document.getElementById(id);
const events = new AbortController();
const on = (element, event, fn) => element.addEventListener(event, fn, { signal: events.signal });
const text = (id, value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
const show = (id, value) => { $(id).hidden = !value; };
const number = value => Number(value || 0).toLocaleString("nl-NL");
const chars = value => `${number(value)} ${Number(value) === 1 ? "teken" : "tekens"}`;
const plural = (count, one, many) => `${number(count)} ${count === 1 ? one : many}`;
const el = (tag, className, value) => { const node = document.createElement(tag); if (className) node.className = className; if (value !== undefined) node.textContent = value; return node; };
const SIDES = ["was", "wordt"];
const ACTIVE = ["queued", "running"];
const api = createApi();
const state = { config: null, list: [], listLoaded: false, listError: "", record: null, pending: "", error: "", names: { was: "", wordt: "" }, uploaded: { was: null, wordt: null }, view: "table", hideMinor: false, pollError: false };
let dirty = false, listSignature = "", resultSignature = "", pollTimer, generation = 0;
const active = () => ACTIVE.includes(state.record?.explanation?.status);
const labels = () => state.config?.labels || { old: "Was", new: "Wordt" };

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
on($("open-settings"), "click", () => {
  setAccountMenu(false);
  for (const radio of document.querySelectorAll('[name="setting-theme"]')) radio.checked = radio.value === storedTheme();
  $("settings-dialog").showModal();
});
on($("settings-dialog"), "change", event => {
  if (event.target.name !== "setting-theme") return;
  try { localStorage.setItem("color-theme", event.target.value); } catch { /* optional preference */ }
  applyLibreChatTheme(); themeButton();
});
let resolveDialog = null;
on($("confirm-dialog"), "close", () => {
  resolveDialog?.($("confirm-dialog").returnValue === "ok" ? $("rename-value").value.trim() || true : false);
  resolveDialog = null;
});
on($("rename-value"), "keydown", event => { if (event.key === "Enter") { event.preventDefault(); $("confirm-ok").click(); } });
on($("confirm-ok"), "click", () => {
  if (!$("rename-value").hidden && !$("rename-value").value.trim()) {
    text("dialog-error", "Geef de vergelijking een naam."); show("dialog-error", true); $("rename-value").focus(); return;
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
function action(label, verb, record, className = "") {
  const button = el("button", className, label); button.type = "button";
  button.dataset.action = verb; button.dataset.id = record.id;
  button.setAttribute("aria-label", `${label}: ${record.title || "vergelijking"}`); return button;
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

// ── Sidebar: my comparisons ──────────────────────────────────────────
function statsLine(stats, identical) {
  if (identical) return "geen verschillen";
  const total = stats.changed + stats.added + stats.removed + stats.moved;
  return plural(total, "wijziging", "wijzigingen");
}
function renderHistory() {
  const query = $("history-search").value.trim().toLowerCase();
  const records = state.list.filter(record => !query || String(record.title || "").toLowerCase().includes(query));
  const fragment = document.createDocumentFragment();
  if (!records.length) fragment.append(listItem(!state.listLoaded ? "Laden…" : state.listError ? "Lijst niet beschikbaar. Vernieuw om het opnieuw te proberen." : query ? "Geen vergelijkingen gevonden." : "Nog geen vergelijkingen. Je vergelijkingen verschijnen hier.", "list-empty"));
  let lastDay = "";
  for (const record of records) {
    if (dayKey(record.createdAt) !== lastDay) {
      lastDay = dayKey(record.createdAt);
      const label = el("li", "group-label", dayLabel(record.createdAt)); label.setAttribute("role", "presentation");
      fragment.append(label);
    }
    const item = el("li", "text-item");
    if (state.record?.id === record.id) { item.classList.add("selected"); item.setAttribute("aria-current", "true"); }
    const open = action(record.title, "open", record, "record-open");
    open.setAttribute("aria-label", `Openen: ${record.title}`);
    open.replaceChildren(el("span", "record-name", record.title), el("span", "record-meta", `${time(record.createdAt)} · ${statsLine(record.stats, record.identical)}`));
    if (ACTIVE.includes(record.explanationStatus)) open.append(el("span", "chip busy", "Toelichting bezig"));
    item.append(open);
    const buttons = el("div", "record-buttons");
    buttons.append(action("Naam wijzigen", "rename", record), action("Verwijderen", "delete", record));
    item.append(buttons); fragment.append(item);
  }
  $("history").replaceChildren(fragment);
}

// ── The table ────────────────────────────────────────────────────────
// One side of a change: text nodes, with <del> and <ins> around what differs.
function sideNodes(row, side) {
  if (row[side] === null) return [el("span", "none", side === "was" ? "(nieuw)" : "(vervallen)")];
  if (row.type !== "changed") return [el(row.type === "removed" ? "del" : row.type === "added" ? "ins" : "span", "", row[side])];
  const keep = side === "was" ? -1 : 1;
  return row.parts.filter(part => part[0] === 0 || part[0] === keep).map(part => part[0] === 0 ? document.createTextNode(part[1]) : el(keep === -1 ? "del" : "ins", "", part[1]));
}
function chips(row) {
  const list = el("span", "chips");
  list.append(el("span", `chip type-${row.type}`, TYPE_LABELS[row.type]));
  for (const flag of row.flags) list.append(el("span", `chip ${flag === "getallen" ? "attention" : "muted"}`, FLAG_LABELS[flag]));
  if (row.kind && row.note?.source === "ai") list.append(el("span", "chip muted", row.kind === "redactioneel" ? "Redactioneel (AI)" : "Inhoudelijk (AI)"));
  return list;
}
function renderRows(rows) {
  const fragment = document.createDocumentFragment();
  for (const row of rows) {
    const line = el("tr"); line.dataset.row = row.id;
    const place = el("th", "col-place"); place.scope = "row";
    place.append(el("span", "place", row.location), chips(row));
    const was = el("td", "diff"), wordt = el("td", "diff");
    was.append(...sideNodes(row, "was")); wordt.append(...sideNodes(row, "wordt"));
    const note = el("td", "col-note");
    const field = el("textarea", "note"); field.id = `note-${row.id}`; field.rows = 2; field.maxLength = state.config?.maxNoteCharacters || 1000;
    field.value = row.note?.text || ""; field.dataset.note = row.id; field.placeholder = "Typ een toelichting";
    field.setAttribute("aria-label", `Toelichting bij ${row.location}`);
    note.append(field);
    if (row.note?.source === "ai") note.append(el("span", "note-source", "Voorstel van AI. Lees het na."));
    line.append(place, was, wordt, note); fragment.append(line);
  }
  if (!rows.length) { const line = el("tr"), cell = el("td", "list-empty", "Alle wijzigingen zijn verborgen. Haal het vinkje hierboven weg om ze te zien."); cell.colSpan = 4; line.append(cell); fragment.append(line); }
  $("rows").replaceChildren(fragment);
  for (const field of $("rows").querySelectorAll(".note")) fit(field);
}
// A note field is as tall as its text, so a whole explanation can be read.
function fit(field) { field.style.height = "auto"; field.style.height = `${Math.min(320, Math.max(58, field.scrollHeight + 2))}px`; }
on($("rows"), "input", event => { if (event.target.matches(".note")) fit(event.target); });
// Both versions in full, change next to change. Long stretches of unchanged
// text are folded, so the changes stay easy to find.
const FOLD_FROM = 5;
function renderSide(result) {
  const byId = new Map(result.rows.map(row => [row.id, row]));
  const table = el("table", "ww side-table"), head = el("thead"), body = el("tbody"), headRow = el("tr");
  for (const label of [labels().old, labels().new]) { const cell = el("th", "", label); cell.scope = "col"; headRow.append(cell); }
  head.append(headRow); table.append(head, body);
  const pair = (left, right, className) => { const line = el("tr", className), a = el("td", "diff"), b = el("td", "diff"); a.append(...left); b.append(...right); line.append(a, b); return line; };
  const same = item => pair([document.createTextNode(item.text)], [document.createTextNode(item.text)], "same");
  for (let index = 0; index < result.sequence.length;) {
    const item = result.sequence[index];
    if (item.row) {
      const row = byId.get(item.row);
      if (state.hideMinor && isMinor(row)) body.append(pair([document.createTextNode(row.was)], [document.createTextNode(row.wordt)], "same"));
      else if (row.type === "moved") {
        const moved = [el("span", "", item.side === "was" ? row.was : row.wordt), el("span", "chip muted", item.side === "was" ? "Verplaatst, staat nu verderop of eerder" : "Verplaatst, stond eerst ergens anders")];
        body.append(item.side === "was" ? pair(moved, [], "moved") : pair([], moved, "moved"));
      } else body.append(pair(row.was === null ? [] : sideNodes(row, "was"), row.wordt === null ? [] : sideNodes(row, "wordt"), "changed"));
      index++; continue;
    }
    let end = index; while (end < result.sequence.length && !result.sequence[end].row) end++;
    const run = result.sequence.slice(index, end);
    if (run.length < FOLD_FROM) for (const entry of run) body.append(same(entry));
    else {
      body.append(same(run[0]));
      const hidden = run.slice(1, -1), line = el("tr", "fold"), cell = el("td"); cell.colSpan = 2;
      const button = el("button", "quiet", `${plural(hidden.length, "alinea", "alinea's")} zonder wijziging tonen`); button.type = "button";
      button.addEventListener("click", () => { line.replaceWith(...hidden.map(same)); announce(`${plural(hidden.length, "alinea", "alinea's")} zonder wijziging getoond.`); }, { signal: events.signal });
      cell.append(button); line.append(cell); body.append(line, same(run.at(-1)));
    }
    index = end;
  }
  $("side").replaceChildren(table);
}
function renderStats(result) {
  const { stats } = result, items = [];
  for (const [count, one, many, tone] of [[stats.changed, "gewijzigd", "gewijzigd", "type-changed"], [stats.added, "nieuw", "nieuw", "type-added"], [stats.removed, "vervallen", "vervallen", "type-removed"], [stats.moved, "verplaatst", "verplaatst", "type-moved"]]) {
    if (count) items.push(el("li", `chip ${tone}`, plural(count, one, many)));
  }
  items.push(el("li", "chip muted", `${plural(stats.unchanged, "alinea", "alinea's")} ongewijzigd`));
  $("stats").replaceChildren(...items);
}
function renderAi(record) {
  const explanation = record.explanation, available = state.config?.ai?.available, explainable = record.result.rows.some(row => row.type !== "moved" && !isMinor(row));
  const status = explanation.status, busy = ACTIVE.includes(status);
  show("ai", !record.result.identical && (status !== "none" || (available && explainable)));
  show("ai-progress", busy); show("ai-cancel", busy);
  show("ai-start", !busy && available && explainable);
  text("ai-start", status === "completed" ? "Opnieuw laten schrijven" : status === "none" ? "Toelichting laten schrijven" : "Opnieuw proberen");
  show("ai-badge", status === "completed"); text("ai-badge", "Voorstel van AI");
  const summary = status === "completed" ? explanation.summary || [] : [];
  show("ai-summary", summary.length > 0);
  $("ai-summary").replaceChildren(...summary.map(line => el("li", "", line)));
  if (busy) {
    $("ai-progress").value = explanation.progress?.percent || 0;
    text("ai-text", state.pollError ? "De status is nu niet op te halen. De server kan nog bezig zijn." : status === "queued" ? "In de wachtrij. De tabel hieronder is al klaar." : "Het taalmodel schrijft de toelichtingen. De tabel hieronder is al klaar; je kunt alvast lezen.");
  } else if (status === "completed") {
    const notes = [summary.length ? "Samenvatting van de wijzigingen. Lees haar na aan de hand van de tabel: het model kan zich vergissen." : "De toelichtingen staan in de tabel. Lees ze na: het model kan zich vergissen."];
    if (explanation.missing) notes.push(`Bij ${plural(explanation.missing, "wijziging", "wijzigingen")} kwam geen toelichting.`);
    if (explanation.skipped) notes.push(`Alleen de eerste ${number(state.config?.ai?.maxRows)} wijzigingen kregen een toelichting.`);
    text("ai-text", notes.join(" "));
  } else if (status === "failed") text("ai-text", errorMessage(explanation.error));
  else if (status === "cancelled") text("ai-text", "De toelichting is geannuleerd. De tabel is compleet.");
  else text("ai-text", "Wil je bij elke wijziging een korte toelichting en een samenvatting? De wijzigingen gaan dan naar het taalmodel. Wijzigingen in alleen leestekens of nummering slaat het model over.");
}

function valid() {
  const c = state.config;
  return Boolean(c && !state.pending && SIDES.every(side => $(`${side}-text`).value.trim() && $(`${side}-text`).value.length <= c.maxCharacters));
}
function render() {
  const c = state.config;
  text("error", state.error); show("error", state.error); show("login", /sessie.*verlopen/i.test(state.error || state.listError));
  show("boot-retry", !c && !state.pending);
  text("list-error", state.listError); show("list-error", state.listError);
  const locked = Boolean(state.pending || !c);
  for (const side of SIDES) {
    const field = $(`${side}-text`), length = field.value.length, tooLong = Boolean(c && length > c.maxCharacters);
    text(`${side}-count`, c ? `${number(length)} / ${chars(c.maxCharacters)}${tooLong ? " · te lang" : ""}` : chars(length));
    $(`${side}-count`).classList.toggle("over-limit", tooLong);
    field.disabled = !c; field.readOnly = locked; $(`${side}-choose`).disabled = locked;
    const uploading = state.pending === `upload-${side}`, uploaded = state.uploaded[side];
    show(`${side}-status`, uploading || uploaded);
    text(`${side}-status`, uploading ? "Bestand uploaden en tekst uitlezen… Dit kan enkele minuten duren." : uploaded ? `${uploaded.filename} · ${chars(uploaded.characters)} uitgelezen. Controleer de tekst hieronder.` : "");
  }
  $("run").disabled = !valid(); $("swap").disabled = locked; $("new").disabled = locked; $("refresh").disabled = Boolean(state.pending);
  text("run", state.pending === "compare" ? "Bezig met vergelijken…" : "Vergelijken");
  $("workspace").setAttribute("aria-busy", String(Boolean(state.pending)));
  const record = state.record;
  // With a result on screen the two texts make room for the table.
  show("form", !record); show("result", record);
  if (record) {
    const result = record.result, rows = visibleRows(result.rows, state.hideMinor), minor = result.rows.filter(isMinor).length;
    const signature = JSON.stringify([record.id, result.rows, record.explanation, state.hideMinor, state.view, state.pollError, labels()]);
    if (signature !== resultSignature) {
      resultSignature = signature;
      const focused = document.activeElement?.dataset?.note, draft = focused ? document.activeElement.value : null;
      text("result-title", record.title);
      text("result-names", [result.was_name && `${labels().old}: ${result.was_name}`, result.wordt_name && `${labels().new}: ${result.wordt_name}`].filter(Boolean).join(" · "));
      show("result-names", result.was_name || result.wordt_name);
      renderStats(result); show("identical", result.identical); show("result-body", !result.identical);
      for (const id of ["copy", "download", "continue"]) show(id, !result.identical);
      show("minor-wrap", minor > 0); text("minor-label", `Verberg ${plural(minor, "wijziging", "wijzigingen")} in alleen hoofdletters, leestekens of nummering`);
      $("hide-minor").checked = state.hideMinor;
      $("view-table").setAttribute("aria-pressed", String(state.view === "table")); $("view-side").setAttribute("aria-pressed", String(state.view === "side"));
      show("table-wrap", state.view === "table"); show("side", state.view === "side");
      if (state.view === "table") renderRows(rows); else renderSide(result);
      renderAi(record);
      // A re-render while someone types a note keeps the text and the cursor.
      if (focused) { const field = document.querySelector(`[data-note="${focused}"]`); if (field) { field.value = draft; field.focus(); } }
    }
    for (const id of ["copy", "download", "edit", "ai-start", "ai-cancel"]) $(id).disabled = Boolean(state.pending);
    text("download", state.pending === "export" ? "Wordt gemaakt…" : "Download Word");
  } else resultSignature = "";
  const signature = JSON.stringify([state.list, record?.id, state.listLoaded, state.listError, $("history-search").value]);
  if (signature !== listSignature) {
    listSignature = signature;
    const focused = document.activeElement?.dataset, restore = focused?.action ? { ...focused } : null;
    renderHistory(); text("history-count", state.list.length);
    if (restore) [...document.querySelectorAll("[data-action]")].find(button => button.dataset.id === restore.id && button.dataset.action === restore.action)?.focus();
  }
  for (const button of document.querySelectorAll("[data-action]")) button.disabled = Boolean(state.pending);
}
function configure() {
  const c = state.config;
  for (const [id, value] of [["was-label", c.labels.old], ["wordt-label", c.labels.new], ["th-was", c.labels.old], ["th-wordt", c.labels.new]]) text(id, value);
  for (const side of SIDES) $(`${side}-file`).accept = c.formats.map(format => "." + format).join(",");
  for (const node of document.querySelectorAll(".formats")) node.textContent = `${c.formats.join(", ").toUpperCase()} · max. ${number(Math.floor(c.maxUploadBytes / 1024 / 1024))} MB`;
  show("explain-wrap", c.ai.available); $("explain").checked = c.ai.available && c.ai.default;
  text("retention", `Vergelijkingen worden ${c.retentionDays} dagen bewaard, maximaal ${c.historyLimit} stuks.`);
  text("help-retention", `Van een upload wordt alleen de tekst gelezen; het bestand zelf wordt niet bewaard. Vergelijkingen vervallen ${c.retentionDays} dagen na aanmaak. Je bewaart maximaal ${c.historyLimit} vergelijkingen; de oudste maakt plaats voor een nieuwe.`);
  if (!c.ai.available) text("help-ai", "In deze omgeving staat de toelichting door AI uit. Er gaat dus geen tekst naar een taalmodel. Je kunt zelf bij elke wijziging een toelichting typen.");
}

// ── Server calls ─────────────────────────────────────────────────────
// A mutation is never retried automatically: an uncertain answer may already
// have created a record on the server.
async function run(pending, work) {
  if (state.pending) return false;
  state.pending = pending; state.error = ""; render();
  try { await work(); return true; }
  catch (error) { if (events.signal.aborted) return false; state.error = errorMessage(error); return false; }
  finally { state.pending = ""; render(); }
}
async function refresh() {
  try { state.list = (await api.list(events.signal)).comparisons; state.listError = ""; }
  catch (error) { if (events.signal.aborted) return; state.listError = errorMessage(error); }
  state.listLoaded = true; render();
}
function stopPolling() { generation++; if (pollTimer !== undefined) clearTimeout(pollTimer); pollTimer = undefined; }
// While the model writes, the record is fetched again; a late answer for a
// record that is no longer open is dropped.
function poll() {
  stopPolling(); state.pollError = false;
  if (!active()) return;
  const version = generation, id = state.record.id;
  const tick = async () => {
    try {
      const { comparison } = await api.get(id, events.signal);
      if (version !== generation || state.record?.id !== id) return;
      state.record = comparison; state.pollError = false;
      if (!active()) { render(); void refresh(); announce(comparison.explanation.status === "completed" ? "De toelichtingen zijn klaar. Lees ze na voordat je de tabel gebruikt." : "De toelichting is gestopt. De tabel is compleet."); return; }
    } catch { if (version !== generation) return; state.pollError = true; }
    render(); pollTimer = setTimeout(tick, state.pollError ? 5000 : 1500);
  };
  pollTimer = setTimeout(tick, 1000);
}
function showRecord(comparison, focus = true) {
  state.record = comparison; state.view = "table"; state.hideMinor = false; dirty = false; render(); poll();
  if (focus) { $("result-title").focus({ preventScroll: true }); $("result").scrollIntoView({ block: "start" }); }
}
async function boot() {
  await run("boot", async () => { state.config = await api.config(events.signal); });
  if (state.config) { configure(); render(); await refresh(); }
}
function clearWorkspace() {
  stopPolling(); state.record = null; state.error = ""; state.names = { was: "", wordt: "" }; state.uploaded = { was: null, wordt: null };
  for (const side of SIDES) $(`${side}-text`).value = "";
  dirty = false; show("handoff", false);
  if (state.config) $("explain").checked = state.config.ai.available && state.config.ai.default;
}
async function canReplace(message) { return !dirty || await ask("Werkruimte vervangen?", message, "Doorgaan"); }

for (const side of SIDES) {
  on($(`${side}-text`), "input", () => { dirty = true; state.error = ""; if (state.uploaded[side]) state.uploaded[side] = null; render(); });
  on($(`${side}-choose`), "click", () => $(`${side}-file`).click());
  on($(`${side}-file`), "change", () => { const file = $(`${side}-file`).files[0]; $(`${side}-file`).value = ""; void upload(side, file); });
  const zone = $(`${side}-dropzone`).closest(".text-panel");
  for (const event of ["dragenter", "dragover"]) on(zone, event, e => { e.preventDefault(); if (!$(`${side}-choose`).disabled) $(`${side}-dropzone`).classList.add("dragging"); });
  on(zone, "dragleave", e => { if (!zone.contains(e.relatedTarget)) $(`${side}-dropzone`).classList.remove("dragging"); });
  on(zone, "drop", e => {
    e.preventDefault(); $(`${side}-dropzone`).classList.remove("dragging");
    if (e.dataTransfer.files.length !== 1) { state.error = "Sleep één bestand naar de oude versie en één naar de nieuwe versie."; render(); return; }
    void upload(side, e.dataTransfer.files[0]);
  });
}
// Prevent the browser navigating to documents dropped outside the upload areas.
on(window, "dragover", e => e.preventDefault()); on(window, "drop", e => e.preventDefault());
async function upload(side, file) {
  if (!file || !state.config || state.pending) return;
  const problem = validateFile(file, state.config);
  if (problem) { state.error = problem; render(); return; }
  if ($(`${side}-text`).value.trim() && !await ask("Tekst vervangen?", `De uitgelezen tekst vervangt de tekst die nu bij de ${side === "was" ? "oude" : "nieuwe"} versie staat.`, "Vervangen")) return;
  await run(`upload-${side}`, async () => {
    const { upload: read } = await api.upload(file, events.signal);
    $(`${side}-text`).value = read.text; state.names[side] = read.filename; state.uploaded[side] = { filename: read.filename, characters: read.characters }; dirty = true;
    announce(`${read.filename} is uitgelezen. Controleer de tekst.`);
  });
}
on($("swap"), "click", () => {
  const a = $("was-text").value; $("was-text").value = $("wordt-text").value; $("wordt-text").value = a;
  state.names = { was: state.names.wordt, wordt: state.names.was }; state.uploaded = { was: state.uploaded.wordt, wordt: state.uploaded.was };
  dirty = true; render(); announce("De oude en de nieuwe versie zijn omgewisseld.");
});
on($("form"), "submit", async event => {
  event.preventDefault();
  if (!valid()) { state.error = "Vul de oude en de nieuwe versie in, binnen de tekenlimiet."; render(); return; }
  const body = { was: $("was-text").value, wordt: $("wordt-text").value, explain: $("explain").checked && state.config.ai.available };
  for (const side of SIDES) if (state.names[side]) body[`${side}_name`] = state.names[side].slice(0, 180);
  let created;
  if (!await run("compare", async () => { created = (await api.create(body, events.signal)).comparison; })) return;
  showRecord(created); void refresh();
  const total = created.result.rows.length;
  announce(created.result.identical ? "De twee versies zijn gelijk." : `De tabel is klaar: ${plural(total, "wijziging", "wijzigingen")}.`);
});
on($("new"), "click", async () => {
  if (!await canReplace("De teksten die je hebt ingevuld, verdwijnen.")) return;
  clearWorkspace(); render(); $("was-text").focus();
});
// Back to the two texts, as the comparison read them, to change and compare again.
on($("edit"), "click", () => {
  const record = state.record; if (!record) return;
  const both = versions(record.result);
  stopPolling(); state.record = null; state.names = { was: record.result.was_name, wordt: record.result.wordt_name }; state.uploaded = { was: null, wordt: null };
  $("was-text").value = both.was; $("wordt-text").value = both.wordt; dirty = false;
  render(); $("was-text").focus();
});
on($("view-table"), "click", () => { state.view = "table"; render(); });
on($("view-side"), "click", () => { state.view = "side"; render(); });
on($("hide-minor"), "change", () => { state.hideMinor = $("hide-minor").checked; render(); });
// A note is saved when the field is left.
on($("rows"), "change", async event => {
  const field = event.target.closest("[data-note]"), record = state.record; if (!field || !record) return;
  try {
    const { row } = await api.note(record.id, field.dataset.note, field.value, events.signal);
    if (state.record?.id !== record.id) return;
    const index = state.record.result.rows.findIndex(item => item.id === row.id);
    if (index >= 0) state.record.result.rows[index] = row;
    render(); announce("Toelichting opgeslagen.");
  } catch (error) { if (!events.signal.aborted) { state.error = errorMessage(error); render(); } }
});
on($("ai-start"), "click", async () => {
  const record = state.record; if (!record) return;
  const overwrite = record.result.rows.some(row => row.note?.source === "ai");
  if (overwrite && !await ask("Toelichtingen opnieuw laten schrijven?", "De voorstellen van AI worden vervangen. Toelichtingen die je zelf hebt geschreven of aangepast, blijven staan.", "Opnieuw schrijven")) return;
  if (await run("explain", async () => { state.record = (await api.explain(record.id, events.signal)).comparison; })) { poll(); announce("De toelichting wordt geschreven."); }
});
on($("ai-cancel"), "click", async () => {
  const record = state.record; if (!record) return;
  stopPolling();
  await run("explain", async () => { state.record = (await api.cancelExplain(record.id, events.signal)).comparison; });
  void refresh();
});
function withNotes(rows) { return rows.some(row => row.note); }
on($("copy"), "click", async () => {
  const record = state.record; if (!record) return;
  const rows = visibleRows(record.result.rows, state.hideMinor), notes = withNotes(rows);
  const plain = tableText(rows, labels(), notes);
  try {
    if (window.ClipboardItem && navigator.clipboard.write) {
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([tableMarkup(rows, labels(), notes)], { type: "text/html" }), "text/plain": new Blob([plain], { type: "text/plain" }) })]);
    } else await navigator.clipboard.writeText(plain);
    announce("Tabel gekopieerd. Plak hem in Word of in een e-mail."); text("copy", "Gekopieerd ✓"); setTimeout(() => text("copy", "Kopieer tabel"), 3000);
  } catch { state.error = "Kopiëren is niet toegestaan in deze browser. Gebruik Download Word."; render(); }
});
on($("download"), "click", async () => {
  const record = state.record; if (!record) return;
  await run("export", async () => {
    const blob = await api.exportDocx(record.id, { notes: true, layout: !state.hideMinor }, events.signal);
    const url = URL.createObjectURL(blob), link = document.createElement("a");
    link.href = url; link.download = `was-wordt-${record.title.replace(/[^\p{L}\p{N} _-]+/gu, " ").trim().replace(/\s+/g, "-").slice(0, 80) || "vergelijking"}.docx`;
    document.body.append(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    announce("Het Word-bestand met de was-wordt-tabel is gedownload.");
  });
});
on($("refresh"), "click", () => refresh());
on($("history-search"), "input", () => render());
on($("boot-retry"), "click", () => boot());
async function openRecord(id) {
  let found;
  if (!await run("open", async () => { found = (await api.get(id, events.signal)).comparison; })) return false;
  clearWorkspace(); showRecord(found);
  return true;
}
on($("history"), "click", async event => {
  const button = event.target.closest("[data-action]"); if (!button || state.pending) return;
  const { action: verb, id } = button.dataset, record = state.list.find(item => item.id === id); if (!record) return;
  if (verb === "open") {
    if (!await canReplace("De teksten die je hebt ingevuld, verdwijnen.")) return;
    await openRecord(id);
  } else if (verb === "rename") {
    const title = await ask("Naam wijzigen", "Deze naam staat in je lijst en boven de tabel in het Word-bestand.", "Naam opslaan", record.title);
    if (title === false) return;
    if (await run("rename", async () => { await api.rename(id, title, events.signal); if (state.record?.id === id) state.record.title = title; })) await refresh();
  } else if (verb === "delete") {
    if (!await ask("Definitief verwijderen?", "De twee teksten, de tabel en de toelichtingen worden van de server verwijderd. Dit kun je niet ongedaan maken; back-ups kunnen langer blijven bestaan.", "Verwijderen")) return;
    if (await run("delete", async () => { await api.remove(id, events.signal); if (state.record?.id === id) clearWorkspace(); })) { await refresh(); announce("Vergelijking verwijderd."); $("refresh").focus(); }
  }
});
// Ctrl/Cmd + Enter starts comparing from anywhere in the form.
on(document, "keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter" && !state.record && !$("run").disabled && !document.querySelector("dialog[open]")) { event.preventDefault(); $("form").requestSubmit(); }
});
// Mobile: the list is a drawer behind the menu button, as in the other apps.
const narrow = window.matchMedia("(max-width: 900px)");
function menuState() {
  const open = narrow.matches ? document.body.classList.contains("sidebar-open") : !document.body.classList.contains("sidebar-collapsed");
  $("menu").setAttribute("aria-expanded", String(open));
  $("menu").setAttribute("aria-label", open ? "Mijn vergelijkingen verbergen" : "Mijn vergelijkingen tonen");
  $("menu").title = open ? "Zijbalk inklappen" : "Zijbalk uitklappen";
}
function setMenu(open) {
  document.body.classList.toggle("sidebar-open", open); show("scrim", open); menuState();
  if (open) $("history-search").focus();
}
function setCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  try { collapsed ? localStorage.setItem("vergelijken-sidebar", "collapsed") : localStorage.removeItem("vergelijken-sidebar"); } catch { /* optional preference */ }
  menuState();
}
try { document.body.classList.toggle("sidebar-collapsed", localStorage.getItem("vergelijken-sidebar") === "collapsed"); } catch { /* optional preference */ }
menuState();
on(narrow, "change", () => { setMenu(false); });
on($("menu"), "click", () => narrow.matches ? setMenu(!document.body.classList.contains("sidebar-open")) : setCollapsed(!document.body.classList.contains("sidebar-collapsed")));
on($("scrim"), "click", () => setMenu(false));
on(document, "keydown", event => { if (event.key === "Escape" && document.body.classList.contains("sidebar-open")) { setMenu(false); $("menu").focus(); } });
on($("sidebar"), "click", event => { if (narrow.matches && event.target.closest('[data-action="open"], #new')) setMenu(false); });// "Verder in…": take the table to the chat or the new version to another app,
// and receive a text that another app sent here. The text travels in the
// session storage of this tab for at most two minutes and is removed on
// arrival (see shared/app-handoff.js).
let continueTargets = [];
void loadHandoffTargets("vergelijken", undefined, loadAppAccess()).then(targets => { continueTargets = targets; });
setupContinueMenu({
  button: $("continue"), menu: $("continue-menu"), signal: events.signal,
  targets: () => continueTargets,
  pick: target => {
    const record = state.record; if (!record) return null;
    const rows = visibleRows(record.result.rows, state.hideMinor);
    // The chat gets the table to ask questions about; another app gets the new version to work on.
    return { from: "vergelijken", text: target.id === "chat" ? chatMaterial("een was-wordt-tabel uit de app Vergelijken (kolommen: plek, oude tekst, nieuwe tekst)", tableText(rows, labels(), withNotes(rows))) : versions(record.result).wordt };
  },
  fail: message => { state.error = message; render(); },
});
function receiveHandoff() {
  if (!state.config) return;
  const handoff = takeHandoff("vergelijken"); if (!handoff) return;
  const origin = HANDOFF_APPS[handoff.from];
  clearWorkspace(); $("wordt-text").value = handoff.text; dirty = true;
  text("handoff-text", `Deze tekst komt uit ${origin.article} en staat bij de nieuwe versie. Zet de oude versie ernaast en klik op Vergelijken.`);
  text("handoff-back", `Terug naar ${origin.article}`); $("handoff-back").href = handoff.back;
  show("handoff", true); render(); $("was-text").focus();
  announce(`Tekst overgenomen uit ${origin.article}.`);
}
on($("handoff-close"), "click", () => show("handoff", false));
on(window, "beforeunload", event => { if (dirty) { event.preventDefault(); event.returnValue = ""; } });
// Abort on navigation, including bfcache. Returning creates fresh state rather
// than reviving a stopped page with stale private document text.
on(window, "pagehide", () => { stopPolling(); events.abort(); resolveDialog?.(false); });
window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
// A link from the chat or the start page (#open=<id>) opens that comparison directly.
async function openFromLink() {
  const match = /^#open=([0-9a-f-]{36})$/.exec(window.location.hash);
  if (!match || !state.config) return;
  window.history.replaceState(null, "", window.location.pathname + window.location.search);
  if (!await openRecord(match[1])) { state.error = "Deze vergelijking is niet (meer) beschikbaar. Ze is misschien verwijderd of verlopen."; render(); }
}
render();
void boot().then(openFromLink).then(receiveHandoff);
on(window, "hashchange", () => { void openFromLink(); });
// The short tour of this app, the first time someone opens it (see shared/tour.js).
startAppTour("vergelijken");
