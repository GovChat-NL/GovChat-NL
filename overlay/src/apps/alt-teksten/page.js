import { applyLibreChatTheme } from "../../shared/theme.js";
import { librechatFetch } from "../../shared/librechat-api.js";
import { ORIGIN_TEXT, WARNING_TEXT, counts, createApi, errorMessage, extensions, filterImages, isPicture, nextOpen, validateFile } from "./api.js?v=20261218-1";
import { startAppTour } from "../../shared/tour.js?v=20261218-2";


// Alt-teksten follows the other GovChat apps: a sidebar with your own uploads
// and one workspace. Pictures, documents and texts live on the server; nothing
// of it is kept in browser storage.
const $ = id => document.getElementById(id);
const events = new AbortController();
const on = (element, event, fn, options = {}) => element.addEventListener(event, fn, { signal: events.signal, ...options });
const text = (id, value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
const show = (id, value) => { $(id).hidden = !value; };
const number = value => Number(value || 0).toLocaleString("nl-NL");
const el = (tag, className, content) => { const node = document.createElement(tag); if (className) node.className = className; if (content !== undefined) node.textContent = content; return node; };
const api = createApi();
const state = { config: null, documents: [], listsLoaded: false, listError: "", current: null, error: "", filter: "alle", currentImage: "", busy: "", uploading: "", refused: [] };
let pollTimer = 0, disposed = false, selectVersion = 0;
const isActive = record => ["queued", "running"].includes(record?.status);
// A ready upload can still have pictures that wait for a (new) proposal.
const isWorking = record => isActive(record) || (record?.counts?.wacht > 0);

applyLibreChatTheme();
function themeButton() { $("theme").setAttribute("aria-pressed", String(document.documentElement.classList.contains("dark"))); }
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
    if (/^\/(?!\/)/.test(url)) {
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
    text("dialog-error", "Geef het document een naam."); show("dialog-error", true); $("rename-value").focus(); return;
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
function announce(message) { text("announcement", ""); text("announcement", message); }
function fail(error) { state.error = errorMessage(error); render(); }
// ---- Sidebar ---------------------------------------------------------------
const time = value => new Date(value).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
const date = value => new Date(value).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
function dayLabel(value) {
  const day = new Date(value), today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return "Vandaag";
  if (day.toDateString() === yesterday.toDateString()) return "Gisteren";
  return day.toLocaleDateString("nl-NL", { weekday: "long", day: "numeric", month: "long" });
}
function action(label, verb, record) {
  const button = el("button", "", label); button.type = "button";
  button.dataset.action = verb; button.dataset.id = record.id;
  button.setAttribute("aria-label", `${label}: ${record.title}`); return button;
}
const FORMAT_LABEL = { afbeeldingen: "Afbeeldingen", docx: "Word", pdf: "PDF" };
const plural = (n, one, many) => `${number(n)} ${n === 1 ? one : many}`;
function statusChip(record) {
  if (isActive(record)) return ["Bezig", "busy"];
  if (record.status === "failed") return ["Mislukt", "error"];
  if (record.counts?.wacht) return ["Voorstel wordt gemaakt", "busy"];
  if (record.counts?.voorstel) return [`${number(record.counts.voorstel)} te beoordelen`, "attention"];
  return ["Klaar", "done"];
}
let listSignature = "";
function renderList() {
  const query = $("history-search").value.trim().toLowerCase();
  const records = state.documents.filter(record => !query || record.title.toLowerCase().includes(query));
  const signature = JSON.stringify([query, state.listsLoaded, state.listError, state.current?.id, records.map(r => [r.id, r.title, r.status, r.counts, r.imageCount])]);
  text("history-count", state.documents.length);
  text("list-error", state.listError); show("list-error", Boolean(state.listError));
  if (signature === listSignature) return;
  listSignature = signature;
  const fragment = document.createDocumentFragment();
  if (!records.length) fragment.append(el("li", "list-empty", !state.listsLoaded ? "Laden…" : query ? "Geen uploads gevonden." : "Nog geen uploads. Je uploads verschijnen hier."));
  let lastDay = "";
  for (const record of records) {
    const day = new Date(record.createdAt).toDateString();
    if (day !== lastDay) { lastDay = day; fragment.append(el("li", "group-label", dayLabel(record.createdAt))); }
    const item = el("li", "text-item");
    if (state.current?.id === record.id) { item.classList.add("selected"); item.setAttribute("aria-current", "true"); }
    const open = action(record.title, "open", record); open.className = "record-open";
    open.setAttribute("aria-label", `Openen: ${record.title}`);
    open.replaceChildren(el("span", "record-name", record.title));
    open.append(el("span", "record-meta", [time(record.createdAt), FORMAT_LABEL[record.format], record.imageCount ? plural(record.imageCount, "afbeelding", "afbeeldingen") : ""].filter(Boolean).join(" · ")));
    const [label, tone] = statusChip(record);
    open.append(el("span", `chip ${tone}`, label));
    const buttons = el("div", "record-buttons");
    buttons.append(action("Naam wijzigen", "rename", record), action("Verwijderen", "delete", record));
    item.append(open, buttons); fragment.append(item);
  }
  $("history").replaceChildren(fragment);
}

// ---- Previews ------------------------------------------------------------------
// Pictures are fetched with the same authentication as the API and shown from
// memory; they are released when another upload is opened.
let previewUrls = new Map(), renderedDocument = "";
function releasePreviews() {
  for (const url of previewUrls.values()) URL.revokeObjectURL(url);
  previewUrls = new Map(); renderedDocument = "";
}
async function loadPreview(record, image, holder) {
  const key = `${record.id}/${image.id}`;
  const display = url => {
    const picture = document.createElement("img"); picture.src = url; picture.alt = `Voorbeeld: ${image.label}`;
    const placeholder = holder.querySelector(".no-preview");
    if (placeholder) placeholder.replaceWith(picture); else holder.prepend(picture);
  };
  if (previewUrls.has(key)) { display(previewUrls.get(key)); return; }
  try {
    const blob = await api.preview(record.id, image.id, events.signal);
    if (state.current?.id !== record.id) return;
    const url = URL.createObjectURL(blob); previewUrls.set(key, url); display(url);
  } catch { const placeholder = holder.querySelector(".no-preview"); if (placeholder) placeholder.textContent = "Voorbeeld kon niet worden geladen."; }
}

// ---- Review ------------------------------------------------------------------------
const LONG_KINDS = new Set(["grafiek", "schema", "kaart", "tekst", "schermafbeelding"]);
const kindLabel = kind => state.config?.kinds?.[kind] || (kind === "vorm" ? "Vorm" : kind === "afbeelding" ? "Afbeelding" : "");
const SPARKLE = '<svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor" aria-hidden="true" focusable="false"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9z"/></svg>';
const ICONS = {
  check: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m5 12 5 5 9-10"/></svg>',
  copy: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  again: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/></svg>',
};
// Fixed markup only; never text from the server or the user.
const iconButton = (className, icon, label) => { const button = el("button", className); button.type = "button"; button.innerHTML = ICONS[icon]; button.append(el("span", "", label)); return button; };
function statusPill(image) {
  if (image.status === "wacht") { const pill = el("span", "pill ai working"); pill.innerHTML = SPARKLE; pill.append(el("span", "", "AI schrijft een voorstel…")); return pill; }
  if (image.status === "goedgekeurd") { const pill = el("span", "pill done"); pill.innerHTML = ICONS.check; pill.append(el("span", "", "Goedgekeurd")); return pill; }
  if (image.origin === "model") { const pill = el("span", "pill ai"); pill.innerHTML = SPARKLE; pill.append(el("span", "", "AI-voorstel")); return pill; }
  return el("span", "pill attention", "Schrijf zelf");
}
function previewBox(record, image, className) {
  const figure = el("div", className);
  if (image.preview) { figure.append(el("span", "no-preview", "Laden…")); void loadPreview(record, image, figure); }
  else figure.append(el("span", "no-preview", image.chart ? "Grafiek uit Word: de AI leest de gegevens, niet het beeld." : "Geen voorbeeld"));
  if (image.kind && kindLabel(image.kind) && image.kind !== "afbeelding") figure.append(el("span", "kind", kindLabel(image.kind)));
  return figure;
}
// An approved picture folds into one line: picture, text and two buttons.
function approvedCard(record, image) {
  const item = el("li", "image-card compact"); item.id = `image-${image.id}`; item.dataset.image = image.id; item.dataset.status = image.status;
  const body = el("div", "image-body");
  const head = el("div", "image-head");
  const title = el("h3", "", image.label); title.id = `label-${image.id}`;
  head.append(title, statusPill(image)); body.append(head);
  body.append(image.decorative ? el("p", "final muted", image.origin === "bestaand" && image.existingDecorative ? "Decoratief (stond al zo in het document)." : "Decoratief: de alt-tekst blijft leeg.") : el("p", "final", image.alt));
  if (image.origin === "bestaand" && !image.existingDecorative) body.append(el("p", "origin-note", "Stond al zo in het bestand."));
  const controls = el("div", "image-controls");
  const reopen = iconButton("ghost", "edit", "Bewerken"); reopen.dataset.approve = image.id; reopen.disabled = Boolean(state.busy);
  reopen.setAttribute("aria-label", `Bewerken: ${image.label}`); controls.append(reopen);
  if (!image.decorative) { const copy = iconButton("ghost", "copy", "Kopiëren"); copy.dataset.copy = image.id; copy.setAttribute("aria-label", `Kopieer alt-tekst: ${image.label}`); controls.append(copy); }
  body.append(controls);
  item.append(previewBox(record, image, "image-preview small"), body);
  return item;
}
function imageCard(record, image) {
  if (image.status === "goedgekeurd") return approvedCard(record, image);
  const item = el("li", "image-card"); item.id = `image-${image.id}`; item.dataset.image = image.id; item.dataset.status = image.status;
  if (image.id === state.currentImage) item.classList.add("current");
  const body = el("div", "image-body");
  const head = el("div", "image-head");
  const title = el("h3", "", image.label); title.id = `label-${image.id}`;
  head.append(title, statusPill(image)); body.append(head);
  if (image.existingAlt && image.origin !== "bestaand") body.append(el("p", "existing", `Nu in het bestand: “${image.existingAlt}”${image.quality === "zwak" ? " (onbruikbaar)" : ""}`));
  if (image.origin !== "model" && ORIGIN_TEXT[image.origin]) body.append(el("p", "origin-note", ORIGIN_TEXT[image.origin]));
  if (image.error && image.origin === "mislukt") body.append(el("p", "origin-note", errorMessage({ code: image.error })));
  if (image.status === "wacht") {
    const skeleton = el("div", "skeleton"); skeleton.setAttribute("aria-hidden", "true");
    skeleton.append(el("span"), el("span"), el("span"));
    body.append(skeleton);
    item.append(previewBox(record, image, "image-preview scanning"), body);
    return item;
  }
  const busy = Boolean(state.busy);
  const altId = `alt-${image.id}`, longId = `long-${image.id}`;
  const field = el("div", `field${image.decorative ? " is-decorative" : ""}`);
  const altLabel = el("label", "field-label", "Alt-tekst"); altLabel.htmlFor = altId;
  const alt = el("textarea", "alt-text"); alt.id = altId; alt.rows = 2; alt.value = image.alt || ""; alt.dataset.field = "alt"; alt.disabled = busy || image.decorative;
  alt.placeholder = image.decorative ? "Decoratief: geen alt-tekst nodig" : "Beschrijf wat de afbeelding hier betekent";
  alt.setAttribute("aria-describedby", `count-${image.id} warn-${image.id} keys-${image.id}`);
  const footer = el("div", "field-foot");
  const toggle = el("label", "switch");
  const box = el("input"); box.type = "checkbox"; box.setAttribute("role", "switch"); box.checked = Boolean(image.decorative); box.dataset.field = "decorative"; box.disabled = busy;
  toggle.append(box, el("span", "track"), el("span", "", "Decoratief"));
  toggle.title = "Alleen versiering: de alt-tekst blijft leeg en een schermlezer slaat de afbeelding over.";
  const length = (image.alt || "").length, max = state.config.maxAltChars;
  const counter = el("span", `counter${length > max ? " over" : ""}`, `${number(length)}/${number(max)}`); counter.id = `count-${image.id}`;
  counter.setAttribute("aria-label", `${number(length)} van maximaal ${number(max)} tekens`);
  footer.append(toggle, counter);
  field.append(altLabel, alt, footer);
  body.append(field);
  const warnings = el("ul", "warnings"); warnings.id = `warn-${image.id}`;
  for (const warning of image.warnings || []) warnings.append(el("li", "", WARNING_TEXT[warning] || warning));
  body.append(warnings);
  if (!image.decorative) {
    const details = el("details", "long"); details.open = Boolean(image.long) || LONG_KINDS.has(image.kind);
    const summary = el("summary", "", image.long ? "Lange beschrijving" : "Lange beschrijving toevoegen (bij een grafiek, schema of kaart)");
    const longLabel = el("label", "sr-only", "Lange beschrijving"); longLabel.htmlFor = longId;
    const long = el("textarea", "long-text"); long.id = longId; long.rows = 4; long.value = image.long || ""; long.dataset.field = "long"; long.disabled = busy;
    details.append(summary, longLabel, long);
    if (record.format !== "afbeeldingen") details.append(el("p", "hint", "De lange beschrijving komt niet in het bestand. Zet hem in de tekst bij de afbeelding of in een bijlage."));
    body.append(details);
  }
  const controls = el("div", "image-controls");
  const approve = iconButton("primary", "check", "Goedkeuren"); approve.dataset.approve = image.id; approve.disabled = busy;
  approve.setAttribute("aria-label", `Goedkeuren: ${image.label}`);
  controls.append(approve);
  if (!image.decorative) { const copy = iconButton("ghost", "copy", "Kopiëren"); copy.dataset.copy = image.id; copy.disabled = !image.alt; copy.setAttribute("aria-label", `Kopieer alt-tekst: ${image.label}`); controls.append(copy); }
  if (image.preview || image.chart) { const again = iconButton("ghost", "again", "Nieuw voorstel"); again.dataset.again = image.id; again.disabled = busy; again.setAttribute("aria-label", `Nieuw voorstel: ${image.label}`); controls.append(again); }
  const keys = el("span", "keys", "Ctrl+Enter keurt goed"); keys.id = `keys-${image.id}`; controls.append(keys);
  body.append(controls);
  item.append(previewBox(record, image, "image-preview"), body);
  return item;
}
let listKey = "";
function renderImages(record) {
  const visible = filterImages(record.images, state.filter);
  // Rebuild only when something changed that the user did not type themselves.
  const key = JSON.stringify([record.id, state.filter, state.busy, state.currentImage, visible.map(image => [image.id, image.status, image.alt, image.long, image.decorative, image.kind, image.origin, image.preview])]);
  if (key === listKey && renderedDocument === record.id) return;
  const active = document.activeElement?.closest?.(".image-card") && document.activeElement;
  const focus = active ? { id: active.closest(".image-card").dataset.image, field: active.dataset.field, approve: active.dataset.approve, start: active.selectionStart } : null;
  listKey = key;
  // Text that is typed but not yet saved survives a rebuild (new proposals arrive while you type).
  const drafts = renderedDocument === record.id ? [...$("images").querySelectorAll("textarea[data-dirty]")].map(field => ({ id: field.closest(".image-card").dataset.image, field: field.dataset.field, value: field.value })) : [];
  if (renderedDocument !== record.id) { releasePreviews(); renderedDocument = record.id; }
  const fragment = document.createDocumentFragment();
  if (!visible.length) fragment.append(el("li", "list-empty", record.images.length ? "Geen afbeeldingen in deze weergave." : "Geen afbeeldingen."));
  for (const image of visible) fragment.append(imageCard(record, image));
  $("images").replaceChildren(fragment);
  for (const draft of drafts) {
    const field = $(`image-${draft.id}`)?.querySelector(`textarea[data-field="${draft.field}"]`);
    if (field && !field.disabled) { field.value = draft.value; field.dataset.dirty = "1"; }
  }
  if (focus) {
    const card = $(`image-${focus.id}`);
    const target = card?.querySelector(focus.field ? `[data-field="${focus.field}"]` : focus.approve ? "[data-approve]" : "button");
    if (target && !target.disabled) { target.focus(); if (focus.start !== undefined && target.setSelectionRange) target.setSelectionRange(focus.start, focus.start); }
  }
}
function renderReview(record) {
  const tally = counts(record.images);
  text("doc-title", record.title);
  text("doc-meta", [FORMAT_LABEL[record.format], plural(record.images.length, "afbeelding", "afbeeldingen"), record.pageCount ? plural(record.pageCount, "pagina", "pagina's") : "", `vervalt ${date(record.expiresAt)}`].filter(Boolean).join(" · "));
  const open = tally.open, done = !open && tally.alle > 0;
  // With nothing left to review, an empty "Te beoordelen" view helps nobody: show them all.
  if (done && state.filter === "open") state.filter = "alle";
  const percent = tally.alle ? Math.round(tally.goedgekeurd / tally.alle * 100) : 0;
  $("ring-done").setAttribute("stroke-dasharray", `${percent} 100`);
  text("ring-text", `${percent}%`);
  $("progress-card").classList.toggle("done", done);
  text("progress-title", tally.wacht ? "De AI schrijft voorstellen" : done ? "Alles beoordeeld" : "Beoordelen");
  text("progress-text", tally.wacht ? `Nog ${plural(tally.wacht, "voorstel", "voorstellen")} onderweg. Je kunt de klaarstaande voorstellen al beoordelen.` : open ? `${number(tally.goedgekeurd)} van ${number(tally.alle)} goedgekeurd, nog ${number(open)} te beoordelen.` : record.format === "docx" || record.format === "pdf" && record.tagged ? "Download het document met de alt-teksten erin." : "Kopieer de teksten of download ze als lijst.");
  for (const key of ["alle", "open", "goedgekeurd"]) text(`count-${key}`, number(tally[key]));
  for (const button of document.querySelectorAll("[data-filter]")) button.setAttribute("aria-pressed", String(button.dataset.filter === state.filter));
  show("next-open", !done);
  $("next-open").disabled = !record.images.some(image => image.status === "voorstel");
  if ($("review-context").value !== record.context) $("review-context").value = record.context;
  if (document.activeElement !== $("review-note") && $("review-note").value !== (record.note || "")) $("review-note").value = record.note || "";
  const place = state.config.contexts.find(context => context.id === record.context)?.label || "";
  text("context-summary", [place, record.note].filter(Boolean).join(" · "));
  const document_ = record.format === "docx" || record.format === "pdf" && record.tagged;
  show("download", document_); show("add-images", record.format === "afbeeldingen");
  text("download", state.busy === "export" ? "Wordt gemaakt…" : record.format === "docx" ? "Download Word-document" : "Download PDF");
  $("download").disabled = Boolean(state.busy) || tally.wacht > 0;
  $("download").classList.toggle("ready", done);
  $("download-texts").disabled = Boolean(state.busy);
  const notices = [];
  if (record.format === "pdf" && !record.tagged) notices.push(["Deze PDF heeft geen tags", "In een PDF zonder tags kan de app geen alt-teksten zetten. Je krijgt de teksten als lijst. Zet ze in het brondocument (bijvoorbeeld in Word) en exporteer opnieuw als PDF met de optie voor toegankelijkheid of tags aan."]);
  if (record.format === "pdf" && record.tagged && record.images.some(image => image.decorative)) notices.push(["Decoratieve afbeeldingen in een PDF", "Een PDF kent bij een figuur geen markering voor decoratief. De app laat die figuren zoals ze zijn. Markeer ze in het brondocument als decoratief, of maak er in een PDF-editor een artefact van."]);
  if (record.format === "docx" && record.images.some(image => image.linked)) notices.push(["Gekoppelde afbeeldingen", "Sommige afbeeldingen staan niet in het document zelf maar zijn gekoppeld aan een bestand of website. Die kan de app niet bekijken; schrijf de tekst zelf."]);
  if (record.modelErrors) notices.push(["Niet voor elke afbeelding is een voorstel gemaakt", "Bij die afbeeldingen staat waarom. Vraag een nieuw voorstel of schrijf de tekst zelf."]);
  show("doc-notice", notices.length > 0);
  $("doc-notice").replaceChildren(...notices.flatMap(([title, detail]) => [el("strong", "", title), el("p", "", detail)]));
  renderImages(record);
}
function render() {
  if (disposed) return;
  renderList();
  const errors = [...(state.refused || []), state.error].filter(Boolean).join("\n");
  text("error", errors); show("error", Boolean(errors));
  const record = state.current, ready = Boolean(state.config);
  $("choose").disabled = !ready || Boolean(state.uploading); $("new").disabled = !ready;
  text("upload-status", state.uploading); show("upload-status", Boolean(state.uploading));
  // Once the pictures are found, the review opens: proposals appear as the AI writes them.
  const reviewing = record?.status === "ready" || (record?.status === "running" && Boolean(record.progress) && record.images.length > 0);
  show("start", !record); show("busy", isActive(record) && !reviewing); show("failed", record?.status === "failed"); show("review", reviewing);
  if (!reviewing) { releasePreviews(); listKey = ""; }
  if (isActive(record) && !reviewing) {
    const progress = record.progress;
    text("busy-title", record.format === "afbeeldingen" ? "De afbeeldingen worden bekeken" : `${record.title} wordt gelezen`);
    text("busy-detail", progress?.total ? `Voorstel ${number(Math.min(progress.total, progress.done + 1))} van ${number(progress.total)} wordt gemaakt.` : record.format === "afbeeldingen" ? "Het voorstel wordt gemaakt." : "De afbeeldingen in het bestand worden opgezocht.");
    $("busy-bar").value = progress?.total ? 10 + 90 * progress.done / progress.total : record.status === "running" ? 5 : 0;
  }
  if (record?.status === "failed") text("failed-detail", errorMessage({ code: record.error?.code, reference: record.error?.reference }));
  show("retry", record?.status === "failed" && record.format !== "afbeeldingen");
  if (reviewing) renderReview(record);
}

// ---- Loading and polling -------------------------------------------------------
async function refreshList() {
  try {
    const { documents } = await api.documents(events.signal);
    state.documents = documents; state.listError = ""; state.listsLoaded = true;
  } catch (error) {
    if (events.signal.aborted) return;
    state.listError = errorMessage(error); state.listsLoaded = true;
    if (error.status === 401) show("login", true);
  }
}
function schedulePoll() {
  clearTimeout(pollTimer);
  if (disposed || !state.documents.some(isWorking) && !isWorking(state.current)) return;
  pollTimer = setTimeout(poll, 1500);
}
async function poll() {
  await refreshList();
  const current = state.current;
  if (current && isWorking(current)) {
    const summary = state.documents.find(record => record.id === current.id);
    if (!summary) state.current = null;
    else if (summary.status !== current.status || summary.updatedAt !== current.updatedAt) await reload(current.id);
  }
  render(); schedulePoll();
}
async function reload(id) {
  try {
    const { document: record } = await api.document(id, events.signal);
    if (state.current?.id === id) state.current = record;
  } catch (error) { if (error.status === 404) state.current = null; }
}
async function select(id) {
  const version = ++selectVersion;
  state.error = ""; state.currentImage = ""; state.filter = "alle";
  try {
    const { document: record } = await api.document(id, events.signal);
    if (version !== selectVersion) return;
    state.current = record;
  } catch (error) { if (version === selectVersion) { state.current = null; fail(error); } }
  render(); schedulePoll();
}
function placeChips(value) {
  $("context").replaceChildren(...state.config.contexts.map(context => {
    const label = el("label", "place-chip"), input = el("input");
    input.type = "radio"; input.name = "place"; input.value = context.id; input.checked = context.id === value;
    label.append(input, el("span", "", context.label));
    return label;
  }));
}
const selectedPlace = () => document.querySelector('input[name="place"]:checked')?.value || state.config.defaultContext;
function contextOptions(select, value) {
  select.replaceChildren(...state.config.contexts.map(context => { const option = el("option", "", context.label); option.value = context.id; return option; }));
  select.value = value;
}
async function boot() {
  show("boot-retry", false); show("login", false); state.error = "";
  try {
    state.config = await api.config(events.signal);
  } catch (error) {
    state.error = errorMessage(error); show("login", error.status === 401); show("boot-retry", error.status !== 401 && error.code !== "DISABLED");
    render(); return;
  }
  const config = state.config;
  $("file").accept = extensions(config).map(extension => `.${extension}`).join(",");
  const word = config.formats.includes("docx"), pdf = config.formats.includes("pdf");
  text("drop-title", word || pdf ? `Sleep afbeeldingen${word && pdf ? ", een Word-document of een PDF" : word ? " of een Word-document" : " of een PDF"} hierheen` : "Sleep afbeeldingen hierheen");
  text("formats", `Afbeeldingen (PNG, JPG, GIF, WebP)${word ? ", Word (.docx)" : ""}${pdf ? ", PDF" : ""}. Maximaal ${Math.round(config.maxUploadBytes / 1024 / 1024)} MB en ${number(config.maxImages)} afbeeldingen per bestand.`);
  placeChips(config.defaultContext); contextOptions($("review-context"), config.defaultContext);
  show("external-warning", config.externalModel !== false); show("help-external", config.externalModel !== false);
  text("retention", `Uploads worden ${number(config.retentionDays)} dagen bewaard en daarna verwijderd. Je kunt ze ook zelf verwijderen.`);
  text("help-privacy", `Je afbeeldingen, documenten en teksten worden voor je account op de server bewaard en na ${number(config.retentionDays)} dagen verwijderd. Alleen jij ziet ze. Om een voorstel te maken, gaat elke afbeelding naar het taalmodel dat je organisatie heeft ingesteld.`);
  if (!config.modelConfigured) state.error = "Er is geen taalmodel ingesteld. Je kunt afbeeldingen uploaden en zelf teksten schrijven, maar de app doet geen voorstellen. Neem contact op met je beheerder.";
  await refreshList();
  const wanted = new URLSearchParams(window.location.hash.slice(1)).get("open");
  if (wanted && state.documents.some(record => record.id === wanted)) await select(wanted);
  else { render(); schedulePoll(); }
}

// ---- Actions -------------------------------------------------------------------
const QUEUE_WAIT = 2500, QUEUE_PATIENCE = 10 * 60 * 1000;
async function send(call) {
  for (let waited = 0; ; waited += QUEUE_WAIT) {
    try { return await call(); }
    catch (failure) {
      if (failure.code !== "QUEUE_FULL" || waited >= QUEUE_PATIENCE || events.signal.aborted) throw failure;
      await new Promise(resolve => setTimeout(resolve, QUEUE_WAIT));
    }
  }
}
// Pictures together become one set; each document becomes its own upload.
async function uploadFiles(files, target = null) {
  if (!state.config || state.uploading) return;
  state.error = ""; state.refused = [];
  const problems = [];
  let last = null, done = 0, set = target;
  const all = [...files];
  const options = { context: selectedPlace(), note: $("note").value.trim() };
  for (const [index, file] of all.entries()) {
    const problem = validateFile(file, state.config) || (target && !isPicture(file.name) ? "Bij losse afbeeldingen kun je alleen afbeeldingen toevoegen." : "");
    if (problem) { problems.push(`${file.name}: ${problem}`); continue; }
    state.uploading = `${file.name} wordt geüpload (${index + 1} van ${all.length})…`; render();
    try {
      if (isPicture(file.name) && set) last = (await send(() => api.addImage(set, file, events.signal))).document;
      else {
        last = (await send(() => api.upload(file, options, events.signal))).document;
        if (isPicture(file.name)) set = last.id;
      }
      done++;
    } catch (error) {
      problems.push(`${file.name}: ${errorMessage(error)}`);
      if ([401, 429].includes(error.status)) { problems.push(...all.slice(index + 1).map(rest => `${rest.name}: niet geüpload, probeer het daarna opnieuw.`)); break; }
    }
  }
  state.uploading = ""; state.refused = problems.length ? [`${problems.length === 1 ? "1 bestand is" : `${problems.length} bestanden zijn`} niet toegevoegd:`, ...problems] : [];
  await refreshList();
  if (last) { announce(done === 1 ? "Bestand geüpload. De voorstellen worden gemaakt." : `${done} bestanden geüpload.`); await select(last.id); }
  else render();
}
on($("choose"), "click", () => $("file").click());
on($("new"), "click", () => { selectVersion++; state.current = null; state.error = ""; state.refused = []; addingTo = null; render(); document.querySelector('input[name="place"]:checked')?.focus(); });
let addingTo = null;
on($("add-images"), "click", () => { addingTo = state.current?.id || null; $("file").click(); });
on($("file"), "change", () => { const files = [...$("file").files]; $("file").value = ""; const target = addingTo; addingTo = null; if (files.length) void uploadFiles(files, target); });
for (const event of ["dragenter", "dragover"]) on($("dropzone"), event, e => { e.preventDefault(); if (!$("choose").disabled) $("dropzone").classList.add("dragging"); });
on($("dropzone"), "dragleave", () => $("dropzone").classList.remove("dragging"));
on($("dropzone"), "drop", e => { e.preventDefault(); $("dropzone").classList.remove("dragging"); const files = [...e.dataTransfer.files]; if (files.length) void uploadFiles(files); });
// Prevent the browser navigating to files dropped outside the upload area.
on(window, "dragover", e => e.preventDefault()); on(window, "drop", e => e.preventDefault());
on($("boot-retry"), "click", () => void boot());
on($("refresh"), "click", async () => { await refreshList(); render(); schedulePoll(); });
on($("history-search"), "input", renderList);
on($("history"), "click", async event => {
  const button = event.target.closest("[data-action]"); if (!button) return;
  const record = state.documents.find(item => item.id === button.dataset.id); if (!record) return;
  if (button.dataset.action === "open") await select(record.id);
  else if (button.dataset.action === "rename") {
    const title = await ask("Naam wijzigen", "Deze naam staat in je lijst en in de naam van de bestanden die je downloadt.", "Naam opslaan", record.title);
    if (title === false) return;
    try { await api.update(record.id, { title }, events.signal); if (state.current?.id === record.id) state.current.title = title; await refreshList(); render(); } catch (error) { fail(error); }
  } else if (button.dataset.action === "delete") {
    if (!await ask("Definitief verwijderen?", "De afbeeldingen, het document en de teksten worden van de server verwijderd. Dit kun je niet ongedaan maken. Wat je al hebt gedownload of gekopieerd, blijft bij jou.", "Verwijderen")) return;
    try { await api.remove(record.id, events.signal); if (state.current?.id === record.id) { selectVersion++; state.current = null; } await refreshList(); render(); announce("Upload verwijderd."); } catch (error) { fail(error); }
  }
});
on($("retry"), "click", async () => {
  const record = state.current; if (!record) return;
  try { await api.retry(record.id, events.signal); await select(record.id); } catch (error) { fail(error); }
});

// Decisions are saved right away; the server's answer is the truth.
let saving = Promise.resolve();
function save(image, fields, message) {
  const record = state.current; if (!record) return saving;
  saving = saving.then(async () => {
    try {
      const { document: fresh } = await api.decide(record.id, [{ id: image, ...fields }], events.signal);
      if (state.current?.id === record.id) { state.current = fresh; state.error = ""; }
      if (message) announce(message);
      void refreshList().then(renderList);
    } catch (error) { state.error = errorMessage(error); }
    render();
  });
  return saving;
}
const cardOf = id => $(`image-${id}`);
const fieldValues = id => {
  const card = cardOf(id);
  return { decorative: card.querySelector('[data-field="decorative"]').checked, alt: card.querySelector('[data-field="alt"]')?.value ?? "", long: card.querySelector('[data-field="long"]')?.value ?? "" };
};
on($("images"), "input", event => {
  const field = event.target.dataset.field; if (!field) return;
  if (event.target.tagName === "TEXTAREA") event.target.dataset.dirty = "1";
  if (field !== "alt") return;
  const id = event.target.closest(".image-card").dataset.image;
  const length = event.target.value.length, max = state.config.maxAltChars, counter = $(`count-${id}`);
  text(`count-${id}`, `${number(length)}/${number(max)}`);
  counter.classList.toggle("over", length > max); counter.setAttribute("aria-label", `${number(length)} van maximaal ${number(max)} tekens`);
});
on($("images"), "change", event => {
  const field = event.target.dataset.field; if (!field) return;
  const id = event.target.closest(".image-card").dataset.image;
  state.currentImage = id;
  const values = fieldValues(id);
  // A text that changes after approval is a proposal again, until it is approved anew.
  void save(id, { ...values, status: "voorstel" }, field === "decorative" ? (values.decorative ? "Gemarkeerd als decoratief." : "Niet meer decoratief.") : "");
});
on($("images"), "click", async event => {
  const approve = event.target.closest("[data-approve]"), copy = event.target.closest("[data-copy]"), again = event.target.closest("[data-again]");
  if (approve) {
    const id = approve.dataset.approve; state.currentImage = id;
    const image = state.current.images.find(item => item.id === id);
    if (image.status === "goedgekeurd") { await save(id, { status: "voorstel" }, "Weer opengezet."); return; }
    const values = fieldValues(id);
    if (!values.decorative && !values.alt.trim()) { state.error = errorMessage({ code: "EMPTY_ALT" }); render(); cardOf(id)?.querySelector('[data-field="alt"]')?.focus(); return; }
    await save(id, { ...values, status: "goedgekeurd" }, `${image.label} goedgekeurd.`);
    const next = nextOpen(state.current.images, id);
    if (next && state.filter !== "goedgekeurd") {
      state.currentImage = next.id; render();
      const card = cardOf(next.id); card?.scrollIntoView({ block: "center", behavior: "smooth" });
      card?.querySelector('[data-field="alt"]:not(:disabled), [data-approve]')?.focus({ preventScroll: true });
    }
  } else if (copy) {
    const values = fieldValues(copy.dataset.copy);
    try { await navigator.clipboard.writeText(values.alt); announce("Alt-tekst gekopieerd."); const label = copy.querySelector("span"); label.textContent = "Gekopieerd"; setTimeout(() => { label.textContent = "Kopiëren"; }, 1500); }
    catch { state.error = "Kopiëren lukt niet in deze browser. Selecteer de tekst en kopieer hem zelf."; render(); }
  } else if (again) {
    const id = again.dataset.again; state.currentImage = id;
    await saving;
    try { const { document: fresh } = await api.propose(state.current.id, id, events.signal); state.current = fresh; announce("Er wordt een nieuw voorstel gemaakt."); await refreshList(); } catch (error) { state.error = errorMessage(error); }
    render(); schedulePoll();
  }
});
on($("images"), "keydown", event => {
  if (event.key !== "Enter" || !(event.ctrlKey || event.metaKey) || !event.target.dataset.field) return;
  event.preventDefault();
  const card = event.target.closest(".image-card");
  // Save what was typed first; the change event does not fire before a shortcut.
  event.target.blur();
  card?.querySelector("[data-approve]")?.click();
});
on(document.querySelector(".filter"), "click", event => {
  const button = event.target.closest("[data-filter]"); if (!button) return;
  state.filter = button.dataset.filter; render();
});
on($("next-open"), "click", () => {
  const next = nextOpen(state.current.images, state.currentImage); if (!next) return;
  if (state.filter === "goedgekeurd") state.filter = "alle";
  state.currentImage = next.id; render();
  const card = cardOf(next.id); card?.scrollIntoView({ block: "start", behavior: "smooth" });
  card?.querySelector('[data-field="alt"], [data-approve]')?.focus({ preventScroll: true });
});
async function updateContext(body) {
  const record = state.current; if (!record) return;
  try { await api.update(record.id, body, events.signal); Object.assign(record, body); render(); announce("Opgeslagen. Vraag een nieuw voorstel om het te gebruiken."); } catch (error) { fail(error); }
}
on($("review-context"), "change", () => void updateContext({ context: $("review-context").value }));
on($("review-note"), "change", () => void updateContext({ note: $("review-note").value.trim() }));

function download(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const fileName = value => value.replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "document";
on($("download-texts"), "click", async () => {
  const record = state.current; if (!record) return;
  await saving;
  try { download(await api.texts(record.id, events.signal), `${fileName(record.title)} (alt-teksten).txt`); announce("De teksten zijn gedownload."); } catch (error) { fail(error); }
});
on($("download"), "click", async () => {
  const record = state.current; if (!record || state.busy) return;
  await saving;
  const open = state.current.images.filter(image => image.status !== "goedgekeurd").length;
  if (open) {
    state.filter = "open"; state.error = `Er ${open === 1 ? "staat nog 1 afbeelding" : `staan nog ${number(open)} afbeeldingen`} open. Keur ${open === 1 ? "die" : "ze"} eerst goed: er komt geen ongecontroleerde tekst in het document.`;
    render(); $("error").scrollIntoView({ block: "nearest" }); return;
  }
  state.busy = "export"; state.error = ""; render();
  try {
    download(await api.exportDocument(record.id, events.signal), `${fileName(record.title)} (met alt-teksten).${record.format}`);
    announce(record.format === "docx" ? "Het Word-document met de alt-teksten is gedownload." : "De PDF met de alt-teksten is gedownload.");
  } catch (error) { state.error = errorMessage(error); }
  state.busy = ""; render();
});
// ---- Sidebar behaviour on small screens -----------------------------------------
const narrow = window.matchMedia("(max-width: 900px)");
function menuState() {
  const open = narrow.matches ? document.body.classList.contains("sidebar-open") : !document.body.classList.contains("sidebar-collapsed");
  $("menu").setAttribute("aria-expanded", String(open));
  $("menu").setAttribute("aria-label", open ? "Mijn uploads verbergen" : "Mijn uploads tonen");
  $("menu").title = open ? "Zijbalk inklappen" : "Zijbalk uitklappen";
}
function setMenu(open) {
  document.body.classList.toggle("sidebar-open", open); show("scrim", open); menuState();
  if (open) $("history-search").focus();
}
function setCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  try { collapsed ? localStorage.setItem("alt-teksten-sidebar", "collapsed") : localStorage.removeItem("alt-teksten-sidebar"); } catch { /* optional preference */ }
  menuState();
}
try { document.body.classList.toggle("sidebar-collapsed", localStorage.getItem("alt-teksten-sidebar") === "collapsed"); } catch { /* optional preference */ }
menuState();
on(narrow, "change", () => { setMenu(false); });
on($("menu"), "click", () => narrow.matches ? setMenu(!document.body.classList.contains("sidebar-open")) : setCollapsed(!document.body.classList.contains("sidebar-collapsed")));
on($("scrim"), "click", () => setMenu(false));
on(document, "keydown", event => { if (event.key === "Escape" && document.body.classList.contains("sidebar-open")) { setMenu(false); $("menu").focus(); } });
on($("sidebar"), "click", event => { if (narrow.matches && event.target.closest('[data-action="open"], #new')) setMenu(false); });

// Abort on navigation, including bfcache. Returning creates fresh state rather
// than reviving a page with stale private document content.
on(window, "pagehide", () => { disposed = true; clearTimeout(pollTimer); releasePreviews(); events.abort(); resolveDialog?.(false); });
window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
void boot();
// The short tour of this app, the first time someone opens it (see shared/tour.js).
startAppTour("alt-teksten");
