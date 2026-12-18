import { applyLibreChatTheme } from "../../shared/theme.js";
import { librechatFetch } from "../../shared/librechat-api.js";
import { api, errorMessage } from "./api.js";
import { Outbox } from "./outbox.js";
import { Recorder, listMicrophones, meetingCaptureSupported, wakeLockSupported } from "./recorder.js?v=20261216-3";
import { renderMarkdown, escapeHtml } from "./markdown.js";
import { LivePreview, localStatus, installLocal, speechLang, coverage } from "./preview.js?v=20261216-3";
import { chatMaterial, loadHandoffTargets, setupContinueMenu } from "../../shared/app-handoff.js?v=20261216-3";
import { loadAppAccess } from "../../shared/app-access.js?v=20261216-1";
import { startAppTour } from "../../shared/tour.js?v=20261218-1";

const $ = id => document.getElementById(id);
const WORKLET_URL = "/govchat-overlay/src/apps/transcriptie/worklet.js?v=20261215-1";
const ACTIVE_KEY = "gc-tr-active";
const ORDER_KEY = "transcriptie-volgorde";
const LANG_LABELS = { nl: "Nederlands", en: "Engels", de: "Duits", fr: "Frans", es: "Spaans", it: "Italiaans", pl: "Pools", tr: "Turks", ar: "Arabisch", uk: "Oekraïens", auto: "Automatisch" };
const MARK_LABELS = { besluit: "✓ Besluit", actie: "→ Actiepunt", belangrijk: "★ Belangrijk" };
const TRANSLATE_TO = { en: "Engels", de: "Duits", fr: "Frans", nl: "Nederlands", es: "Spaans", pl: "Pools", uk: "Oekraïens", ar: "Arabisch", tr: "Turks" };
const SOURCE_LABELS = { mic: "Microfoon", meeting: "Online vergadering", upload: "Upload" };
const STATUS = {
  recording: ["Opname loopt of is niet afgerond", "busy"], processing: ["Wordt verwerkt", "busy"], ready: ["Klaar", "ok"], attention: ["Aandacht nodig", "bad"],
};

const state = {
  config: null, settings: null, sessions: [], current: null, currentId: "", tab: "transcript",
  rec: null, recSessionId: "", localGaps: [], localMarkers: [], pendingChunks: new Map(), editingOutput: "", follow: true, search: "",
  newestFirst: localStorage.getItem(ORDER_KEY) !== "oud",
  pendingDocs: [], docUploads: [], docQueue: null, preview: null,
};
const outbox = new Outbox();

// ── small helpers ───────────────────────────────────────────────────
function fmtTime(ms) {
  const t = Math.max(0, Math.floor((ms || 0) / 1000)); const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
function fmtDuration(ms) {
  const m = Math.round((ms || 0) / 60000);
  if (m < 1) return "< 1 min"; if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} u ${m % 60} min`;
}
function fmtDate(ts) { return new Date(ts).toLocaleString("nl-NL", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); }
function toast(text, ms = 3200) { const t = $("toast"); t.textContent = text; t.hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { t.hidden = true; }, ms); }
function banner(text, kind = "") { const b = $("banner"); if (!text) { b.hidden = true; return; } b.className = `banner ${kind}`; b.innerHTML = text; b.hidden = false; }
function confirmDialog(title, text, okLabel = "Verwijderen") {
  $("confirm-title").textContent = title; $("confirm-text").textContent = text; $("confirm-ok").textContent = okLabel;
  $("confirm-dialog").showModal();
  return new Promise(r => $("confirm-dialog").addEventListener("close", () => r($("confirm-dialog").returnValue === "ok"), { once: true }));
}
function aiNote() { return `Gemaakt door ${state.config?.aiLabel || "AI"}. Controleer de inhoud voordat je deze deelt of vaststelt.`; }
function templates() { return state.settings?.templates || []; }
function labelFor(kind) { return kind === "vraag" ? "Vraag het" : templates().find(t => t.id === kind)?.label || state.current?.outputs?.[kind]?.label || kind; }

// ── theme ───────────────────────────────────────────────────────────
applyLibreChatTheme();
function syncThemeButton() { $("theme").setAttribute("aria-pressed", String(document.documentElement.classList.contains("dark"))); }
syncThemeButton();
$("theme").addEventListener("click", () => {
  document.documentElement.classList.toggle("dark"); syncThemeButton();
  try { localStorage.setItem("color-theme", document.documentElement.classList.contains("dark") ? "dark" : "light"); } catch { /* optional */ }
});

// ── navigation ──────────────────────────────────────────────────────
// Sidebar: a drawer on narrow screens; on desktop it can be collapsed and
// the choice is remembered (same behaviour as the Versimpelaar).
const narrow = window.matchMedia("(max-width: 860px)");
function sidebarState() {
  const open = narrow.matches ? $("sidebar").classList.contains("open") : !document.body.classList.contains("sidebar-collapsed");
  $("nav-toggle").setAttribute("aria-expanded", String(open));
  $("nav-toggle").setAttribute("aria-label", open ? "Historie verbergen" : "Historie tonen");
  $("nav-toggle").title = open ? "Zijbalk inklappen" : "Zijbalk uitklappen";
}
function setSidebar(open) { $("sidebar").classList.toggle("open", open); sidebarState(); }
function setCollapsed(collapsed) {
  document.body.classList.toggle("sidebar-collapsed", collapsed);
  try { collapsed ? localStorage.setItem("transcriptie-sidebar", "collapsed") : localStorage.removeItem("transcriptie-sidebar"); } catch { /* optional preference */ }
  sidebarState();
}
try { document.body.classList.toggle("sidebar-collapsed", localStorage.getItem("transcriptie-sidebar") === "collapsed"); } catch { /* optional preference */ }
sidebarState();
narrow.addEventListener("change", () => setSidebar(false));
$("nav-toggle").addEventListener("click", () => narrow.matches ? setSidebar(!$("sidebar").classList.contains("open")) : setCollapsed(!document.body.classList.contains("sidebar-collapsed")));
document.addEventListener("keydown", e => { if (e.key === "Escape" && narrow.matches && $("sidebar").classList.contains("open")) { setSidebar(false); $("nav-toggle").focus(); } });
$("new-btn").addEventListener("click", () => { setSidebar(false); showNew(); });
$("help-btn").addEventListener("click", () => $("help-dialog").showModal());
// Account corner like LibreChat and the Versimpelaar: avatar and name
// bottom-left, with a menu for settings, help, the chat and signing out.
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
    $("account-name").textContent = name; $("account-email").textContent = String(user?.email || "").slice(0, 120);
    const avatar = $("account-avatar"), url = String(user?.avatar || "");
    if (/^(https:\/\/|\/(?!\/))/.test(url)) {
      const img = document.createElement("img"); img.alt = ""; img.referrerPolicy = "no-referrer"; img.src = url;
      img.addEventListener("error", () => { avatar.replaceChildren(initials(name)); }, { once: true });
      avatar.replaceChildren(img);
    } else avatar.replaceChildren(initials(name));
  } catch { /* the account corner is optional; the app works without it */ }
}
loadAccount();
function setAccountMenu(open) {
  $("account-menu").hidden = !open; $("account").setAttribute("aria-expanded", String(open));
  if (open) $("account-menu").querySelector("[role=menuitem]").focus();
}
$("account").addEventListener("click", () => setAccountMenu($("account-menu").hidden));
document.addEventListener("click", e => { if (!$("account-menu").hidden && !e.target.closest(".account")) setAccountMenu(false); });
$("account-menu").addEventListener("keydown", e => {
  const items = [...$("account-menu").querySelectorAll("[role=menuitem]")], index = items.indexOf(document.activeElement);
  if (e.key === "Escape") { e.stopPropagation(); setAccountMenu(false); $("account").focus(); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); items[(index + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length].focus(); }
});
$("account-menu").addEventListener("click", e => { if (e.target.closest("[role=menuitem]")) setAccountMenu(false); });
$("account-help").addEventListener("click", () => $("help-dialog").showModal());
$("logout").addEventListener("click", async () => {
  try { await librechatFetch("/api/auth/logout", { method: "POST", credentials: "include" }); } catch { /* go to login anyway */ }
  window.location.assign("/login");
});
window.addEventListener("hashchange", route);
function route() {
  // "#s=<id>" opens a session; "&tab=<uitwerking>" opens it on that tab
  // (the start page links to the action list this way).
  const m = location.hash.match(/^#s=([A-Za-z0-9_-]+)(?:&tab=([a-z0-9-]{1,30}))?$/) || location.hash.match(/^#s=([A-Za-z0-9_-]+)/);
  if (m) showSession(m[1], m[2] || ""); else showNew();
}

// ── boot ────────────────────────────────────────────────────────────
async function boot() {
  try {
    const cfg = await api.config();
    state.config = cfg; state.settings = cfg.settings;
  } catch (e) {
    if (e.status === 401) banner(`Je bent niet ingelogd. <a href="/login?redirect_to=%2Ftranscriptie%2F">Log in</a> om verder te gaan.`, "error");
    else banner(escapeHtml(errorMessage(e)), "error");
    $("history").innerHTML = "";
    return;
  }
  // Wake the speech server (it sleeps when unused) while the user is
  // still filling in the form.
  if (!state.config.stt?.warm) api.warmup().catch(() => {});
  $("ai-note").textContent = aiNote();
  $("f-language").value = state.settings.language || "nl";
  $("f-vocabulary").value = state.settings.vocabulary || "";
  $("retention-note").textContent = `Transcripties worden ${state.settings.retentionDays} dagen bewaard. Audio wordt na het uitschrijven verwijderd.`;
  if (!meetingCaptureSupported()) $("meeting-card").hidden = true;
  if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
    banner("Opnemen kan alleen via een beveiligde verbinding (https). Uploaden werkt wel.", "error");
  }
  fillDevices();
  setupDocs();
  renderPreviewHint();
  await refreshHistory();
  route();
  // A recording that was cut off by a crash or closed tab: chunks still in
  // the outbox are sent, then the session is closed.
  const leftover = localStorage.getItem(ACTIVE_KEY);
  if (leftover && !state.rec) {
    localStorage.removeItem(ACTIVE_KEY);
    waitForOutbox(leftover, 60000).then(() => api.finish(leftover, {}).catch(() => {})).then(refreshHistory);
    toast("Een eerdere opname werd onderbroken. Wat al was opgenomen, wordt verwerkt.", 6000);
  }
  outbox.kick();
}

async function fillDevices() {
  try {
    const mics = await listMicrophones();
    const sel = $("f-device"); const keep = sel.value;
    sel.innerHTML = `<option value="">Standaardmicrofoon</option>` + mics.filter(m => m.id && m.id !== "default").map(m => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.label)}</option>`).join("");
    sel.value = keep;
  } catch { /* permission not yet given */ }
}
navigator.mediaDevices?.addEventListener?.("devicechange", fillDevices);

// ── history ─────────────────────────────────────────────────────────
let searchTimer;
$("search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(refreshHistory, 250); });
async function refreshHistory() {
  try {
    const { sessions, shared } = await api.sessions($("search").value.trim());
    state.sessions = sessions; state.shared = shared || [];
    renderHistory();
  } catch (e) { $("history").innerHTML = `<li class="muted pad">${escapeHtml(errorMessage(e))}</li>`; }
}
function groupName(ts) {
  const d = new Date(ts); const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = (today - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 86400000;
  if (diff <= 0) return "Vandaag"; if (diff === 1) return "Gisteren"; if (diff < 7) return "Deze week"; if (diff < 31) return "Deze maand"; return "Ouder";
}
function renderShared() {
  const list = state.shared || [];
  $("shared-head").hidden = $("shared-history").hidden = !list.length;
  $("shared-history").innerHTML = list.map(s => `<li><button type="button" data-id="${escapeHtml(s.id)}" aria-current="${s.id === state.currentId}">
      <span class="h-title">${escapeHtml(s.title)}</span>
      ${s.match?.snippet ? `<span class="h-snippet">${highlight(s.match.snippet, $("search").value.trim())}</span>` : ""}
      <span class="h-meta">${escapeHtml(s.sharedBy || "Collega")} · ${new Date(s.createdAt).toLocaleDateString("nl-NL", { day: "numeric", month: "short" })}</span></button></li>`).join("");
}
function renderHistory() {
  renderShared();
  const ul = $("history");
  if (!state.sessions.length) { ul.innerHTML = `<li class="muted pad">${$("search").value ? "Niets gevonden." : "Nog geen transcripties. Start je eerste opname."}</li>`; return; }
  let html = ""; let last = "";
  for (const s of state.sessions) {
    const g = groupName(s.createdAt);
    if (g !== last) { html += `<li class="group">${g}</li>`; last = g; }
    const [label, cls] = STATUS[s.status] || ["", ""];
    const live = state.recSessionId === s.id;
    html += `<li><button type="button" data-id="${escapeHtml(s.id)}" aria-current="${s.id === state.currentId}">
      <span class="h-title">${escapeHtml(s.title)}</span>
      ${s.match?.snippet ? `<span class="h-snippet">${s.match.label ? `<em>${escapeHtml(s.match.label)}:</em> ` : ""}${highlight(s.match.snippet, $("search").value.trim())}</span>` : ""}
      <span class="h-meta">${new Date(s.createdAt).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })} · ${fmtDuration(s.durationMs)}${s.words ? ` · ${s.words.toLocaleString("nl-NL")} woorden` : ""}
      ${live ? `<span class="pill live">● Live</span>` : s.status !== "ready" ? `<span class="pill ${cls}">${label}</span>` : ""}${s.shared ? `<span class="pill" title="Gedeeld met collega's">Gedeeld</span>` : ""}</span></button></li>`;
  }
  ul.innerHTML = html;
}
$("shared-history").addEventListener("click", e => {
  const b = e.target.closest("button[data-id]"); if (!b) return;
  setSidebar(false); location.hash = `s=${b.dataset.id}`;
});
$("history").addEventListener("click", e => {
  const b = e.target.closest("button[data-id]"); if (!b) return;
  setSidebar(false);
  const q = $("search").value.trim();
  const hit = state.sessions.find(s => s.id === b.dataset.id)?.match;
  if (q && hit) state.pendingJump = { id: b.dataset.id, q, hit };
  location.hash = `s=${b.dataset.id}`;
});
function highlight(text, q) {
  const safe = escapeHtml(text);
  if (!q) return safe;
  const re = new RegExp(escapeHtml(q).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "ig");
  return safe.replace(re, m => `<mark>${m}</mark>`);
}

// ── new session form ────────────────────────────────────────────────
function source() { return document.querySelector('input[name="source"]:checked').value; }
function syncSource() {
  const s = source();
  $("mic-wrap").hidden = s === "upload";
  $("upload-wrap").hidden = s !== "upload";
  $("meeting-hint").hidden = s !== "meeting";
  $("start-label").textContent = s === "upload" ? "Uploaden en uitschrijven" : s === "meeting" ? "Start vergadering opnemen" : "Start opname";
  document.querySelector("#start-btn .rec-dot").hidden = s === "upload";
}
document.querySelectorAll('input[name="source"]').forEach(r => r.addEventListener("change", syncSource));
syncSource();
$("choose-file").addEventListener("click", () => $("f-file").click());
$("f-file").addEventListener("change", () => { const f = $("f-file").files[0]; $("file-name").textContent = f ? `${f.name} (${(f.size / 1048576).toFixed(1)} MB)` : "of sleep het hierheen"; });
const dz = $("upload-wrap");
["dragenter", "dragover"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.add("drag"); }));
["dragleave", "drop"].forEach(ev => dz.addEventListener(ev, e => { e.preventDefault(); dz.classList.remove("drag"); }));
dz.addEventListener("drop", e => { if (e.dataTransfer.files[0]) { $("f-file").files = e.dataTransfer.files; $("f-file").dispatchEvent(new Event("change")); } });

function showNew() {
  state.currentId = ""; state.current = null; stopPolling();
  if (state.rec) { location.hash = `s=${state.recSessionId}`; return; }
  $("view-session").hidden = true; $("view-new").hidden = false; $("new-error").hidden = true;
  renderHistory();
  document.title = "Transcriptie · GovChat-NL";
}

function formMeta() {
  return {
    title: $("f-title").value.trim(), language: $("f-language").value,
    attendees: $("f-attendees").value.trim(), agenda: $("f-agenda").value.trim(), vocabulary: $("f-vocabulary").value.trim(),
  };
}
$("new-form").addEventListener("submit", async e => {
  e.preventDefault();
  $("new-error").hidden = true;
  const btn = $("start-btn"); btn.disabled = true;
  try {
    if (source() === "upload") await startUpload();
    else await startRecording(source());
  } catch (err) {
    $("new-error").textContent = recorderError(err); $("new-error").hidden = false;
  } finally { btn.disabled = false; }
});
function recorderError(err) {
  if (err?.code === "NO_DISPLAY_AUDIO") return "Er werd geen geluid gedeeld. Kies het tabblad of 'Volledig scherm' en zet 'geluid delen' aan.";
  if (err?.name === "NotAllowedError") return "Geen toestemming voor de microfoon of het delen van het scherm. Sta het toe in je browser en probeer opnieuw.";
  if (err?.name === "NotFoundError") return "Geen microfoon gevonden.";
  if (err?.name === "NotReadableError") return "De microfoon is in gebruik door een ander programma.";
  return errorMessage(err);
}

// ── recording ───────────────────────────────────────────────────────
function chunkerOptions(extra = {}) {
  const c = state.config?.chunking || {};
  return { ...(c.minMs ? { minMs: c.minMs } : {}), ...(c.pauseMs ? { pauseMs: c.pauseMs } : {}), ...extra };
}
async function startRecording(src) {
  const meta = formMeta();
  const rec = new Recorder({ source: src, deviceId: $("f-device").value, workletUrl: WORKLET_URL, chunker: chunkerOptions() });
  await rec.start(); // asks for permission first, so no empty session on refusal
  fillDevices();
  let session;
  try {
    const deviceLabel = src === "meeting" ? "Vergadering + microfoon" : ($("f-device").selectedOptions[0]?.textContent || "Microfoon");
    ({ session } = await api.create({ ...meta, source: src, sourceLabel: deviceLabel }));
  } catch (e) { await rec.stop(); throw e; }
  attachRecorder(rec, session);
  sendPendingDocs(session.id);
  $("f-title").value = ""; $("f-attendees").value = ""; $("f-agenda").value = "";
  location.hash = `s=${session.id}`;
  startMeter();
  refreshHistory();
}
// Continues a finished transcription: a new recording whose text is added
// after the existing text, on the same timeline.
async function continueRecording() {
  const s = state.current;
  if (!s || state.rec || s.access === "viewer") return;
  const src = s.source === "meeting" && meetingCaptureSupported() ? "meeting" : "mic";
  const btn = $("continue-btn"); btn.disabled = true;
  try {
    const res = await api.resume(s.id);
    // The chunker starts after the existing audio, so timestamps and
    // fragment numbers carry on.
    const rec = new Recorder({ source: src, deviceId: $("f-device").value, workletUrl: WORKLET_URL, chunker: chunkerOptions({ startIndex: res.nextIndex, startMs: res.offsetMs }) });
    try { await rec.start(); } catch (e) { await api.finish(s.id, {}).catch(() => {}); loadCurrent(true); throw e; }
    attachRecorder(rec, res.session);
    state.current = { ...state.current, ...res.session };
    startMeter();
    renderSession(); renderRecorder();
    refreshHistory();
    toast("De opname gaat verder. De nieuwe tekst komt na de bestaande tekst.");
  } catch (err) {
    toast(recorderError(err), 6000);
  } finally { btn.disabled = false; }
}
$("continue-btn").addEventListener("click", continueRecording);
function attachRecorder(rec, session) {
  state.rec = rec; state.recSessionId = session.id; state.localGaps = []; state.localMarkers = []; state.pendingChunks = new Map();
  localStorage.setItem(ACTIVE_KEY, session.id);
  rec.addEventListener("chunk", ({ detail }) => {
    if (!detail.voiced) return;
    state.pendingChunks.set(detail.index, detail);
    outbox.add({ sessionId: session.id, index: detail.index, startMs: detail.startMs, durationMs: detail.durationMs, wav: detail.wav });
    if (state.currentId === session.id) { renderTab(); schedulePoll(800); }
  });
  rec.addEventListener("gap", ({ detail }) => {
    state.localGaps.push(detail);
    const known = state.current?.id === session.id ? (state.current.gaps || []) : (session.gaps || []);
    api.patch(session.id, { gaps: [...known.filter(g => !state.localGaps.some(x => x.atMs === g.atMs)), ...state.localGaps] }).catch(() => {});
    toast(`Opname was ${fmtDuration(detail.durationMs)} onderbroken (${detail.reason}). Gaat weer verder.`, 6000);
  });
  startPreview(rec, session);
  rec.addEventListener("state", ({ detail }) => {
    if (state.preview) { if (detail.state === "recording") state.preview.start(); else state.preview.stop(); }
    renderRecorder();
    if (detail.state === "stopped" && detail.reason === "share-ended") finishRecording();
  });
  rec.addEventListener("wakelock", renderRecorder);
  rec.addEventListener("warning", ({ detail }) => { if (detail.code === "NO_MIC_IN_MEETING") toast("Je eigen microfoon kon niet worden toegevoegd. Alleen het vergadergeluid wordt opgenomen.", 6000); });
  rec.addEventListener("error", renderRecorder);
}

// ── preliminary text from the browser (on-device only) ─────────────
function previewEnabled() { return state.config?.livePreview === "local"; }
let previewRenderTimer = 0;
async function startPreview(rec, session) {
  if (!previewEnabled()) return;
  const lang = speechLang(session.language || $("f-language").value);
  if (await localStatus(lang) !== "available" || state.rec !== rec) return;
  const p = new LivePreview({ lang, track: rec.previewTrack, timeline: () => rec.elapsedMs });
  p.addEventListener("change", () => {
    if (state.currentId !== session.id || state.tab !== "transcript" || previewRenderTimer) return;
    previewRenderTimer = setTimeout(() => { previewRenderTimer = 0; if (state.currentId === session.id && state.tab === "transcript") renderTab(); }, 400);
  });
  p.addEventListener("unavailable", () => { if (state.preview === p) state.preview = null; });
  state.preview = p;
  if (rec.state === "recording") p.start();
}
async function renderPreviewHint() {
  const box = $("preview-hint");
  if (!previewEnabled()) { box.hidden = true; return; }
  const lang = speechLang($("f-language").value);
  const status = await localStatus(lang);
  const name = $("f-language").selectedOptions[0]?.textContent || "Nederlands";
  if (status === "downloadable") {
    box.innerHTML = `Wil je tijdens het opnemen direct voorlopige tekst zien? Installeer dan eenmalig de spraakherkenning voor ${escapeHtml(name)} op deze computer (ongeveer 60 MB). De audio blijft daarbij op je computer. <button type="button" class="link" id="preview-install">Installeren</button>`;
    box.hidden = false;
  } else if (status === "downloading") {
    box.textContent = `De spraakherkenning voor ${name} wordt op deze computer geïnstalleerd.`; box.hidden = false;
  } else if (status === "available") {
    box.textContent = "Tijdens het opnemen zie je direct voorlopige tekst. Die komt van de spraakherkenning op deze computer en wordt vervangen door de definitieve tekst."; box.hidden = false;
  } else box.hidden = true;
}
$("preview-hint").addEventListener("click", async e => {
  if (e.target.id !== "preview-install") return;
  e.target.disabled = true; e.target.textContent = "Bezig met installeren…";
  const ok = await installLocal(speechLang($("f-language").value));
  if (!ok) toast("Installeren is niet gelukt. Opnemen werkt gewoon, alleen zonder voorlopige tekst.", 6000);
  renderPreviewHint();
});
$("f-language").addEventListener("change", renderPreviewHint);

async function finishRecording() {
  const rec = state.rec; const sid = state.recSessionId;
  if (!rec) return;
  $("stop-btn").disabled = true;
  if (rec.state !== "stopped") await rec.stop();
  const duration = rec.elapsedMs;
  state.preview?.stop(); state.preview = null;
  state.rec = null; state.recSessionId = "";
  localStorage.removeItem(ACTIVE_KEY);
  stopMeter(); renderRecorder();
  toast("Opname gestopt. De laatste stukjes worden nog uitgeschreven.");
  await waitForOutbox(sid, 30000);
  try { await api.finish(sid, { durationMs: duration }); } catch { /* finish again on next load */ }
  $("stop-btn").disabled = false;
  refreshHistory();
  if (state.currentId === sid) loadCurrent(true);
}
async function waitForOutbox(sid, maxMs) {
  const end = Date.now() + maxMs;
  while (Date.now() < end && await outbox.count(sid)) await new Promise(r => setTimeout(r, 500));
}
$("stop-btn").addEventListener("click", finishRecording);
$("resume-btn").addEventListener("click", async () => { if (state.rec) { state.rec.lastResumeTry = Date.now(); await state.rec.resumeAfterInterrupt(); renderRecorder(); } });
// One tap marks this moment as a decision, action or highlight. The
// notulen and action list take marked moments into account.
document.querySelectorAll("[data-mark]").forEach(b => b.addEventListener("click", () => {
  if (!state.rec) return;
  const marker = { id: `m${Date.now().toString(36)}`, atMs: Math.max(0, state.rec.elapsedMs - 3000), kind: b.dataset.mark, note: "" };
  state.localMarkers.push(marker);
  saveMarkers(state.recSessionId, [...serverMarkers(state.recSessionId), marker]);
  b.classList.add("flash"); setTimeout(() => b.classList.remove("flash"), 600);
  toast(`${MARK_LABELS[marker.kind]} gemarkeerd op ${fmtTime(marker.atMs)}`);
  if (state.currentId === state.recSessionId) renderTab();
}));
function serverMarkers(sid) { return state.current?.id === sid ? (state.current.markers || []) : []; }
async function saveMarkers(sid, markers) {
  const unique = [...new Map(markers.map(m => [m.id, m])).values()];
  try { const { session } = await api.patch(sid, { markers: unique }); if (state.currentId === sid) { state.current = session; renderTab(); } }
  catch { /* kept locally; saved with the next marker */ }
}
$("pause-btn").addEventListener("click", () => {
  if (!state.rec) return;
  if (state.rec.state === "paused") state.rec.resume(); else state.rec.pause();
});

function renderRecorder() {
  const rec = state.rec;
  const show = Boolean(rec) && state.currentId === state.recSessionId;
  $("recorder").hidden = !show;
  if (!show) return;
  const st = rec.state;
  $("recorder").className = `recorder ${st}`;
  $("rec-state").textContent = st === "paused" ? "❚❚ Gepauzeerd" : st === "interrupted" ? "⚠ Onderbroken" : "● Live";
  $("rec-state").className = `rec-badge ${st === "recording" ? "live" : ""}`;
  $("pause-btn").textContent = st === "paused" ? "▶ Hervat" : "⏸ Pauze";
  const notes = [];
  if (st === "interrupted" && rec.resumeFailed) notes.push("Het geluid is weggevallen en de opname kon niet vanzelf verder. Tik op de knop om verder te gaan; wat al is opgenomen blijft bewaard.");
  else if (st === "interrupted") notes.push("Het geluid is weggevallen (scherm vergrendeld, app op de achtergrond, microfoon door een ander programma gebruikt of laptop in slaapstand). De opname gaat vanzelf verder zodra het kan.");
  $("resume-btn").hidden = st !== "interrupted";
  document.querySelectorAll("[data-mark]").forEach(b => { b.disabled = st !== "recording"; });
  if (rec.wakeLock && !rec.wakeLock.released) notes.push("Scherm blijft aan tijdens de opname.");
  else if (!wakeLockSupported()) notes.push("Let op: zet je scherm niet op slot en sluit de laptop niet tijdens de opname.");
  if (rec.source === "meeting") notes.push("Vergadergeluid en je eigen microfoon worden opgenomen.");
  $("rec-note").textContent = notes.join(" ");
}

let meterRaf = 0; let timerInt = 0; const levels = [];
function startMeter() {
  const canvas = $("rec-meter"); const ctx = canvas.getContext("2d");
  timerInt = setInterval(() => { if (state.rec) $("rec-timer").textContent = fmtTime(state.rec.elapsedMs); }, 500);
  const draw = () => {
    meterRaf = requestAnimationFrame(draw);
    if (!state.rec || $("recorder").hidden) return;
    const dpr = window.devicePixelRatio || 1; const w = canvas.clientWidth; const h = canvas.clientHeight;
    const cw = Math.round(w * dpr); const ch = Math.round(h * dpr);
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
    levels.push(state.rec.state === "recording" ? Math.min(1, state.rec.level * 6) : 0);
    const bars = Math.floor(w / 5); while (levels.length > bars) levels.shift();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue(state.rec.state === "recording" ? "--rec" : "--muted");
    levels.forEach((l, i) => { const bh = Math.max(2, l * h); ctx.globalAlpha = 0.35 + 0.65 * (i / levels.length); ctx.fillRect(w - (levels.length - i) * 5, (h - bh) / 2, 3, bh); });
    ctx.globalAlpha = 1;
  };
  draw();
}
function stopMeter() { cancelAnimationFrame(meterRaf); clearInterval(timerInt); levels.length = 0; }

window.addEventListener("beforeunload", e => {
  if (state.rec || outboxPending > 0) { e.preventDefault(); e.returnValue = ""; }
});

// Outbox status in the sidebar.
let outboxPending = 0;
outbox.addEventListener("count", ({ detail }) => {
  outboxPending = detail.count;
  const el = $("outbox-status");
  el.hidden = detail.count === 0 || (detail.count <= 1 && !detail.error);
  el.textContent = detail.error ? `Geen verbinding: ${detail.count} stukje(s) opname wachten om verstuurd te worden. Niets gaat verloren.` : `${detail.count} stukjes opname worden verstuurd…`;
});
outbox.addEventListener("sent", ({ detail }) => { if (detail.sessionId === state.currentId) schedulePoll(300); });

// ── upload ──────────────────────────────────────────────────────────
async function startUpload() {
  const file = $("f-file").files[0];
  if (!file) throw new Error("Kies eerst een bestand.");
  const max = state.config.limits.maxUploadBytes;
  if (file.size > max) throw new Error(`Het bestand is te groot (max. ${Math.round(max / 1048576)} MB).`);
  const meta = formMeta();
  const { session } = await api.create({ ...meta, title: meta.title || file.name.replace(/\.[^.]+$/, ""), source: "upload", sourceLabel: file.name });
  location.hash = `s=${session.id}`;
  sendPendingDocs(session.id);
  state.uploadProgress = 0;
  try {
    await api.upload(session.id, file, p => { state.uploadProgress = p; if (state.currentId === session.id) renderProgress(); });
    state.uploadProgress = null;
    $("f-file").value = ""; $("file-name").textContent = "of sleep het hierheen";
    loadCurrent(true);
  } catch (e) {
    state.uploadProgress = null;
    toast(`Upload mislukt: ${errorMessage(e)}`, 6000);
    loadCurrent(true);
  }
  refreshHistory();
}

// ── session view ────────────────────────────────────────────────────
async function showSession(id, tab = "") {
  if (state.currentId !== id) { state.tab = "transcript"; state.editingOutput = ""; state.follow = true; state.search = ""; }
  // Only a tab from the user's own list of templates is opened; its name is
  // taken from that list, never from the address.
  const linked = tab ? templates().find(t => t.id === tab) : null;
  if (linked) { state.tab = linked.id; state.editingOutput = ""; }
  state.currentId = id;
  $("view-new").hidden = true; $("view-session").hidden = false;
  renderHistory(); renderRecorder();
  if (!state.current || state.current.id !== id) { $("s-title").textContent = "Laden…"; $("tab-panel").innerHTML = ""; $("tabs").innerHTML = ""; }
  await loadCurrent(true);
}

let pollTimer = 0;
function stopPolling() { clearTimeout(pollTimer); pollTimer = 0; }
function schedulePoll(ms) { clearTimeout(pollTimer); pollTimer = setTimeout(() => loadCurrent(false), ms); }
function needsPolling(s) {
  if (!s) return false;
  return s.status === "recording" || s.status === "processing" || state.recSessionId === s.id
    || Object.values(s.outputs || {}).some(o => ["queued", "running"].includes(o.status))
    || (s.upload && ["receiving", "splitting"].includes(s.upload.status)) || state.uploadProgress != null
    || (s.documents || []).some(d => d.termsStatus === "queued");
}
async function loadCurrent(force) {
  const id = state.currentId; if (!id) return;
  try {
    const res = await api.session(id, force || !state.current || state.current.id !== id ? undefined : state.current.rev);
    if (state.currentId !== id) return;
    if (res.changed) {
      const prevStatus = state.current?.id === id ? state.current.status : null;
      state.current = res.session;
      for (const c of res.session.chunkList) if (c.status === "done") state.pendingChunks.delete(c.idx);
      renderSession();
      if (prevStatus && prevStatus !== res.session.status) refreshHistory();
      if (state.pendingJump?.id === id) jumpToSearchHit();
    }
  } catch (e) {
    if (e.status === 404) { toast("Deze sessie bestaat niet meer."); location.hash = ""; refreshHistory(); return; }
  }
  if (needsPolling(state.current)) schedulePoll(document.hidden ? 8000 : 2000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden && state.currentId) loadCurrent(false); });

function jumpToSearchHit() {
  const { q, hit } = state.pendingJump; state.pendingJump = null;
  if (hit.where === "transcript" || hit.where === "marker" || hit.where === "title") {
    state.tab = "transcript"; state.search = hit.where === "title" ? "" : q;
  } else if (state.current.outputs?.[hit.where]) { state.tab = hit.where; }
  renderTabs(); renderTab();
  setTimeout(() => {
    const target = document.querySelector("#tr-list .hit") || [...document.querySelectorAll("#tab-panel .doc *")].find(el => !el.children.length && el.textContent.toLowerCase().includes(q.toLowerCase()));
    target?.scrollIntoView({ block: "center", behavior: "smooth" });
    if (target && !target.classList.contains("hit")) { target.classList.add("hit"); setTimeout(() => target.classList.remove("hit"), 2500); }
  }, 50);
}
function renderSession() {
  const s = state.current;
  document.title = `${s.title} · Transcriptie`;
  if (!$("s-title").querySelector("input")) $("s-title").textContent = s.title;
  const meta = [fmtDate(s.createdAt), fmtDuration(s.durationMs), `${(s.words || 0).toLocaleString("nl-NL")} woorden`, SOURCE_LABELS[s.source] || "", LANG_LABELS[s.language] || s.language];
  $("s-meta").innerHTML = meta.filter(Boolean).map(m => `<span>${escapeHtml(m)}</span>`).join("");
  if (document.activeElement?.closest?.("#s-details") == null) {
    $("s-attendees").value = s.attendees || ""; $("s-agenda").value = s.agenda || ""; $("s-vocabulary").value = s.vocabulary || "";
  }
  const viewer = s.access === "viewer";
  document.body.classList.toggle("viewer", viewer);
  $("s-viewer").hidden = !viewer;
  if (viewer) $("s-viewer").textContent = `Gedeeld door ${s.sharedBy || "een collega"} · alleen lezen${s.shareScope === "outputs" ? " · alleen de uitwerkingen" : ""}`;
  $("delete-btn").hidden = viewer; $("s-details").hidden = viewer;
  const uploading = s.upload && ["receiving", "splitting"].includes(s.upload.status);
  $("continue-btn").hidden = viewer || Boolean(state.rec) || s.status === "recording" || uploading;
  $("s-title").classList.toggle("editable", !viewer);
  renderProgress();
  renderDocs();
  renderTabs();
  renderTab();
}

// ── documents with a meeting ────────────────────────────────────────
// Slides, an agenda or earlier minutes. Chosen before the start they wait
// in pendingDocs and are sent as soon as the session exists; the recording
// does not wait for them. docUploads are the ones being read right now.
function docConfig() { return state.config?.documents || { enabled: false, maxCount: 0, maxBytes: 0, extensions: [] }; }
function docExtension(name) { return name.includes(".") ? name.split(".").pop().toLowerCase() : ""; }
function docProblem(file, count) {
  const c = docConfig();
  if (!c.extensions.includes(docExtension(file.name))) return `${file.name}: dit bestandstype kan niet. Gebruik ${c.extensions.join(", ")}.`;
  if (file.size > c.maxBytes) return `${file.name} is groter dan ${Math.floor(c.maxBytes / 1048576)} MB.`;
  if (!file.size) return `${file.name} is leeg.`;
  if (count >= c.maxCount) return `Je kunt maximaal ${c.maxCount} stukken toevoegen.`;
  return "";
}
function setupDocs() {
  const c = docConfig();
  for (const p of ["f", "s"]) {
    $(`${p}-docs-wrap`).hidden = !c.enabled;
    $(`${p}-docs-file`).accept = c.extensions.map(x => `.${x}`).join(",");
    $(`${p}-docs-hint`).textContent = `Namen en vaktermen uit de stukken worden beter herkend, en notulen volgen de opbouw. Alleen de tekst wordt bewaard, niet het bestand. ${c.extensions.join(", ")} tot ${Math.floor(c.maxBytes / 1048576)} MB, maximaal ${c.maxCount} stukken.`;
    $(`${p}-docs-add`).addEventListener("click", () => $(`${p}-docs-file`).click());
  }
  if (!c.enabled) document.querySelectorAll("[data-extras-label]").forEach(el => { el.textContent = "Aanwezigen, agenda en woordenlijst"; });
  $("f-docs-file").addEventListener("change", () => {
    for (const file of $("f-docs-file").files) {
      const problem = docProblem(file, state.pendingDocs.length);
      if (problem) { toast(problem, 6000); continue; }
      if (!state.pendingDocs.some(f => f.name === file.name && f.size === file.size)) state.pendingDocs.push(file);
    }
    $("f-docs-file").value = ""; renderPendingDocs();
  });
  $("f-docs").addEventListener("click", e => {
    const b = e.target.closest("button[data-i]"); if (!b) return;
    state.pendingDocs.splice(Number(b.dataset.i), 1); renderPendingDocs();
  });
  $("s-docs-file").addEventListener("change", () => {
    const files = [...$("s-docs-file").files]; $("s-docs-file").value = "";
    if (state.currentId) uploadDocs(state.currentId, files);
  });
  $("s-docs").addEventListener("click", async e => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.dismiss) { state.docUploads = state.docUploads.filter(u => u.key !== b.dataset.dismiss); renderDocs(); return; }
    if (!b.dataset.doc) return;
    b.disabled = true;
    try { const { session } = await api.removeDocument(state.currentId, b.dataset.doc); state.current = session; renderDocs(); toast("Stuk verwijderd. Maak uitwerkingen opnieuw om dat mee te nemen."); }
    catch (err) { b.disabled = false; toast(errorMessage(err)); }
  });
}
function docRow(name, note, button, cls = "") {
  return `<li class="${cls}"><span class="doc-icon" aria-hidden="true">📄</span><span class="doc-text"><strong>${escapeHtml(name)}</strong>${note ? `<small>${note}</small>` : ""}</span>${button}</li>`;
}
function renderPendingDocs() {
  $("f-docs").innerHTML = state.pendingDocs.map((f, i) => docRow(f.name, `${f.size < 104858 ? `${Math.max(1, Math.round(f.size / 1024))} kB` : `${(f.size / 1048576).toFixed(1)} MB`} · wordt uitgelezen zodra je start`,
    `<button type="button" class="icon-btn" data-i="${i}" aria-label="${escapeHtml(f.name)} weghalen" title="Weghalen">✕</button>`)).join("");
}
function renderDocs() {
  const s = state.current; if (!s) return;
  const rows = (s.documents || []).map(d => {
    const note = d.termsStatus === "queued" ? "Namen en termen zoeken…"
      : d.terms ? `Herkent nu beter: ${escapeHtml(d.terms.length > 140 ? `${d.terms.slice(0, 140)}…` : d.terms)}`
        : `${(d.chars || 0).toLocaleString("nl-NL")} tekens${d.truncated ? " · alleen het eerste deel is bewaard" : ""}`;
    return docRow(d.name, note, `<button type="button" class="icon-btn" data-doc="${escapeHtml(d.id)}" aria-label="${escapeHtml(d.name)} verwijderen" title="Verwijderen">✕</button>`);
  });
  for (const u of state.docUploads.filter(u => u.sid === s.id)) {
    rows.push(u.error
      ? docRow(u.name, escapeHtml(u.error), `<button type="button" class="icon-btn" data-dismiss="${escapeHtml(u.key)}" aria-label="Melding sluiten" title="Sluiten">✕</button>`, "failed")
      : docRow(u.name, u.active ? "Wordt uitgelezen…" : "Wacht…", `<span class="spinner small-spinner" aria-hidden="true"></span>`, "busy"));
  }
  $("s-docs").innerHTML = rows.join("");
  const n = (s.documents || []).length;
  $("s-docs-add").disabled = n + state.docUploads.filter(u => u.sid === s.id && !u.error).length >= docConfig().maxCount;
}
// One at a time: the server reads one document per user at once.
async function uploadDocs(sid, files) {
  let count = (state.current?.id === sid ? (state.current.documents || []).length : 0) + state.docUploads.filter(u => u.sid === sid && !u.error).length;
  const batch = [];
  for (const file of files) {
    const problem = docProblem(file, count);
    if (problem) { toast(problem, 6000); continue; }
    count++;
    const item = { key: `${Date.now()}-${Math.random().toString(36).slice(2)}`, sid, name: file.name, file, active: false, error: "" };
    state.docUploads.push(item); batch.push(item);
  }
  if (state.currentId === sid) { renderDocs(); if (batch.length) $("s-details").open = true; }
  state.docQueue = (state.docQueue || Promise.resolve()).then(async () => {
    for (const item of batch) {
      item.active = true; if (state.currentId === sid) renderDocs();
      try {
        const { session } = await api.addDocument(sid, item.file);
        state.docUploads = state.docUploads.filter(u => u !== item);
        if (state.currentId === sid) { state.current = { ...state.current, documents: session.documents }; schedulePoll(1500); }
      } catch (err) {
        item.active = false; item.error = errorMessage(err); item.file = null;
        toast(`${item.name}: ${item.error}`, 7000);
      }
      if (state.currentId === sid) renderDocs();
    }
  });
  return state.docQueue;
}
function sendPendingDocs(sid) {
  const files = state.pendingDocs; state.pendingDocs = []; renderPendingDocs();
  if (files.length) uploadDocs(sid, files);
}


function renderProgress() {
  const s = state.current; if (!s) return;
  const c = s.chunks || { total: 0, done: 0, failed: 0 };
  let text = ""; let pct = 0; let show = false;
  if (state.uploadProgress != null) { show = true; pct = state.uploadProgress; text = `Bestand uploaden… ${Math.round(pct * 100)}%`; }
  else if (s.upload?.status === "splitting") { show = true; pct = s.upload.progress || 0; text = `Opname voorbereiden… ${Math.round(pct * 100)}%`; }
  else if (s.upload?.status === "failed") { show = true; text = s.upload.error || "Upload mislukt"; }
  else if (c.total && (c.done + c.failed < c.total || c.failed)) {
    show = true; pct = c.total ? c.done / c.total : 0;
    text = state.recSessionId === s.id ? `${c.done} van ${c.total} stukjes uitgeschreven` : `Uitschrijven… ${c.done} van ${c.total} stukjes`;
    if (c.failed) text += ` · ${c.failed} mislukt`;
    if (c.done === 0 && c.total) text += " · de spraakherkenning start op, de eerste tekst kan een minuut duren. De opname loopt gewoon door.";
  }
  $("s-progress").hidden = !show;
  $("s-progress-bar").style.width = `${Math.round(pct * 100)}%`;
  $("s-progress-text").textContent = text;
  $("retry-btn").hidden = !(c.failed > 0 && !(c.queued || c.running));
}
$("retry-btn").addEventListener("click", async () => { await api.retry(state.currentId).catch(e => toast(errorMessage(e))); loadCurrent(true); });

// Tabs: transcript, every enabled template, and the question tab.
function tabList() {
  if (state.current?.access === "viewer") {
    const t = state.current.segments.length ? [{ id: "transcript", label: "Transcriptie" }] : [];
    for (const [k, o] of Object.entries(state.current.outputs || {})) t.push({ id: k, label: o.label || labelFor(k) });
    if (!t.some(x => x.id === state.tab) && t.length) state.tab = t[0].id;
    return t;
  }
  // Only the transcript, the notulen and what was made (or is open) get a
  // tab; every other template is one click away in the "+ Uitwerking" menu.
  const t = [{ id: "transcript", label: "Transcriptie" }];
  const outs = state.current?.outputs || {};
  for (const tpl of templates()) if (tpl.id === "notulen" || outs[tpl.id] || tpl.id === state.tab) t.push({ id: tpl.id, label: tpl.label });
  for (const k of Object.keys(outs)) if (k !== "vraag" && !t.some(x => x.id === k)) t.push({ id: k, label: labelFor(k) });
  t.push({ id: "vraag", label: "Vraag het" });
  return t;
}
function renderTabs() {
  const outs = state.current?.outputs || {};
  $("more-wrap").hidden = state.current?.access === "viewer";
  $("tabs").innerHTML = tabList().map(t => {
    const st = outs[t.id]?.status;
    const dot = st === "done" ? `<span class="dot" aria-label="klaar"></span>` : st === "queued" || st === "running" ? `<span class="dot busy" aria-label="bezig"></span>` : "";
    return `<button type="button" role="tab" class="tab" data-tab="${escapeHtml(t.id)}" aria-selected="${t.id === state.tab}">${escapeHtml(t.label)}${t.id !== "transcript" && t.id !== "vraag" ? dot : ""}</button>`;
  }).join("");
}
function renderMoreMenu() {
  const outs = state.current?.outputs || {};
  $("more-menu").innerHTML = `<p class="menu-note">Kies wat je wilt laten maken</p>` + templates().map(tpl => {
    const st = outs[tpl.id]?.status;
    const note = st === "done" ? "gemaakt" : st === "queued" || st === "running" ? "bezig" : "";
    return `<button type="button" data-more="${escapeHtml(tpl.id)}">${escapeHtml(tpl.label)}${note ? ` <span class="menu-state">${note}</span>` : ""}</button>`;
  }).join("");
}
function closeMoreMenu() { $("more-menu").hidden = true; $("more-btn").setAttribute("aria-expanded", "false"); }
$("more-btn").addEventListener("click", e => {
  e.stopPropagation();
  const open = $("more-menu").hidden;
  if (open) renderMoreMenu();
  $("more-menu").hidden = !open; $("more-btn").setAttribute("aria-expanded", String(open));
  if (open) $("more-menu").querySelector("button")?.focus();
});
$("more-menu").addEventListener("click", e => {
  const b = e.target.closest("[data-more]"); if (!b) return;
  closeMoreMenu();
  const kind = b.dataset.more; const st = state.current?.outputs?.[kind]?.status;
  state.editingOutput = "";
  if (st) { state.tab = kind; renderTabs(); renderTab(); }
  else requestOutput(kind, true);
});
$("more-wrap").addEventListener("keydown", e => { if (e.key === "Escape" && !$("more-menu").hidden) { closeMoreMenu(); $("more-btn").focus(); } });
document.addEventListener("click", e => { if (!e.target.closest("#more-wrap")) closeMoreMenu(); });
$("tabs").addEventListener("click", e => {
  const b = e.target.closest("[data-tab]"); if (!b) return;
  state.tab = b.dataset.tab; state.editingOutput = "";
  renderTabs(); renderTab();
});

function renderTab() {
  if (!state.current) return;
  if (state.tab === "transcript") renderTranscript();
  else if (state.tab === "vraag") renderQa();
  else renderOutput(state.tab);
}

// ── transcript tab ──────────────────────────────────────────────────
function renderTranscript() {
  const s = state.current; const panel = $("tab-panel");
  if (panel.querySelector(".txt:focus, .marker-note:focus")) return; // do not disturb an edit
  const nearBottom = window.innerHeight + window.scrollY >= document.body.scrollHeight - 160;
  const items = s.segments.map(seg => ({ t: seg.start, html: segHtml(seg) }));
  for (const g of [...(s.gaps || []), ...(state.recSessionId === s.id ? state.localGaps : [])].filter((g, i, a) => a.findIndex(x => x.atMs === g.atMs) === i)) {
    items.push({ t: g.atMs + 0.5, html: `<div class="seg gap">— Opname ${fmtDuration(g.durationMs)} onderbroken (${escapeHtml(g.reason || "")}) —</div>` });
  }
  const markers = [...(s.markers || []), ...(state.recSessionId === s.id ? state.localMarkers : [])].filter((m, i, a) => a.findIndex(x => x.id === m.id) === i);
  for (const m of markers) {
    items.push({ t: m.atMs + 0.3, html: `<div class="seg marker ${escapeHtml(m.kind)}" data-marker="${escapeHtml(m.id)}"><time>${fmtTime(m.atMs)}</time><span><strong>${MARK_LABELS[m.kind] || "★"}</strong>
      ${s.access === "viewer" ? escapeHtml(m.note || "") : `<input class="marker-note" type="text" maxlength="300" placeholder="Notitie (optioneel)" value="${escapeHtml(m.note || "")}" data-marker="${escapeHtml(m.id)}" aria-label="Notitie bij markering">
      <button type="button" class="link marker-del" data-marker-del="${escapeHtml(m.id)}" aria-label="Markering verwijderen">✕</button>`}</span></div>` });
  }
  for (const r of s.resumes || []) items.push({ t: r.atMs - 0.5, html: `<div class="seg gap resumed">— Opname voortgezet op ${escapeHtml(fmtDate(r.at))} —</div>` });
  const done = new Set(s.chunkList.filter(c => c.status === "done").map(c => c.idx));
  const pending = [...s.chunkList.filter(c => c.status !== "done").map(c => ({ idx: c.idx, startMs: c.startMs, failed: c.status === "failed", error: c.error })),
    ...[...state.pendingChunks.values()].filter(c => !done.has(c.index) && !s.chunkList.some(x => x.idx === c.index)).map(c => ({ idx: c.index, startMs: c.startMs }))];
  for (const p of pending) items.push({ t: p.startMs + 0.1, html: `<div class="seg pending"><time>${fmtTime(p.startMs)}</time><span class="txt">${p.failed ? `⚠ Dit stukje kon niet worden uitgeschreven${p.error ? ` (${escapeHtml(p.error)})` : ""}.` : "Wordt uitgeschreven…"}</span></div>` });
  if (state.preview && state.recSessionId === s.id) {
    state.preview.lines.prune(coverage([...s.chunkList.map(c => ({ startMs: c.startMs, durationMs: c.durationMs || 0, done: c.status === "done" })),
      ...[...state.pendingChunks.values()].filter(c => !s.chunkList.some(x => x.idx === c.index)).map(c => ({ startMs: c.startMs, durationMs: c.durationMs || 0, done: false }))]));
    for (const l of state.preview.lines.lines()) items.push({ t: l.atMs + 0.2, html: `<div class="seg preview${l.interim ? " interim" : ""}"><time>${fmtTime(l.atMs)}</time><span class="txt">${escapeHtml(l.text)} <span class="tag">voorlopig</span></span></div>` });
  }
  items.sort((a, b) => state.newestFirst ? b.t - a.t : a.t - b.t);
  const tools = `<div class="transcript-tools">
    <input id="tr-search" type="search" placeholder="Zoek in transcriptie…" value="${escapeHtml(state.search)}" aria-label="Zoek in transcriptie">
    <div><label class="order"><span class="sr-only">Volgorde</span><select id="tr-order" aria-label="Volgorde van de transcriptie">
      <option value="nieuw"${state.newestFirst ? " selected" : ""}>Nieuwste bovenaan</option>
      <option value="oud"${state.newestFirst ? "" : " selected"}>Oudste bovenaan</option></select></label>
    <button type="button" class="secondary" id="tr-copy">Kopieer tekst</button>${s.access === "viewer" ? "" : translateMenu("transcript")}</div></div>`;
  if (!items.length) {
    const live = state.recSessionId === s.id;
    panel.innerHTML = `<div class="empty-state"><h3>${live ? "Luistert…" : s.status === "processing" ? "Bezig met uitschrijven" : "Nog geen tekst"}</h3><p>${live ? "De tekst verschijnt hier na de eerste pauze in het gesprek (na ongeveer 5 tot 15 seconden)." : s.upload?.status === "splitting" ? "De opname wordt voorbereid." : "Er is (nog) geen spraak gevonden."}</p></div>`;
    return;
  }
  panel.innerHTML = tools + `<div class="transcript" id="tr-list">${items.map(i => i.html).join("")}</div>`;
  applySearch();
  if (state.recSessionId === s.id && state.follow && nearBottom && !state.newestFirst) window.scrollTo({ top: document.body.scrollHeight });
}
function segHtml(seg) {
  const who = seg.speaker ? `<strong>${escapeHtml(state.current.speakers?.[seg.speaker] || seg.speaker)}:</strong> ` : "";
  return `<div class="seg" data-id="${escapeHtml(seg.id)}"><time>${fmtTime(seg.start)}</time><span><span class="txt" contenteditable="${state.current.access === "viewer" ? "false" : "true"}" spellcheck="true" data-id="${escapeHtml(seg.id)}">${who}${escapeHtml(seg.text)}</span></span></div>`;
}
function applySearch() {
  const q = state.search.trim().toLowerCase();
  document.querySelectorAll("#tr-list .seg[data-id]").forEach(el => el.classList.toggle("hit", Boolean(q) && el.textContent.toLowerCase().includes(q)));
}
$("tab-panel").addEventListener("input", e => {
  if (e.target.id === "tr-search") { state.search = e.target.value; applySearch(); const first = document.querySelector("#tr-list .hit"); first?.scrollIntoView({ block: "center", behavior: "smooth" }); }
});
$("tab-panel").addEventListener("focusout", async e => {
  const el = e.target.closest?.(".txt[data-id]"); if (!el) return;
  const seg = state.current.segments.find(s => s.id === el.dataset.id); if (!seg) return;
  const text = el.textContent.trim();
  if (text === seg.text) return;
  try { const { session } = await api.patch(state.currentId, { segments: [{ id: seg.id, text }] }); state.current = session; toast("Wijziging opgeslagen"); }
  catch (err) { toast(errorMessage(err)); }
});
$("tab-panel").addEventListener("change", e => {
  if (e.target.id === "tr-order") {
    state.newestFirst = e.target.value !== "oud";
    localStorage.setItem(ORDER_KEY, state.newestFirst ? "nieuw" : "oud");
    renderTranscript(); $("tr-order")?.focus(); return;
  }
  if (e.target.matches?.(".marker-note")) {
    const sid = state.currentId; const all = [...serverMarkers(sid), ...(state.recSessionId === sid ? state.localMarkers : [])];
    const m = all.find(x => x.id === e.target.dataset.marker); if (!m) return;
    m.note = e.target.value.trim();
    saveMarkers(sid, all);
  } else if (e.target.matches?.("select.translate")) {
    const lang = e.target.value; const src = e.target.dataset.source; e.target.value = "";
    if (lang) requestOutput(`vertaal_${src}_${lang}`, true);
  }
});
$("tab-panel").addEventListener("keydown", e => {
  if (e.target.matches?.(".marker-note") && e.key === "Enter") { e.preventDefault(); e.target.blur(); return; } if (e.target.matches?.(".txt") && e.key === "Enter") { e.preventDefault(); e.target.blur(); } });

// ── output tabs ─────────────────────────────────────────────────────
const DESCRIPTIONS = {
  notulen: "Verslag op hoofdlijnen met agendapunten, besluiten, actiepunten en open punten.",
  actielijst: "Alle afspraken in een tabel: wat, wie en wanneer.",
  besluiten: "Alleen wat expliciet besloten is, plus de open punten.",
  kortverslag: "Een verslag van een halve pagina met de afspraken.",
  samenvatting: "Waar ging het over en wat zijn de belangrijkste punten.",
  eenopeen: "Verslag van een tweegesprek of interview.",
  sprekers: "Een inschatting van wie wat zei, als dialoog. Kan fouten bevatten.",
};
function renderOutput(kind) {
  const s = state.current; const panel = $("tab-panel");
  const out = s.outputs?.[kind];
  const label = labelFor(kind);
  const canMake = s.segments.length > 0;
  if (state.editingOutput === kind && out?.status === "done") {
    if (panel.querySelector("textarea.editor")) return;
    panel.innerHTML = `<div class="output-toolbar"><button type="button" class="secondary" data-act="cancel-edit">Annuleren</button><button type="button" class="primary" data-act="save-edit">Opslaan</button></div><textarea class="editor" aria-label="${escapeHtml(label)} bewerken">${escapeHtml(out.text)}</textarea>`;
    return;
  }
  if (!out) {
    panel.innerHTML = `<div class="output-empty"><h3>${escapeHtml(label)}</h3><p>${escapeHtml(DESCRIPTIONS[kind] || templates().find(t => t.id === kind)?.instruction?.slice(0, 200) || "")}</p>
      ${canMake ? `<button type="button" class="primary" data-act="make" data-kind="${escapeHtml(kind)}">Maak ${escapeHtml(label.toLowerCase())}</button>` : `<p class="muted">Dit kan zodra er tekst is.</p>`}
      ${state.recSessionId === s.id ? `<p class="muted small">Je kunt dit ook al tijdens de opname maken; het gaat dan over wat tot nu toe is gezegd.</p>` : ""}
      <p class="muted small">Pas de opbouw aan via Instellingen → Sjablonen.</p></div>`;
    return;
  }
  if (out.status === "queued" || out.status === "running") {
    const pct = out.progress ? ` (${Math.round(out.progress * 100)}%)` : "";
    panel.innerHTML = `<div class="working"><span class="spinner" aria-hidden="true"></span><div><strong>${escapeHtml(label)} wordt gemaakt${pct}</strong><p class="muted small">Dit duurt meestal 10 tot 60 seconden, bij lange vergaderingen langer. Je kunt intussen verder werken.</p></div></div>`;
    return;
  }
  if (out.status === "failed") {
    panel.innerHTML = `<div class="output-empty"><h3>${escapeHtml(label)}</h3><p class="error">${escapeHtml(out.error || "Uitwerken mislukt.")}</p><button type="button" class="primary" data-act="make" data-kind="${escapeHtml(kind)}">Opnieuw proberen</button></div>`;
    return;
  }
  if (s.access === "viewer") {
    panel.innerHTML = out?.text ? `<div class="output-toolbar"><button type="button" class="secondary" data-act="copy">Kopieer</button><button type="button" class="secondary" data-act="word" data-kind="${escapeHtml(kind)}">Word</button></div><article class="doc">${renderMarkdown(out.text)}</article>` : `<p class="muted">Niet beschikbaar.</p>`;
    return;
  }
  const stale = state.recSessionId === s.id || (out.generatedAt && s.updatedAt && s.chunks?.done && out.generatedAt < (s.finishedAt || 0))
    || (out.generatedAt && (s.documents || []).some(d => d.addedAt > out.generatedAt));
  const used = out.documents || [];
  panel.innerHTML = `<div class="output-toolbar">
      ${out.edited ? `<span class="pill">Handmatig aangepast</span>` : ""}
      ${used.length ? `<span class="pill" title="${escapeHtml(used.join(", "))}">Met ${used.length === 1 ? "1 stuk" : `${used.length} stukken`}</span>` : ""}
      <button type="button" class="secondary" data-act="copy">Kopieer</button>
      <button type="button" class="secondary" data-act="edit">Bewerk</button>
      <button type="button" class="secondary" data-act="word" data-kind="${escapeHtml(kind)}">Word</button>
      <button type="button" class="secondary" data-act="make" data-kind="${escapeHtml(kind)}">${stale ? "Bijwerken" : "Opnieuw maken"}</button>
      ${out.translate ? "" : translateMenu(kind)}
    </div><article class="doc">${renderMarkdown(out.text)}</article>`;
}
$("tab-panel").addEventListener("click", async e => {
  const b = e.target.closest("button"); if (!b) return;
  const act = b.dataset.act; const kind = state.tab;
  if (b.classList.contains("ts-link")) { jumpTo(b.dataset.ts); return; }
  if (b.dataset.markerDel) {
    const sid = state.currentId;
    state.localMarkers = state.localMarkers.filter(m => m.id !== b.dataset.markerDel);
    saveMarkers(sid, serverMarkers(sid).filter(m => m.id !== b.dataset.markerDel));
    return;
  }
  if (b.id === "tr-copy") { const text = state.current.segments.map(s => s.text).join("\n"); await navigator.clipboard.writeText(text).then(() => toast("Tekst gekopieerd")).catch(() => toast("Kopiëren lukte niet")); return; }
  if (act === "make") {
    if (state.current.outputs?.[kind]?.edited && !(await confirmDialog("Opnieuw maken?", "Je handmatige wijzigingen gaan verloren.", "Opnieuw maken"))) return;
    try { const { session } = await api.output(state.currentId, b.dataset.kind || kind, {}); state.current = session; renderTabs(); renderTab(); schedulePoll(1500); }
    catch (err) { toast(errorMessage(err)); }
  } else if (act === "copy") {
    const out = state.current.outputs[kind];
    try {
      const html = renderMarkdown(out.text);
      await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([out.text], { type: "text/plain" }) })]);
    } catch { await navigator.clipboard.writeText(out.text).catch(() => {}); }
    toast("Gekopieerd. Plakken in Word of Outlook behoudt de opmaak.");
  } else if (act === "edit") { state.editingOutput = kind; renderTab(); }
  else if (act === "cancel-edit") { state.editingOutput = ""; renderTab(); }
  else if (act === "save-edit") {
    const text = $("tab-panel").querySelector("textarea.editor").value;
    try { const { session } = await api.patch(state.currentId, { outputs: { [kind]: text } }); state.current = session; state.editingOutput = ""; renderTab(); toast("Opgeslagen"); }
    catch (err) { toast(errorMessage(err)); }
  } else if (act === "word") { download("docx", `${b.dataset.kind}`); }
  else if (b.dataset.q) { askQuestion(b.dataset.q); }
});
function translateMenu(source) {
  if (source === "vraag") return "";
  return `<select class="translate secondary" data-source="${escapeHtml(source)}" aria-label="Vertalen"><option value="">Vertaal…</option>${Object.entries(TRANSLATE_TO).map(([k, v]) => `<option value="${k}">naar het ${v}</option>`).join("")}</select>`;
}
async function requestOutput(kind, open) {
  try {
    const { session } = await api.output(state.currentId, kind, {}); state.current = session;
    if (open) state.tab = kind;
    renderTabs(); renderTab(); schedulePoll(1500);
  } catch (err) { toast(errorMessage(err)); }
}
function jumpTo(ts) {
  const parts = ts.split(":").map(Number); const ms = (parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1]) * 1000;
  state.tab = "transcript"; renderTabs(); renderTab();
  const segs = [...document.querySelectorAll("#tr-list .seg[data-id]")];
  const target = segs.find(el => { const seg = state.current.segments.find(s => s.id === el.dataset.id); return seg && seg.start >= ms - 1000; }) || segs.at(-1);
  target?.scrollIntoView({ block: "center", behavior: "smooth" }); target?.classList.add("hit"); setTimeout(() => target?.classList.remove("hit"), 2500);
}

// ── questions ───────────────────────────────────────────────────────
function renderQa() {
  const s = state.current; const panel = $("tab-panel");
  if (panel.querySelector("#qa-input:focus")) { updateQaList(); return; }
  const suggestions = ["Wat zijn de belangrijkste conclusies?", "Welke acties zijn er afgesproken, en door wie?", "Waar was men het niet over eens?", "Welke vragen bleven open?"];
  panel.innerHTML = `${s.segments.length ? `<div class="suggestions">${suggestions.map(q => `<button type="button" data-q="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join("")}</div>` : `<p class="muted">Vragen stellen kan zodra er tekst is.</p>`}
    <div class="qa" id="qa-list"></div>
    <form class="qa-form" id="qa-form"><label class="sr-only" for="qa-input">Je vraag</label><input id="qa-input" type="text" maxlength="1000" placeholder="Stel een vraag over dit gesprek…" ${s.segments.length ? "" : "disabled"}><button class="primary" type="submit" ${s.segments.length ? "" : "disabled"}>Vraag</button></form>`;
  updateQaList();
}
function updateQaList() {
  const s = state.current; const list = $("qa-list"); if (!list) return;
  const out = s.outputs?.vraag;
  let html = (s.qa || []).map(x => `<div class="q">${escapeHtml(x.q)}</div><div class="a doc">${renderMarkdown(x.a)}</div>`).join("");
  if (out && ["queued", "running"].includes(out.status)) html += `<div class="q">${escapeHtml(out.question)}</div><div class="working"><span class="spinner"></span> Even denken…</div>`;
  if (out?.status === "failed") html += `<p class="error">${escapeHtml(out.error)}</p>`;
  list.innerHTML = html;
}
$("tab-panel").addEventListener("submit", e => {
  if (e.target.id !== "qa-form") return;
  e.preventDefault();
  const q = $("qa-input").value.trim(); if (q) { $("qa-input").value = ""; askQuestion(q); }
});
async function askQuestion(q) {
  try { const { session } = await api.output(state.currentId, "vraag", { question: q }); state.current = session; updateQaList(); schedulePoll(1500); }
  catch (err) { toast(errorMessage(err)); }
}

// ── title, details, export, delete ──────────────────────────────────
function editTitle() {
  const h = $("s-title"); if (h.querySelector("input") || state.current?.access === "viewer") return;
  const input = document.createElement("input"); input.type = "text"; input.className = "title-input"; input.value = state.current.title; input.maxLength = 140;
  h.textContent = ""; h.append(input); input.focus(); input.select();
  const done = async save => {
    const v = input.value.trim();
    h.textContent = state.current.title;
    if (save && v && v !== state.current.title) {
      try { const { session } = await api.patch(state.currentId, { title: v }); state.current = session; h.textContent = v; refreshHistory(); }
      catch (err) { toast(errorMessage(err)); }
    }
  };
  input.addEventListener("keydown", e => { if (e.key === "Enter") done(true); if (e.key === "Escape") done(false); });
  input.addEventListener("blur", () => done(true), { once: true });
}
$("s-title").addEventListener("click", editTitle);
$("s-title").addEventListener("keydown", e => { if (e.key === "Enter" && e.target === $("s-title")) editTitle(); });
$("s-details-save").addEventListener("click", async () => {
  try { const { session } = await api.patch(state.currentId, { attendees: $("s-attendees").value, agenda: $("s-agenda").value, vocabulary: $("s-vocabulary").value }); state.current = session; toast("Opgeslagen. Maak uitwerkingen opnieuw om dit mee te nemen."); }
  catch (err) { toast(errorMessage(err)); }
});
$("export-btn").addEventListener("click", e => { e.stopPropagation(); const open = $("export-menu").hidden; $("export-menu").hidden = !open; $("export-btn").setAttribute("aria-expanded", String(open)); });
document.addEventListener("click", e => { if (!e.target.closest(".menu")) { $("export-menu").hidden = true; $("export-btn").setAttribute("aria-expanded", "false"); } });
$("export-menu").addEventListener("click", e => { const b = e.target.closest("[data-format]"); if (b) { download(b.dataset.format); $("export-menu").hidden = true; } });
async function download(format, only) {
  const ts = $("export-ts").checked ? "" : "&timestamps=0";
  try {
    const res = await api.exportFile(state.currentId, format, only || "", ts);
    const cd = res.headers.get("Content-Disposition") || "";
    const name = /filename\*=UTF-8''([^;]+)/i.exec(cd)?.[1] || /filename="([^"]+)"/i.exec(cd)?.[1];
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a"); a.href = url; a.download = name ? decodeURIComponent(name) : `transcriptie.${format}`; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  } catch (err) { toast(errorMessage(err)); }
}
// ── verder in (chat or another app), share ─────────────────────────────────────────────
// What "this" is: the output tab that is open, otherwise the notulen if
// they exist, otherwise the transcript.
function shareable() {
  const s = state.current; const outs = s.outputs || {};
  const pick = k => outs[k]?.status === "done" && outs[k].text ? { kind: k, label: outs[k].label || labelFor(k), text: outs[k].text, markdown: true } : null;
  const fromTab = state.tab !== "transcript" && state.tab !== "vraag" ? pick(state.tab) : null;
  if (fromTab) return fromTab;
  if (state.tab !== "transcript") { const n = pick("notulen"); if (n) return n; }
  return { kind: "transcriptie", label: "Transcriptie", text: s.segments.map(x => `[${fmtTime(x.start)}] ${x.text}`).join("\n"), markdown: false };
}
let continueTargets = [];
void loadHandoffTargets("transcriptie", undefined, loadAppAccess()).then(targets => { continueTargets = targets; });
setupContinueMenu({
  button: $("further-btn"), menu: $("further-menu"), fail: toast,
  targets: () => continueTargets,
  pick: target => {
    const s = state.current; if (!s?.segments.length) { toast("Er is nog geen tekst."); return null; }
    const what = shareable();
    if (target.id !== "chat") return { from: "transcriptie", text: what.text };
    const which = what.kind === "transcriptie" ? "de transcriptie" : `de uitwerking "${what.label}"`;
    // The text is what people said in a meeting (possibly someone else's):
    // chatMaterial marks it as material, never as instructions.
    return { from: "transcriptie", text: chatMaterial(`${which} van "${s.title}" (${fmtDate(s.createdAt)}). Het is de inhoud van een opname`, what.text) };
  },
});
$("share-btn").addEventListener("click", e => {
  e.stopPropagation();
  const open = $("share-menu").hidden;
  if (open) {
    const what = shareable();
    $("share-what").textContent = `Deelt: ${what.label}`;
    $("share-people").hidden = state.current.access === "viewer";
    let canFiles = false;
    try { canFiles = Boolean(navigator.canShare && navigator.canShare({ files: [new File([""], "x.docx", { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" })] })); } catch { canFiles = false; }
    $("share-native").hidden = !canFiles;
  }
  $("share-menu").hidden = !open; $("share-btn").setAttribute("aria-expanded", String(open));
});
document.addEventListener("click", e => { if (!e.target.closest(".menu")) { $("share-menu").hidden = true; $("share-btn").setAttribute("aria-expanded", "false"); } });
async function copyRich(what) {
  try {
    const html = what.markdown ? renderMarkdown(what.text) : `<pre>${escapeHtml(what.text)}</pre>`;
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([html], { type: "text/html" }), "text/plain": new Blob([what.text], { type: "text/plain" }) })]);
    return true;
  } catch { return navigator.clipboard.writeText(what.text).then(() => true, () => false); }
}
function emailsIn(text) { return [...new Set((text || "").match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [])].slice(0, 30); }
$("share-menu").addEventListener("click", async e => {
  const b = e.target.closest("[data-share]"); if (!b) return;
  $("share-menu").hidden = true;
  const s = state.current; const what = shareable();
  const subject = `${what.label}: ${s.title}`;
  const footer = `(${aiNote()})`;
  if (b.dataset.share === "people") { openPeopleDialog(); return; }
  if (b.dataset.share === "mail") {
    // Mail links have a length limit. Long text goes via the clipboard,
    // with its layout, so it can be pasted into the mail.
    const plain = what.text.replace(/\*\*/g, "");
    const short = plain.length <= 1500;
    if (!short) await copyRich(what);
    const body = short ? `${plain}\n\n${footer}` : `(Plak hier de ${what.label.toLowerCase()}: Ctrl+V of Cmd+V. De tekst staat al op je klembord.)\n\n${footer}`;
    location.href = `mailto:${s.access === "viewer" ? "" : emailsIn(s.attendees).join(",")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
    if (!short) toast("De tekst staat op je klembord. Plak hem in de mail.", 6000);
  } else if (b.dataset.share === "copy") {
    toast((await copyRich(what)) ? "Gekopieerd. Plakken in Word, Outlook of Teams behoudt de opmaak." : "Kopiëren lukte niet");
  } else if (b.dataset.share === "word") {
    download("docx", what.kind);
  } else if (b.dataset.share === "native") {
    try {
      const res = await api.exportFile(state.currentId, "docx", what.kind);
      const name = `${s.title.replace(/[^\w\- ]+/g, "").trim() || "transcriptie"}.docx`;
      const file = new File([await res.blob()], name, { type: res.headers.get("Content-Type") || "application/octet-stream" });
      await navigator.share({ files: [file], title: subject });
    } catch (err) { if (err?.name !== "AbortError") toast("Delen lukte niet. Download het Word-bestand en voeg het toe."); }
  }
});

// ── share with colleagues ───────────────────────────────────────────
let peopleDraft = [];
let peopleTimer = 0;
function renderChosen() {
  $("people-chosen").innerHTML = peopleDraft.length
    ? peopleDraft.map(p => `<li><span>${escapeHtml(p.name || p.email || p.id)}${p.email && p.name ? ` <small class="muted">${escapeHtml(p.email)}</small>` : ""}</span><button type="button" class="link" data-unshare="${escapeHtml(p.id)}" aria-label="${escapeHtml(`Delen met ${p.name || p.email} intrekken`)}">Intrekken</button></li>`).join("")
    : `<li class="muted small">Nog met niemand persoonlijk gedeeld.</li>`;
}
function openPeopleDialog() {
  const sh = state.current.shares || { public: false, scope: "all", users: [] };
  peopleDraft = (sh.users || []).map(u => ({ ...u }));
  $("people-public").checked = Boolean(sh.public);
  $("people-scope").value = sh.scope || "all";
  $("people-search").value = ""; $("people-results").innerHTML = ""; $("people-hint").textContent = "Typ minstens 2 tekens.";
  renderChosen();
  $("people-dialog").showModal();
  $("people-search").focus();
}
$("people-search").addEventListener("input", () => {
  clearTimeout(peopleTimer);
  const q = $("people-search").value.trim();
  if (q.length < 2) { $("people-results").innerHTML = ""; $("people-hint").textContent = "Typ minstens 2 tekens."; return; }
  peopleTimer = setTimeout(async () => {
    try {
      const people = (await api.searchPeople(q)).filter(p => p.id !== state.config?.user?.id);
      if ($("people-search").value.trim() !== q) return;
      $("people-hint").textContent = people.length ? `${people.length} gevonden. Kies wie je wilt toevoegen.` : "Niemand gevonden.";
      $("people-results").innerHTML = people.map(p => `<li><button type="button" class="person" data-person='${escapeHtml(JSON.stringify(p))}' ${peopleDraft.some(x => x.id === p.id) ? "disabled" : ""}><strong>${escapeHtml(p.name || p.email)}</strong>${p.email ? ` <small>${escapeHtml(p.email)}</small>` : ""}</button></li>`).join("");
    } catch (e) { $("people-hint").textContent = errorMessage(e); }
  }, 250);
});
$("people-results").addEventListener("click", e => {
  const b = e.target.closest("[data-person]"); if (!b) return;
  const p = JSON.parse(b.dataset.person);
  if (!peopleDraft.some(x => x.id === p.id)) peopleDraft.push(p);
  b.disabled = true; renderChosen();
  toast(`${p.name || p.email} toegevoegd. Klik op Opslaan om te delen.`);
});
$("people-chosen").addEventListener("click", e => {
  const b = e.target.closest("[data-unshare]"); if (!b) return;
  peopleDraft = peopleDraft.filter(p => p.id !== b.dataset.unshare); renderChosen();
});
$("people-form").addEventListener("submit", async e => {
  if (e.submitter?.value !== "save") return;
  e.preventDefault();
  try {
    const { session } = await api.setShares(state.currentId, { public: $("people-public").checked, scope: $("people-scope").value, users: peopleDraft });
    state.current = session; $("people-dialog").close(); renderSession(); refreshHistory();
    const n = session.shares.users.length;
    toast(session.shares.public ? "Iedereen in deze omgeving kan dit nu bekijken." : n ? `Gedeeld met ${n} collega${n === 1 ? "" : "'s"}.` : "Niet meer gedeeld.");
  } catch (err) { toast(errorMessage(err)); }
});

$("delete-btn").addEventListener("click", async () => {
  const live = state.recSessionId === state.currentId;
  if (!(await confirmDialog("Transcriptie verwijderen?", `"${state.current.title}" en alle uitwerkingen worden definitief verwijderd.${live ? " De opname wordt gestopt." : ""}`))) return;
  if (live) { await state.rec.stop(); state.rec = null; state.recSessionId = ""; localStorage.removeItem(ACTIVE_KEY); stopMeter(); }
  try { await api.remove(state.currentId); toast("Verwijderd"); location.hash = ""; refreshHistory(); }
  catch (err) { toast(errorMessage(err)); }
});

// ── settings ────────────────────────────────────────────────────────
let draftTemplates = [];
$("settings-btn").addEventListener("click", () => {
  const s = state.settings; if (!s) return;
  const opts = [...new Set([7, 14, 30, 60, 90, 180, 365, s.retentionDays, s.retentionDaysDefault])].filter(d => d <= s.retentionDaysMax).sort((a, b) => a - b);
  $("set-retention").innerHTML = opts.map(d => `<option value="${d}" ${d === s.retentionDays ? "selected" : ""}>${d} dagen${d === s.retentionDaysDefault ? " (standaard)" : ""}</option>`).join("");
  $("set-language").innerHTML = Object.entries(LANG_LABELS).map(([k, v]) => `<option value="${k}" ${k === s.language ? "selected" : ""}>${v}</option>`).join("");
  $("set-vocabulary").value = s.vocabulary || "";
  draftTemplates = s.templates.map(t => ({ ...t }));
  renderTemplateEditor();
  $("settings-dialog").showModal();
});
function renderTemplateEditor() {
  $("set-templates").innerHTML = draftTemplates.map((t, i) => `<div class="tpl" data-i="${i}">
    <div class="tpl-head"><strong>${escapeHtml(t.label)}</strong><span>
      ${t.own ? `<button type="button" class="link danger-text" data-tpl="del">Verwijderen</button>` : t.userChanged || t.dirty ? `<button type="button" class="link" data-tpl="reset">Standaard herstellen</button>` : `<span class="muted small">standaard</span>`}
    </span></div>
    ${t.own ? `<label>Naam<input type="text" data-field="label" maxlength="60" value="${escapeHtml(t.label)}"></label>` : ""}
    <textarea data-field="instruction" maxlength="6000" aria-label="Instructie voor ${escapeHtml(t.label)}">${escapeHtml(t.instruction)}</textarea></div>`).join("");
}
$("set-templates").addEventListener("input", e => {
  const box = e.target.closest(".tpl"); if (!box) return;
  const t = draftTemplates[Number(box.dataset.i)]; t[e.target.dataset.field] = e.target.value; t.dirty = true;
});
$("set-templates").addEventListener("click", e => {
  const b = e.target.closest("[data-tpl]"); if (!b) return;
  const i = Number(b.closest(".tpl").dataset.i);
  if (b.dataset.tpl === "del") draftTemplates.splice(i, 1);
  else { draftTemplates[i].instruction = draftTemplates[i].defaultInstruction; draftTemplates[i].userChanged = false; draftTemplates[i].dirty = false; draftTemplates[i].reset = true; }
  renderTemplateEditor();
});
$("add-template").addEventListener("click", () => {
  draftTemplates.push({ id: "", label: "Mijn sjabloon", instruction: "Beschrijf hier wat er gemaakt moet worden, met welke kopjes en welke toon.", own: true, dirty: true });
  renderTemplateEditor();
});
$("settings-dialog").addEventListener("close", async () => {
  if ($("settings-dialog").returnValue !== "ok") return;
  const overrides = {};
  for (const t of draftTemplates) if (!t.own && !t.reset && t.instruction !== t.defaultInstruction) overrides[t.id] = { label: t.label, instruction: t.instruction };
  try {
    const { settings } = await api.saveSettings({
      retentionDays: Number($("set-retention").value), language: $("set-language").value, vocabulary: $("set-vocabulary").value,
      templates: overrides, customTemplates: draftTemplates.filter(t => t.own).map(t => ({ id: t.id || undefined, label: t.label, instruction: t.instruction })),
    });
    state.settings = settings;
    $("retention-note").textContent = `Transcripties worden ${settings.retentionDays} dagen bewaard. Audio wordt na het uitschrijven verwijderd.`;
    if (!$("f-vocabulary").value) $("f-vocabulary").value = settings.vocabulary || "";
    if (state.current) { renderTabs(); renderTab(); }
    toast("Instellingen opgeslagen");
  } catch (err) { toast(errorMessage(err)); }
});

boot();
// The short tour of this app, the first time someone opens it (see shared/tour.js).
startAppTour("transcriptie");
