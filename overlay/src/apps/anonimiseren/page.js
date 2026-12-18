import { applyLibreChatTheme } from "../../shared/theme.js";
import { librechatFetch } from "../../shared/librechat-api.js";
import { createApi, errorMessage, extensions, validateFile } from "./api.js";
import { SOURCE_LABEL, counts, dragRect, filterFindings, groupByPage, megabytes, nextOpen, sameTextFindings, statusChip } from "./review.js";
import { startAppTour } from "../../shared/tour.js?v=20261218-1";

// Anonimiseren follows the other GovChat apps: a sidebar with your own
// documents and one workspace. The document, its text and your decisions
// live on the server; nothing of it is kept in browser storage.
const $ = id => document.getElementById(id);
const events = new AbortController();
const on = (element, event, fn, options = {}) => element.addEventListener(event, fn, { signal: events.signal, ...options });
const text = (id, value) => { if ($(id).textContent !== String(value)) $(id).textContent = value; };
const show = (id, value) => { $(id).hidden = !value; };
const number = value => Number(value || 0).toLocaleString("nl-NL");
const el = (tag, className, content) => { const node = document.createElement(tag); if (className) node.className = className; if (content !== undefined) node.textContent = content; return node; };
const api = createApi();
const state = { config: null, documents: [], listsLoaded: false, listError: "", current: null, error: "", filter: "alle", currentFinding: "", busy: "", uploading: "" };
let pollTimer = 0, disposed = false, selectVersion = 0;
const isActive = record => ["queued", "running"].includes(record?.status);
const groundByCode = code => state.config?.grounds.find(ground => ground.code === code);
const kindLabel = id => state.config?.kinds.find(kind => kind.id === id)?.label || id;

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
let listSignature = "";
function renderList() {
  const query = $("history-search").value.trim().toLowerCase();
  const records = state.documents.filter(record => !query || record.title.toLowerCase().includes(query));
  const signature = JSON.stringify([query, state.listsLoaded, state.listError, state.current?.id, records.map(r => [r.id, r.title, r.status, r.counts, r.pageCount])]);
  text("history-count", state.documents.length);
  show("inventory", state.documents.some(record => record.status === "ready"));
  text("list-error", state.listError); show("list-error", Boolean(state.listError));
  if (signature === listSignature) return;
  listSignature = signature;
  const fragment = document.createDocumentFragment();
  if (!records.length) fragment.append(el("li", "list-empty", !state.listsLoaded ? "Laden…" : query ? "Geen documenten gevonden." : "Nog geen documenten. Je documenten verschijnen hier."));
  let lastDay = "";
  for (const record of records) {
    const day = new Date(record.createdAt).toDateString();
    if (day !== lastDay) { lastDay = day; const label = el("li", "group-label", dayLabel(record.createdAt)); fragment.append(label); }
    const item = el("li", "text-item");
    if (state.current?.id === record.id) { item.classList.add("selected"); item.setAttribute("aria-current", "true"); }
    const open = action(record.title, "open", record); open.className = "record-open";
    open.setAttribute("aria-label", `Openen: ${record.title}`);
    open.replaceChildren(el("span", "record-name", record.title));
    open.append(el("span", "record-meta", [time(record.createdAt), record.pageCount ? `${number(record.pageCount)} ${record.pageCount === 1 ? "pagina" : "pagina's"}` : megabytes(record.bytes)].join(" · ")));
    const [label, tone] = statusChip(record);
    open.append(el("span", `chip ${tone}`, label));
    const buttons = el("div", "record-buttons");
    buttons.append(action("Naam wijzigen", "rename", record), action("Verwijderen", "delete", record));
    item.append(open, buttons); fragment.append(item);
  }
  $("history").replaceChildren(fragment);
}

// ---- Pages -------------------------------------------------------------------
// Page images are fetched with the same authentication as the API and shown
// from memory; they are released when another document is opened.
let pageUrls = new Map(), pageObserver = null, renderedDocument = "";
function releasePages() {
  for (const url of pageUrls.values()) URL.revokeObjectURL(url);
  pageUrls = new Map(); pageObserver?.disconnect(); pageObserver = null; renderedDocument = "";
}
async function loadPage(sheet) {
  const record = state.current, index = Number(sheet.dataset.page);
  if (!record || sheet.dataset.loaded) return;
  sheet.dataset.loaded = "busy";
  try {
    const blob = await api.page(record.id, index, events.signal);
    if (state.current?.id !== record.id) return;
    const url = URL.createObjectURL(blob); pageUrls.set(index, url);
    const image = document.createElement("img"); image.alt = `Pagina ${index + 1}`; image.draggable = false; image.src = url;
    sheet.querySelector(".loading")?.remove(); sheet.prepend(image); sheet.dataset.loaded = "yes";
  } catch (error) {
    delete sheet.dataset.loaded;
    const note = sheet.querySelector(".loading"); if (note) note.textContent = "Deze pagina kon niet worden geladen. Scroll weg en terug om het opnieuw te proberen.";
  }
}
function buildPages(record) {
  releasePages(); renderedDocument = record.id;
  pageObserver = new IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) void loadPage(entry.target); }, { rootMargin: "600px 0px" });
  const fragment = document.createDocumentFragment();
  record.pages.forEach((page, index) => {
    const wrapper = el("section", "page"); wrapper.id = `page-${index}`; wrapper.setAttribute("aria-label", `Pagina ${index + 1}`);
    const head = el("div", "page-head"); head.append(el("span", "", `Pagina ${index + 1} van ${record.pages.length}`));
    const whole = el("button", "link page-all", "Hele pagina lakken"); whole.type = "button"; whole.dataset.wholePage = index;
    whole.setAttribute("aria-label", `Hele pagina ${index + 1} lakken`);
    if (page.ocr === "pagina") head.append(el("span", "scan", "Scan, gelezen met tekstherkenning: controleer extra"));
    else if (page.ocr === "afbeeldingen") head.append(el("span", "scan", "Tekst in afbeeldingen is meegelezen: controleer extra"));
    else if (!page.hasText) head.append(el("span", "scan", "Scan zonder tekst: geen voorstellen, lak met de hand"));
    else if (page.hiddenWords) head.append(el("span", "scan", "Verborgen tekst: komt niet in de gelakte PDF"));
    const sheet = el("div", "sheet"); sheet.dataset.page = index; sheet.style.aspectRatio = `${page.width} / ${page.height}`;
    sheet.append(el("div", "loading", "Pagina laden…"));
    head.append(whole);
    wrapper.append(head, sheet); fragment.append(wrapper); pageObserver.observe(sheet);
  });
  $("pages").replaceChildren(fragment);
}
function renderBoxes(record) {
  const byPage = new Map(groupByPage(record.findings));
  for (const sheet of $("pages").querySelectorAll(".sheet")) {
    for (const old of sheet.querySelectorAll(".box")) old.remove();
    for (const finding of byPage.get(Number(sheet.dataset.page)) || []) {
      finding.rects.forEach((rect, part) => {
        const box = el("button", "box", finding.status === "lakken" && state.config.showGround ? finding.ground : ""); box.type = "button";
        box.dataset.finding = finding.id; box.dataset.status = finding.status;
        if (state.config.barStyle === "wit") box.classList.add("white");
        if (finding.id === state.currentFinding) box.classList.add("current");
        Object.assign(box.style, { left: `${rect[0] * 100}%`, top: `${rect[1] * 100}%`, width: `${rect[2] * 100}%`, height: `${rect[3] * 100}%` });
        if (part) { box.tabIndex = -1; box.setAttribute("aria-hidden", "true"); }
        else box.setAttribute("aria-label", `${ownLabel(finding)}: ${finding.status === "lakken" ? "wordt gelakt" : finding.status === "niet" ? "wordt niet gelakt" : "open voorstel"}. Klik om te wisselen.`);
        box.title = finding.text ? `${finding.text} · ${kindLabel(finding.kind)}` : ownLabel(finding);
        sheet.append(box);
      });
    }
  }
}

// ---- Findings list -----------------------------------------------------------
function groundSelect(value, label) {
  const select = el("select", "ground-select"); select.setAttribute("aria-label", label);
  for (const ground of state.config.grounds) { const option = el("option", "", `${ground.code} · ${ground.label}`); option.value = ground.code; option.selected = ground.code === value; select.append(option); }
  return select;
}
function renderFindings(record) {
  const visible = filterFindings(record.findings, state.filter);
  const fragment = document.createDocumentFragment();
  if (!visible.length) fragment.append(el("p", "list-empty", record.findings.length ? "Geen passages in deze weergave." : "Er zijn geen voorstellen voor dit document. Lees het document na en lak zelf wat niet openbaar kan worden."));
  for (const [page, findings] of groupByPage(visible)) {
    fragment.append(el("h3", "", `Pagina ${page + 1}`));
    const list = el("ul");
    for (const finding of findings) {
      const item = el("li", "finding"); item.dataset.finding = finding.id; item.dataset.status = finding.status;
      if (finding.id === state.currentFinding) item.classList.add("current");
      const title = el("button", "finding-text", ownLabel(finding)); title.type = "button"; title.dataset.goto = finding.id;
      title.setAttribute("aria-label", `Toon op de pagina: ${ownLabel(finding).toLowerCase()}`);
      item.append(title, el("p", "finding-meta", [kindLabel(finding.kind), SOURCE_LABEL[finding.source]].join(" · ")));
      if (finding.note) item.append(el("p", "finding-note", finding.note));
      const controls = el("div", "finding-controls");
      const decision = el("div", "decision"); decision.setAttribute("role", "group"); decision.setAttribute("aria-label", "Beslissing");
      for (const [status, label] of [["lakken", "Lakken"], ["niet", "Niet lakken"]]) {
        const button = el("button", "", label); button.type = "button"; button.dataset.set = status; button.dataset.id = finding.id;
        button.setAttribute("aria-pressed", String(finding.status === status)); decision.append(button);
      }
      const select = groundSelect(finding.ground, `Weigergrond voor ${finding.text || "dit vlak"}`); select.dataset.id = finding.id;
      controls.append(decision, select);
      const others = sameTextFindings(record.findings, finding);
      if (others.some(other => other.status !== finding.status) && finding.status !== "voorstel") {
        const all = el("button", "link", `Ook de andere ${others.length} keer`); all.type = "button"; all.dataset.same = finding.id;
        all.setAttribute("aria-label", `Dezelfde beslissing voor de andere ${others.length} keer dat ${finding.text} voorkomt`); controls.append(all);
      }
      if (["handmatig", "zoekterm"].includes(finding.source)) { const remove = el("button", "link", "Verwijderen"); remove.type = "button"; remove.dataset.remove = finding.id; controls.append(remove); }
      item.append(controls); list.append(item);
    }
    fragment.append(list);
  }
  const scroll = $("findings").scrollTop;
  $("findings").replaceChildren(fragment); $("findings").scrollTop = scroll;
}
function renderReview(record) {
  if (renderedDocument !== record.id) buildPages(record);
  const total = record.findings.length, tally = counts(record.findings);
  text("doc-title", record.title);
  text("doc-meta", [`${number(record.pages.length)} ${record.pages.length === 1 ? "pagina" : "pagina's"}`, `vervalt ${date(record.expiresAt)}`, record.modelCheck === "gedaan" ? "taalmodel heeft meegelezen" : record.modelCheck === "deels mislukt" ? "taalmodel heeft deels meegelezen" : ""].filter(Boolean).join(" · "));
  text("progress-text", !total ? "Geen voorstellen." : tally.voorstel ? `${number(total - tally.voorstel)} van ${number(total)} beoordeeld, nog ${number(tally.voorstel)} open.` : `Alle ${number(total)} passages beoordeeld: ${number(tally.lakken)} lakken, ${number(tally.niet)} niet.`);
  $("meter-lakken").style.width = `${total ? tally.lakken / total * 100 : 0}%`; $("meter-niet").style.width = `${total ? tally.niet / total * 100 : 0}%`;
  text("count-alle", number(total)); for (const key of ["voorstel", "lakken", "niet"]) text(`count-${key}`, number(tally[key]));
  for (const button of document.querySelectorAll("[data-filter]")) button.setAttribute("aria-pressed", String(button.dataset.filter === state.filter));
  for (const id of ["next-open", "accept-all", "reject-all"]) $(id).disabled = !tally.voorstel || Boolean(state.busy);
  $("download").disabled = Boolean(state.busy); $("download-list").disabled = Boolean(state.busy); $("download-review").disabled = Boolean(state.busy);
  text("download-review", state.busy === "review" ? "Wordt gemaakt…" : "Controle-exemplaar");
  text("download", state.busy === "export" ? "PDF wordt gemaakt…" : "Download gelakte PDF");
  const scans = record.pages.filter(page => !page.hasText && !page.ocr).length;
  const recognised = record.pages.filter(page => page.ocr).length;
  const notices = [];
  if (recognised) notices.push([`${recognised === 1 ? "1 pagina is" : `${number(recognised)} pagina's zijn`} gelezen met tekstherkenning`, "Tekstherkenning op een scan of afbeelding mist of verhaspelt soms een woord, vooral bij handschrift, stempels en vage kopieën. Lees die pagina's zelf na en lak wat ontbreekt door een vlak te slepen."]);
  if (scans) notices.push([`${scans === record.pages.length ? "Dit document is een scan" : `${number(scans)} ${scans === 1 ? "pagina is" : "pagina's zijn"} een scan`} zonder tekst`, "Op een scan kan de app geen gegevens herkennen. Lees die pagina's zelf en lak met de hand door een vlak te slepen."]);
  if (record.mail) notices.push(["Dit document is gemaakt van een e-mail", "Je ziet de kopregels en de tekst van het bericht; de opmaak is niet overgenomen. Bijlagen die de app kan lezen staan erachter, elk na een eigen tussenblad. Bovenaan het bericht staat welke bijlagen ontbreken: die beoordeel en lak je apart."]);
  if (record.office) notices.push(["Dit document is omgezet uit Word", "De indeling kan iets afwijken van wat je in Word ziet, bijvoorbeeld bij een lettertype dat hier ontbreekt. Opmerkingen staan in de kantlijn en bijgehouden wijzigingen zijn zichtbaar: beoordeel die ook. Tekst die in Word als verborgen is opgemaakt, staat niet in deze PDF en komt dus ook niet in het gelakte document."]);
  if (record.formPages > 0) notices.push(["Dit document bevat ingevulde formuliervelden of aantekeningen", `Op ${record.formPages === 1 ? "1 pagina" : `${number(record.formPages)} pagina's`} stonden ingevulde velden, stempels of tekstvakken. Die zijn onderdeel van de pagina gemaakt, zodat je ze ziet en kunt lakken. De tekst van opmerkingen die pas verschijnt als je erop klikt, komt niet in het gelakte document.`]);
  const hiddenPages = record.pages.filter(page => page.hiddenWords > 0).length;
  if (hiddenPages) notices.push([`${hiddenPages === 1 ? "1 pagina bevat" : `${number(hiddenPages)} pagina's bevatten`} verborgen tekst`, "Dat is tekst die je niet ziet: wit op wit, onder een zwart vlak of buiten de pagina. De app neemt die tekst niet over in de gelakte PDF. Een voorstel op een lege plek hoort bij zulke tekst."]);
  if (record.modelCheck === "deels mislukt") notices.push(["Het taalmodel heeft niet alle pagina's kunnen lezen", "De voorstellen van de gewone herkenning zijn compleet. Let extra op bijzondere persoonsgegevens en persoonlijke beleidsopvattingen."]);
  show("doc-notice", notices.length > 0);
  // Each notice keeps its own heading, so that two of them do not read as one.
  $("doc-notice").replaceChildren(...notices.flatMap(([title, detail]) => [el("strong", "", title), el("p", "", detail)]));
  renderFinalCheck(record); renderLegend(record);
  $("undo").disabled = !canUndo() || Boolean(state.busy);
  renderBoxes(record); renderFindings(record);
}
// Which legal grounds are in use, with the number of passages: the same list closes the redacted PDF.
function renderLegend(record) {
  const counts = new Map();
  for (const finding of record.findings) if (finding.status === "lakken") counts.set(finding.ground, (counts.get(finding.ground) || 0) + 1);
  const rows = state.config.grounds.filter(ground => counts.has(ground.code)).sort((a, b) => counts.get(b.code) - counts.get(a.code));
  show("legend", rows.length > 0);
  $("legend-list").replaceChildren(...rows.map(ground => { const item = el("li"); item.append(el("span", "legend-code", ground.code), el("span", "legend-label", ground.label), el("span", "legend-count", `${number(counts.get(ground.code))}×`)); return item; }));
  text("legend-note", state.config.legendPage ? "Deze legenda komt als laatste pagina in de gelakte PDF." : "");
}
// What the final check after the last export found, check by check.
function renderFinalCheck(record) {
  const audit = record.audit;
  show("final-check", Boolean(audit));
  if (!audit) return;
  $("final-check").classList.toggle("failed", !audit.ok);
  text("final-check-title", audit.ok ? "Eindcontrole geslaagd" : "Eindcontrole niet geslaagd: er is geen bestand afgegeven");
  text("final-check-intro", audit.ok
    ? `Het gelakte bestand van ${date(audit.at)} is na het maken teruggelezen. Verander je daarna nog iets, dan vervalt deze uitslag en volgt bij de volgende download een nieuwe controle.`
    : audit.added ? `${audit.added === 1 ? "Er is 1 plek" : `Er zijn ${number(audit.added)} plekken`} gevonden waar tekst die je elders hebt gelakt nog leesbaar is. Ze staan als voorstel in de lijst. Beoordeel ze en download opnieuw.` : "Het bestand is tegengehouden. Hieronder staat welk onderdeel niet klopt.");
  $("final-check-list").replaceChildren(...audit.lines.map(line => {
    const item = el("li", line.ok ? "passed" : "failed");
    item.append(el("span", "final-check-mark", line.ok ? "Geslaagd" : "Niet geslaagd"), el("strong", "", line.title), el("p", "", line.detail));
    return item;
  }));
}
function render() {
  if (disposed) return;
  renderList();
  // Files that were refused stay listed until the next upload, also after a document opens.
  const errors = [...(state.refused || []), state.error].filter(Boolean).join("\n");
  text("error", errors); show("error", Boolean(errors));
  const record = state.current, ready = Boolean(state.config);
  $("choose").disabled = !ready || Boolean(state.uploading); $("new").disabled = !ready;
  text("upload-status", state.uploading); show("upload-status", Boolean(state.uploading));
  show("start", !record); show("busy", isActive(record)); show("failed", record?.status === "failed"); show("review", record?.status === "ready");
  if (!record || record.status !== "ready") releasePages();
  if (isActive(record)) {
    const progress = record.progress;
    text("busy-title", `${record.title} wordt doorzocht`);
    const page = progress ? `pagina ${number(Math.min(progress.totalPages, progress.donePages + 1))} van ${number(progress.totalPages)}` : "";
    text("busy-detail", progress?.step === "taalmodel" ? `Het taalmodel leest mee: ${page}.` : progress?.step === "tekstherkenning" ? `Scans en afbeeldingen worden gelezen: ${page}. Dit kan enkele minuten duren; je mag de pagina sluiten.` : progress?.step === "omzetten" ? "Het bestand wordt een PDF." : "Namen, adressen en nummers worden opgezocht.");
    const share = progress?.totalPages ? progress.donePages / progress.totalPages : 0;
    $("busy-bar").value = progress?.step === "taalmodel" ? 60 + 40 * share : progress?.step === "tekstherkenning" ? 10 + 50 * share : record.status === "running" ? 10 : 0;
  }
  if (record?.status === "failed") text("failed-detail", errorMessage({ code: record.error?.code, reference: record.error?.reference }));
  if (record?.status === "ready") renderReview(record);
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
  if (disposed || !state.documents.some(isActive) && !isActive(state.current)) return;
  pollTimer = setTimeout(poll, 1500);
}
async function poll() {
  await refreshList();
  const current = state.current;
  if (current && isActive(current)) {
    const summary = state.documents.find(record => record.id === current.id);
    if (!summary) state.current = null;
    else if (!isActive(summary)) await select(current.id);
    else state.current = { ...current, ...summary };
  }
  render(); schedulePoll();
}
async function select(id) {
  const version = ++selectVersion;
  state.error = ""; state.currentFinding = ""; state.filter = "alle";
  try {
    const { document: record } = await api.document(id, events.signal);
    if (version !== selectVersion) return;
    state.current = record;
    if (record.status === "ready" && record.counts.voorstel) state.filter = "voorstel";
  } catch (error) { if (version === selectVersion) { state.current = null; fail(error); } }
  render(); schedulePoll();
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
  const word = config.formats.includes("docx");
  $("file").accept = extensions(config).map(extension => `.${extension}`).join(",");
  text("drop-title", word ? "Sleep PDF-bestanden, Word-documenten, e-mails of afbeeldingen hierheen" : "Sleep PDF-bestanden, e-mails of afbeeldingen hierheen");
  text("formats", `PDF, ${word ? "Word (docx, doc, odt, rtf), " : ""}e-mail (eml, msg) of afbeelding (PNG, JPG, TIFF, BMP, WebP), maximaal ${megabytes(config.maxUploadBytes)} en ${number(config.maxPages)} pagina's per bestand.`);
  text("steps-model", config.modelCheck ? "Het taalmodel leest mee en wijst ook op bijzondere persoonsgegevens, bedrijfsgegevens en persoonlijke beleidsopvattingen." : "De herkenning draait in de eigen omgeving; er gaat geen tekst naar een taalmodel.");
  text("retention", `Documenten worden ${number(config.retentionDays)} dagen bewaard en daarna verwijderd. Je kunt ze ook zelf verwijderen.`);
  text("help-privacy", `Het ongelakte document en je beslissingen worden voor je account op de server bewaard en na ${number(config.retentionDays)} dagen verwijderd. ${config.modelCheck ? "De tekst van het document gaat per pagina naar het taalmodel dat je organisatie heeft ingesteld." : "De herkenning draait in de eigen omgeving van je organisatie; de tekst gaat niet naar een taalmodel."}`);
  $("draw-ground").replaceChildren(...groundSelect("5.1.2.e", "").children); $("draw-ground").value = "5.1.2.e";
  $("search-kind").replaceChildren(...[["tekst", "Naam of woord"], ["patroon", "Eigen patroon"], ...(config.presets || []).map(preset => [preset.id, preset.label])].map(([value, label]) => { const option = el("option", "", label); option.value = value; return option; }));
  renderSearchKind();
  await refreshList(); render(); schedulePoll();
}

// ---- Actions -------------------------------------------------------------------
const QUEUE_WAIT = 2500, QUEUE_PATIENCE = 15 * 60 * 1000;
async function uploadFiles(files) {
  if (!state.config || state.uploading) return;
  state.error = ""; state.refused = [];
  const problems = [];
  let last = null, done = 0;
  const all = [...files];
  for (const [index, file] of all.entries()) {
    const problem = validateFile(file, state.config);
    if (problem) { problems.push(`${file.name}: ${problem}`); continue; }
    state.uploading = `${file.name} wordt geüpload (${done + 1} van ${all.length})…`; render();
    // A package of many documents: when the queue is full the page waits for its turn instead of giving up.
    let error = null;
    for (let waited = 0; ; waited += QUEUE_WAIT) {
      try { last = (await api.upload(file, events.signal)).document; done++; error = null; break; }
      catch (failure) {
        error = failure;
        if (failure.code !== "QUEUE_FULL" || waited >= QUEUE_PATIENCE || events.signal.aborted) break;
        state.uploading = `${done} van ${all.length} geüpload. De volgende wacht tot er een document klaar is…`; render();
        await new Promise(resolve => setTimeout(resolve, QUEUE_WAIT));
        void refreshList().then(render).catch(() => {});
      }
    }
    if (error) { problems.push(`${file.name}: ${errorMessage(error)}`); if ([401, 429].includes(error.status)) { problems.push(...all.slice(index + 1).map(rest => `${rest.name}: niet geüpload, probeer het daarna opnieuw.`)); break; } }
  }
  state.uploading = ""; state.refused = problems.length ? [`${problems.length === 1 ? "1 bestand is" : `${problems.length} bestanden zijn`} niet toegevoegd:`, ...problems] : [];
  await refreshList();
  if (last) { announce(done === 1 ? "Document geüpload. Het wordt nu doorzocht." : `${done} documenten geüpload.`); await select(last.id); }
  else render();
}
on($("choose"), "click", () => $("file").click());
on($("new"), "click", () => { selectVersion++; state.current = null; state.error = ""; state.refused = []; render(); if (!$("choose").disabled) $("file").click(); });
on($("file"), "change", () => { const files = [...$("file").files]; $("file").value = ""; if (files.length) void uploadFiles(files); });
for (const event of ["dragenter", "dragover"]) on($("dropzone"), event, e => { e.preventDefault(); if (!$("choose").disabled) $("dropzone").classList.add("dragging"); });
on($("dropzone"), "dragleave", () => $("dropzone").classList.remove("dragging"));
on($("dropzone"), "drop", e => { e.preventDefault(); $("dropzone").classList.remove("dragging"); const files = [...e.dataTransfer.files]; if (files.length) void uploadFiles(files); });
// Prevent the browser navigating to documents dropped outside the upload area.
on(window, "dragover", e => e.preventDefault()); on(window, "drop", e => e.preventDefault());
on($("boot-retry"), "click", () => void boot());
on($("refresh"), "click", async () => { await refreshList(); render(); schedulePoll(); });
on($("history-search"), "input", renderList);
on($("history"), "click", async event => {
  const button = event.target.closest("[data-action]"); if (!button) return;
  const record = state.documents.find(item => item.id === button.dataset.id); if (!record) return;
  if (button.dataset.action === "open") await select(record.id);
  else if (button.dataset.action === "rename") {
    const title = await ask("Naam wijzigen", "Deze naam komt in de inventarislijst en in de naam van het gelakte bestand.", "Naam opslaan", record.title);
    if (title === false) return;
    try { await api.rename(record.id, title, events.signal); if (state.current?.id === record.id) state.current.title = title; await refreshList(); render(); } catch (error) { fail(error); }
  } else if (button.dataset.action === "delete") {
    if (!await ask("Definitief verwijderen?", "Het ongelakte document, de voorstellen en je beslissingen worden van de server verwijderd. Dit kun je niet ongedaan maken; back-ups kunnen langer blijven bestaan. Een gelakte PDF die je al hebt gedownload, blijft op je eigen computer staan.", "Verwijderen")) return;
    try { await api.remove(record.id, events.signal); if (state.current?.id === record.id) { selectVersion++; state.current = null; } await refreshList(); render(); announce("Document verwijderd."); } catch (error) { fail(error); }
  }
});
on($("retry"), "click", async () => {
  const record = state.current; if (!record) return;
  try { await api.retry(record.id, events.signal); await select(record.id); } catch (error) { fail(error); }
});

// Decisions are saved immediately. The page shows the new state at once and
// takes the server's answer as the truth; a failed save is rolled back.
let saving = Promise.resolve();
// One decision for every open proposal with the same text, so that a name is treated the same on every page.
const SAME_TEXT_KEY = "govchat-anonimiseren-zelfde-tekst";
function sameTextOn() { try { return localStorage.getItem(SAME_TEXT_KEY) !== "uit"; } catch { return true; } }
const plain = value => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
function sameText(record, finding) {
  if (!sameTextOn() || !plain(finding.text)) return [];
  return record.findings.filter(other => other.id !== finding.id && other.status === "voorstel" && other.kind === finding.kind && plain(other.text) === plain(finding.text));
}
const twinNote = twins => twins.length ? ` Ook toegepast op ${twins.length === 1 ? "1 andere open plek" : `${number(twins.length)} andere open plekken`} met dezelfde tekst.` : "";
// The page as large as the reader needs it for small print or a precise box.
const ZOOM_STEPS = [75, 100, 125, 150, 200];
let zoom = 100;
function setZoom(value) {
  zoom = value; $("pages").style.width = `${zoom}%`;
  text("zoom-value", `${zoom}%`); $("zoom-out").disabled = zoom === ZOOM_STEPS[0]; $("zoom-in").disabled = zoom === ZOOM_STEPS.at(-1);
}
const ownLabel = finding => finding.text || (finding.rects.length === 1 && finding.rects[0][2] >= 0.98 && finding.rects[0][3] >= 0.98 ? "Hele pagina" : "Zelf gelakt vlak");
// What the reviewer did last, newest at the end; each entry knows how to take itself back.
const UNDO_LIMIT = 50;
let undoStack = [], undoFor = "";
function remember(record, label, back) {
  if (undoFor !== record.id) { undoStack = []; undoFor = record.id; }
  undoStack.push({ label, back }); if (undoStack.length > UNDO_LIMIT) undoStack.shift();
}
const canUndo = () => Boolean(state.current) && undoFor === state.current.id && undoStack.length > 0;
async function undo() {
  const record = state.current; if (!record || !canUndo() || state.busy) return;
  const step = undoStack.pop();
  await saving;
  try { await step.back(record); if (state.current?.id === record.id) { render(); announce(`Ongedaan gemaakt: ${step.label}.`); } } catch (error) { fail(error); }
}
// Take back what a search or a drawn box added: remove the new passages, reopen the changed ones.
const takeBack = (added, reopened) => async record => {
  let latest;
  if (reopened.length) latest = (await api.decide(record.id, reopened, events.signal)).document;
  if (added.length) latest = (await api.removeFindings(record.id, added, events.signal)).document;
  if (latest && state.current?.id === record.id) { state.current = latest; void refreshList().then(renderList); }
};
function decide(updates, message, { undoable = true } = {}) {
  const record = state.current; if (!record || !updates.length) return;
  const before = structuredClone(record.findings);
  const byId = new Map(record.findings.map(finding => [finding.id, finding]));
  if (undoable) {
    const previous = updates.map(update => { const finding = byId.get(update.id); return { id: update.id, ...(update.status ? { status: finding.status } : {}), ...(update.ground ? { ground: finding.ground } : {}) }; });
    remember(record, updates.length === 1 ? "je laatste beslissing" : `je beslissing over ${number(updates.length)} passages`, async () => { decide(previous, "", { undoable: false }); await saving; });
  }
  for (const update of updates) Object.assign(byId.get(update.id), update);
  state.error = ""; render(); if (message) announce(message);
  saving = saving.then(async () => {
    try {
      const { document: saved } = await api.decide(record.id, updates, events.signal);
      if (state.current?.id === record.id) { state.current = saved; void refreshList().then(renderList); render(); }
    } catch (error) {
      if (state.current?.id === record.id) { state.current.findings = before; fail(error); }
    }
  });
}
function focusFinding(id, { scrollList = true } = {}) {
  const record = state.current, finding = record?.findings.find(item => item.id === id); if (!finding) return;
  state.currentFinding = id;
  if (state.filter !== "alle" && finding.status !== state.filter) state.filter = "alle";
  render();
  $("pages").querySelector(`.box[data-finding="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  if (scrollList) $("findings").querySelector(`.finding[data-finding="${CSS.escape(id)}"]`)?.scrollIntoView({ block: "nearest" });
}
on($("findings"), "click", async event => {
  const record = state.current; if (!record) return;
  const target = event.target.closest("button"); if (!target) return;
  if (target.dataset.goto) return focusFinding(target.dataset.goto, { scrollList: false });
  if (target.dataset.set) {
    const finding = record.findings.find(item => item.id === target.dataset.id); if (!finding) return;
    // Pressing the active choice again reopens the proposal.
    const status = finding.status === target.dataset.set ? "voorstel" : target.dataset.set;
    state.currentFinding = finding.id;
    const twins = status === "voorstel" ? [] : sameText(record, finding);
    return decide([{ id: finding.id, status }, ...twins.map(twin => ({ id: twin.id, status }))], `${finding.text || "Vlak"}: ${status === "lakken" ? "wordt gelakt" : status === "niet" ? "wordt niet gelakt" : "staat weer open"}.${twinNote(twins)}`);
  }
  if (target.dataset.same) {
    const finding = record.findings.find(item => item.id === target.dataset.same); if (!finding) return;
    const others = sameTextFindings(record.findings, finding);
    return decide(others.map(other => ({ id: other.id, status: finding.status, ground: finding.ground })), `Dezelfde beslissing toegepast op ${others.length} andere plaatsen.`);
  }
  if (target.dataset.remove) {
    try { state.current = (await api.removeFinding(record.id, target.dataset.remove, events.signal)).document; render(); announce("Passage verwijderd."); } catch (error) { fail(error); }
  }
});
on($("findings"), "change", event => {
  const select = event.target.closest("select[data-id]"); if (!select) return;
  decide([{ id: select.dataset.id, ground: select.value }], `Weigergrond ${select.value}.`);
});
on(document.querySelector(".filter"), "click", event => {
  const button = event.target.closest("[data-filter]"); if (!button) return;
  state.filter = button.dataset.filter; render();
});
on($("next-open"), "click", () => { const next = nextOpen(state.current.findings, state.currentFinding); if (next) focusFinding(next.id); });
async function decideAll(status) {
  const open = state.current.findings.filter(finding => finding.status === "voorstel");
  const sure = await ask(status === "lakken" ? `${number(open.length)} open voorstellen lakken?` : `${number(open.length)} open voorstellen niet lakken?`,
    status === "lakken" ? "Alle voorstellen die je nog niet hebt beoordeeld, worden gelakt. Controleer daarna of er niets is gelakt dat openbaar moet blijven, zoals namen van bestuurders." : "Alle voorstellen die je nog niet hebt beoordeeld, blijven leesbaar in het document. Doe dit alleen als je ze hebt bekeken.",
    status === "lakken" ? "Alles lakken" : "Niets hiervan lakken");
  if (sure) decide(open.map(finding => ({ id: finding.id, status })), `${open.length} voorstellen bijgewerkt.`);
}
on($("accept-all"), "click", () => void decideAll("lakken"));
on($("reject-all"), "click", () => void decideAll("niet"));
on($("search-form"), "submit", async event => {
  event.preventDefault();
  const record = state.current, value = $("search-text").value.trim(), kind = $("search-kind").value;
  if (!record || state.busy) return;
  const preset = state.config.presets?.find(item => item.id === kind);
  if (!preset && value.length < 2) { text("search-result", "Typ minstens twee tekens."); return; }
  state.busy = "search"; text("search-result", "Zoeken…"); render();
  try {
    const before = new Map(record.findings.map(finding => [finding.id, finding.status]));
    const result = await api.search(record.id, { ...(preset ? { preset: preset.id } : kind === "patroon" ? { pattern: value } : { text: value }), ground: $("draw-ground").value }, events.signal);
    if (state.current?.id === record.id) state.current = result.document;
    const changed = result.added.length + result.changed.length, what = preset ? preset.label : `“${value}”`;
    if (kind === "tekst") text("search-result", !result.matches ? `${what} komt niet voor in de tekst van dit document. Staat het in een scan of afbeelding, lak het dan met de hand.` : changed ? `${number(changed)} keer gelakt.` : `Alle ${number(result.matches)} plaatsen waren al gelakt.`);
    else text("search-result", !result.matches ? `${what}: niets gevonden in de tekst van dit document.` : changed ? `${number(changed)} ${changed === 1 ? "plek staat" : "plekken staan"} als open voorstel in de lijst. Beoordeel ze: een patroon vindt soms meer dan je bedoelt.` : `Alle ${number(result.matches)} gevonden plekken stonden al in de lijst.`);
    if (changed) {
      $("search-text").value = ""; state.currentFinding = result.added[0] || result.changed[0];
      if (kind !== "tekst") state.filter = "voorstel";
      remember(record, `het zoeken op ${what}`, takeBack(result.added, result.changed.map(id => ({ id, status: before.get(id) }))));
    }
  } catch (error) { text("search-result", ""); fail(error); }
  state.busy = ""; render(); void refreshList().then(renderList);
  if (state.currentFinding) focusFinding(state.currentFinding);
});

// Keyboard review: decide the chosen passage and move on, without the mouse.
function step(direction) {
  const visible = filterFindings(state.current.findings, state.filter); if (!visible.length) return;
  const index = visible.findIndex(finding => finding.id === state.currentFinding);
  const next = visible[Math.min(visible.length - 1, Math.max(0, index < 0 ? 0 : index + direction))];
  focusFinding(next.id);
}
on(document, "keydown", event => {
  if ((event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "z" && state.current?.status === "ready" && !document.querySelector("dialog[open]") && !event.target.closest("input, select, textarea")) { event.preventDefault(); void undo(); }
});
on($("undo"), "click", () => void undo());
// The search field follows the kind of search: a word, a pattern of the reviewer or a ready-made one.
function renderSearchKind() {
  const kind = $("search-kind").value, ready = kind !== "tekst" && kind !== "patroon";
  $("search-text").hidden = ready; $("search-text").placeholder = kind === "patroon" ? "Bijvoorbeeld Z-####-######" : "Naam of woord";
  text("search-run", kind === "tekst" ? "Lak overal" : "Zoek overal");
  show("search-hint", kind !== "tekst");
  text("search-hint", kind === "patroon" ? "# is een cijfer, @ een letter en * een stuk van een woord. De rest typ je zoals het er staat. Wat gevonden wordt, komt als open voorstel in de lijst." : ready ? "Wat gevonden wordt, komt als open voorstel in de lijst, met de weigergrond die hieronder staat." : "");
}
let groundBeforePreset = null;
on($("search-kind"), "change", () => {
  // A ready-made search brings its usual legal ground; the reviewer can still choose another.
  const preset = state.config?.presets?.find(item => item.id === $("search-kind").value);
  if (preset) { groundBeforePreset ??= $("draw-ground").value; $("draw-ground").value = preset.ground; }
  else if (groundBeforePreset) { $("draw-ground").value = groundBeforePreset; groundBeforePreset = null; }
  text("search-result", ""); renderSearchKind();
});
on(document, "keydown", event => {
  const record = state.current;
  if (record?.status !== "ready" || event.ctrlKey || event.metaKey || event.altKey || document.querySelector("dialog[open]") || event.target.closest("input, select, textarea")) return;
  const key = event.key.toLowerCase();
  if (key === "arrowdown" || key === "arrowup") {
    if (event.target.closest("[role=menu]")) return;
    event.preventDefault(); return step(key === "arrowdown" ? 1 : -1);
  }
  if (key !== "l" && key !== "n") return;
  const finding = record.findings.find(item => item.id === state.currentFinding); if (!finding) return;
  event.preventDefault();
  const status = key === "l" ? "lakken" : "niet";
  // The next passage is chosen before the list changes under the filter.
  const visible = filterFindings(record.findings, state.filter), index = visible.findIndex(item => item.id === finding.id);
  const next = visible[index + 1] || visible[index - 1];
  const twins = sameText(record, finding);
  decide([{ id: finding.id, status }, ...twins.map(twin => ({ id: twin.id, status }))], `${finding.text || "Vlak"}: ${status === "lakken" ? "wordt gelakt" : "wordt niet gelakt"}.${twinNote(twins)}`);
  if (next) focusFinding(next.id);
});

// Boxes on the page: a click switches between redact and keep. Dragging on an
// empty part of the page draws a new redaction.
let drag = null;
on($("pages"), "click", event => {
  const box = event.target.closest(".box"); if (!box || !state.current) return;
  const finding = state.current.findings.find(item => item.id === box.dataset.finding); if (!finding) return;
  state.currentFinding = finding.id;
  decide([{ id: finding.id, status: finding.status === "lakken" ? "niet" : "lakken" }], `${finding.text || "Vlak"}: ${finding.status === "lakken" ? "wordt niet gelakt" : "wordt gelakt"}.`);
  $("findings").querySelector(`.finding[data-finding="${CSS.escape(finding.id)}"]`)?.scrollIntoView({ block: "nearest" });
});
on($("pages"), "pointerdown", event => {
  const sheet = event.target.closest(".sheet");
  if (!sheet || event.target.closest(".box") || event.button !== 0 || state.busy || event.pointerType === "touch") return;
  const marker = el("div", "drawing"); sheet.append(marker);
  drag = { sheet, marker, start: { x: event.clientX, y: event.clientY } };
  sheet.setPointerCapture(event.pointerId); event.preventDefault();
});
on($("pages"), "pointermove", event => {
  if (!drag) return;
  const box = drag.sheet.getBoundingClientRect(), rect = dragRect(drag.start, { x: event.clientX, y: event.clientY }, box);
  if (rect) Object.assign(drag.marker.style, { left: `${rect[0] * 100}%`, top: `${rect[1] * 100}%`, width: `${rect[2] * 100}%`, height: `${rect[3] * 100}%` });
});
async function endDrag(event, cancelled) {
  if (!drag) return;
  const { sheet, marker, start } = drag; drag = null; marker.remove();
  const record = state.current, rect = cancelled ? null : dragRect(start, { x: event.clientX, y: event.clientY }, sheet.getBoundingClientRect());
  if (!rect || !record) return;
  try {
    const result = await api.addManual(record.id, { page: Number(sheet.dataset.page), rect, ground: $("draw-ground").value }, events.signal);
    remember(record, "het getekende vlak", takeBack(result.added, []));
    if (state.current?.id === record.id) { state.current = result.document; state.currentFinding = result.added[0]; render(); announce("Vlak gelakt."); void refreshList().then(renderList); }
  } catch (error) { fail(error); }
}
on($("pages"), "pointerup", event => void endDrag(event, false));
on($("pages"), "pointercancel", event => void endDrag(event, true));

function save(blob, name) {
  const url = URL.createObjectURL(blob), link = document.createElement("a");
  link.href = url; link.download = name; document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const fileName = value => value.replace(/[\\/:*?"<>|\x00-\x1f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 100) || "document";
on($("download"), "click", async () => {
  const record = state.current; if (!record || state.busy) return;
  const open = counts(record.findings).voorstel;
  if (open) {
    state.filter = "voorstel"; state.error = `Er ${open === 1 ? "staat nog 1 voorstel" : `staan nog ${number(open)} voorstellen`} open. Beoordeel ${open === 1 ? "dat" : "die"} eerst: zonder jouw beslissing wordt er niets gelakt en niets vrijgegeven.`;
    render(); $("error").scrollIntoView({ block: "nearest" }); const next = nextOpen(record.findings, ""); if (next) focusFinding(next.id); return;
  }
  if (!counts(record.findings).lakken && !await ask("Niets gelakt", "Je hebt in dit document niets gelakt. Het bestand dat je downloadt bevat alle tekst; alleen de eigenschappen van het bestand, opmerkingen en bijlagen zijn verwijderd.", "Toch downloaden")) return;
  await saving;
  state.busy = "export"; state.error = ""; render();
  try {
    save(await api.exportPdf(record.id, events.signal), `${fileName(record.title)} (gelakt).pdf`);
    announce("De eindcontrole is geslaagd en de gelakte PDF is gedownload. Lees het bestand na voordat je het openbaar maakt.");
  } catch (error) {
    state.error = errorMessage(error);
    if (error?.code === "STILL_READABLE") state.filter = "voorstel";
  }
  // The outcome of the final check, and the proposals it may have added, come with the document.
  try { const fresh = await api.document(record.id, events.signal); if (state.current?.id === record.id) state.current = fresh.document; } catch { /* the message above already tells what happened */ }
  state.busy = ""; render();
  if (state.error) $("error").scrollIntoView({ block: "nearest" });
});
on($("pages"), "click", async event => {
  const button = event.target.closest("[data-whole-page]"), record = state.current; if (!button || !record) return;
  const page = Number(button.dataset.wholePage);
  if (!await ask(`Pagina ${page + 1} helemaal lakken?`, `De hele pagina wordt één gelakt vlak met de weigergrond die bij "Zelf lakken" is gekozen (${$("draw-ground").value}). Je kunt dit in de lijst weer verwijderen.`, "Hele pagina lakken")) return;
  try {
    const result = await api.addManual(record.id, { page, rect: [0, 0, 1, 1], ground: $("draw-ground").value }, events.signal);
    remember(record, `het lakken van pagina ${page + 1}`, takeBack(result.added, []));
    if (state.current?.id === record.id) { state.current = result.document; state.currentFinding = result.added[0]; render(); announce(`Pagina ${page + 1} wordt helemaal gelakt.`); void refreshList().then(renderList); }
  } catch (error) { fail(error); }
});
on($("zoom-in"), "click", () => setZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, ZOOM_STEPS.indexOf(zoom) + 1)]));
on($("zoom-out"), "click", () => setZoom(ZOOM_STEPS[Math.max(0, ZOOM_STEPS.indexOf(zoom) - 1)]));
on($("same-text"), "change", event => { try { localStorage.setItem(SAME_TEXT_KEY, event.target.checked ? "aan" : "uit"); } catch { /* optional preference */ } });
on($("download-review"), "click", async () => {
  const record = state.current; if (!record || state.busy) return;
  if (!await ask("Controle-exemplaar voor een tweede beoordelaar", "In dit bestand is niets weggelakt. Wat je gaat lakken is geel gemarkeerd met de weigergrond erbij, wat je niet lakt heeft een groene rand en open voorstellen een rode. Het is bedoeld om een collega te laten meelezen en bevat alle persoonsgegevens: deel het alleen intern en maak het niet openbaar.", "Downloaden")) return;
  await saving;
  state.busy = "review"; state.error = ""; render();
  try {
    save(await api.reviewCopy(record.id, events.signal), `${fileName(record.title)} (controle-exemplaar, niet openbaar).pdf`);
    announce("Het controle-exemplaar is gedownload. Het bevat ongelakte gegevens.");
  } catch (error) { state.error = errorMessage(error); }
  state.busy = ""; render();
});
on($("download-check"), "click", async () => {
  const record = state.current; if (!record) return;
  try { save(await api.finalCheck(record.id, events.signal), `${fileName(record.title)} (controlerapport).txt`); } catch (error) { fail(error); }
});
on($("download-list"), "click", async () => {
  const record = state.current; if (!record) return;
  try { await saving; save(await api.justification(record.id, events.signal), `${fileName(record.title)} (verantwoording).csv`); } catch (error) { fail(error); }
});
on($("inventory"), "click", async () => {
  try { save(await api.inventory(events.signal), "inventarislijst.csv"); } catch (error) { fail(error); }
});

// ---- Sidebar behaviour on small screens -----------------------------------------
const narrow = window.matchMedia("(max-width: 900px)");
function menuState() {
  const open = narrow.matches ? document.body.classList.contains("sidebar-open") : !document.body.classList.contains("sidebar-collapsed");
  $("menu").setAttribute("aria-expanded", String(open));
  $("menu").setAttribute("aria-label", open ? "Mijn documenten verbergen" : "Mijn documenten tonen");
  $("menu").title = open ? "Zijbalk inklappen" : "Zijbalk uitklappen";
}
function setMenu(open) {
  document.body.classList.toggle("sidebar-open", open); show("scrim", open); menuState();
  if (open) $("history-search").focus();
}
function setCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  try { collapsed ? localStorage.setItem("anonimiseren-sidebar", "collapsed") : localStorage.removeItem("anonimiseren-sidebar"); } catch { /* optional preference */ }
  menuState();
}
try { document.body.classList.toggle("sidebar-collapsed", localStorage.getItem("anonimiseren-sidebar") === "collapsed"); } catch { /* optional preference */ }
menuState();
on(narrow, "change", () => { setMenu(false); });
on($("menu"), "click", () => narrow.matches ? setMenu(!document.body.classList.contains("sidebar-open")) : setCollapsed(!document.body.classList.contains("sidebar-collapsed")));
on($("scrim"), "click", () => setMenu(false));
on(document, "keydown", event => { if (event.key === "Escape" && document.body.classList.contains("sidebar-open")) { setMenu(false); $("menu").focus(); } });
on($("sidebar"), "click", event => { if (narrow.matches && event.target.closest('[data-action="open"], #new')) setMenu(false); });

// Abort on navigation, including bfcache. Returning creates fresh state rather
// than reviving a page with stale private document content.
on(window, "pagehide", () => { disposed = true; clearTimeout(pollTimer); releasePages(); events.abort(); resolveDialog?.(false); });
window.addEventListener("pageshow", event => { if (event.persisted) window.location.reload(); });
void boot();
// The short tour of this app, the first time someone opens it (see shared/tour.js).
startAppTour("anonimiseren");
