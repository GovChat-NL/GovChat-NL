// Beleidskompas admin UI: state, routing and the page frame (sidebar, toolbar, header).
import * as api from "./api.js";
import { h, toast, askText } from "./dom.js";
import { sidebar } from "./components/sidebar.js";
import { toolbar } from "./components/toolbar.js";
import { header } from "./components/header.js";
import { renderGeneral } from "./pages/general.js";
import { renderEditor } from "./pages/editor.js";
import { renderDocuments } from "./pages/documents.js";
import { renderFlow } from "./pages/flow.js";
import { renderInstruments } from "./pages/instruments.js";
import { kofferBody, kofferText } from "./koffer.js";
import { renderDeploy } from "./pages/deploy.js";
import { renderFeedback } from "./pages/feedback.js";

const ROUTES = {
  general: { title: "Algemeen", page: renderGeneral },
  editor: { title: "Editor", page: renderEditor, editor: true },
  // gated: only open once a template is selected in the Editor.
  "editor/documents": { title: "Documentenbibliotheek", page: renderDocuments, editor: true, gated: true },
  "editor/flow": { title: "Flow builder", page: renderFlow, editor: true, gated: true },
  "editor/instruments": { title: "Instrumentenkoffer", page: renderInstruments, editor: true, gated: true },
  deploy: { title: "Deploy live", page: renderDeploy },
  feedback: { title: "Feedback", page: renderFeedback },
};
const DEFAULT_ROUTE = "general";

export const store = {
  state: null, // server state: templates, live, settings, default_flow
  templates: [],
  templateId: null, // nothing selected until the admin picks a template in the Editor
  versionId: null, // selected version, the base of the next save; null means the newest
  flow: null, // working copy of the selected version; saved as a whole, always as a new version
  saved: null, // the selected version as text
  get dirty() {
    return (this.flow !== null && flowText() !== this.saved) || (this.kofferSaved !== null && kofferText(this) !== this.kofferSaved);
  },
  documents: [], // the documents of the library of the selected template
  instrumentImages: null,
  kofferInstruments: null,
  kofferImageIds: [],
  kofferSaved: null,
  answerFeedback: null,
  generalFeedback: null,
  ui: { docId: null, docQuery: "", docTag: "", stepId: null, instrument: null, insQuery: "", insCategory: "all", fbTemplate: "all", fbVersion: "all", fbPeriod: "30", fbCategory: "all", fbFrom: "", fbTo: "", depTemplate: null, depVersion: null },
};

// The working copy as text, compared with the saved version. "" and [] count as missing, as they mean the same,
// and the order of documents and tools is ignored. Except a substep's empty document_ids or tools: with [] it uses none, without it uses all.
const flowText = () => JSON.stringify(store.flow, function (k, v) {
  if ((k === "document_ids" || k === "tools") && v) return v.length || !("substeps" in this) ? [...v].sort() : undefined;
  return v?.length === 0 ? undefined : v;
});

const PART_LABELS = { title: "Titel", disclaimer: "Disclaimer", specialist_contact: "Contactgegevens", rules: "Opmaakregels",
  report_prompt: "Report prompt", conversation_prompt: "Conversation prompt", orchestrator_prompt: "Orchestrator prompt", factsheet_prompt: "Factsheet prompt", factsheet_example: "Voorbeeld factsheet", factsheet_guidelines: "Richtlijnen factsheet", report_disclaimer: "Disclaimer onder stapresultaat" };

// What differs from the saved version, short: the general fields, then the steps, matched by id and named by their number now.
function changedParts() {
  const [saved, now] = [JSON.parse(store.saved), JSON.parse(flowText())];
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const parts = Object.keys({ ...saved, ...now }).filter((k) => k !== "steps" && !same(saved[k], now[k])).map((k) => PART_LABELS[k] || k);
  const [oldSteps, newSteps] = [saved.steps || [], now.steps || []];
  const old = new Map(oldSteps.map((s) => [s.id, s]));
  const kept = new Set(newSteps.map((s) => s.id));
  const numbers = (test) => newSteps.flatMap((s, i) => (test(s) ? [i + 1] : []));
  const added = numbers((s) => !old.has(s.id));
  const edited = numbers((s) => old.has(s.id) && !same(old.get(s.id), s));
  if (added.length) parts.push(`Stap ${added.join(", ")} toegevoegd`);
  if (oldSteps.some((s) => !kept.has(s.id))) parts.push("Stappen verwijderd");
  // The order of the steps that are in both versions; adding or removing a step alone does not count.
  if (!same(oldSteps.map((s) => s.id).filter((id) => kept.has(id)), newSteps.map((s) => s.id).filter((id) => old.has(id)))) parts.push("Volgorde stappen gewijzigd");
  if (edited.length) parts.push(`Stap ${edited.join(", ")} gewijzigd`);
  if (store.kofferSaved && kofferText(store) !== store.kofferSaved) parts.push("Instrumentenkoffer gewijzigd");
  return parts.join(", ");
}
const dirtyText = () => (store.dirty ? `: ${changedParts()}` : "");

export const template = () => store.templates.find((t) => t.id === store.templateId) || null;

// Versions arrive newest first. Use their persisted version numbers.
export function versionLabel(tpl, versionId) {
  const version = tpl.versions.find((v) => v.id === versionId);
  return version ? `v${version.version}` : "onbekende versie";
}

export const newestVersion = (tpl) => tpl.versions[0];

// Dropdown options for a template's versions, newest first, with the live one marked.
export const versionOptions = (tpl) =>
  tpl.versions.map((v) => ({ value: v.id, label: `${versionLabel(tpl, v.id)}${v.id === tpl.live_version_id ? " (live)" : ""}` }));

// The version the editor works on: the selected one, else the newest, live or not.
export const selectedVersion = (tpl) => tpl.versions.find((v) => v.id === store.versionId) || newestVersion(tpl);

function flowOf(tpl) {
  return tpl ? structuredClone(selectedVersion(tpl)?.snapshot || store.state.default_flow) : null;
}

async function loadDocuments() {
  store.documents = store.templateId ? await api.listDocuments(store.templateId) : [];
}

export async function reload() {
  const { state } = await api.getState();
  store.state = state;
  store.templates = api.listTemplates(state);
  if (!store.templates.some((t) => t.id === store.templateId)) store.templateId = null;
  store.flow = flowOf(template());
  store.saved = flowText();
  store.answerFeedback = null;
  await loadDocuments();
}

export async function selectTemplate(id, versionId = null) {
  if (store.dirty && (await askText({ title: "Niet-opgeslagen wijzigingen", message: "Je wijzigingen gaan verloren als je wisselt.", confirm: "Toch wisselen" })) === null) return;
  store.templateId = id;
  store.versionId = versionId;
  store.flow = flowOf(template());
  store.saved = flowText();
  store.ui.stepId = null;
  store.ui.docId = null;
  store.ui.instrument = null;
  store.instrumentImages = null;
  store.kofferInstruments = null;
  store.kofferImageIds = [];
  store.kofferSaved = null;
  store.ui.docQuery = "";
  await loadDocuments();
  render();
}

export function markDirty() {
  const el = document.getElementById("dirty-flag");
  if (!el) return;
  el.hidden = !store.dirty;
  el.lastChild.textContent = dirtyText();
}

async function kofferForSave() {
  if (store.kofferSaved) return kofferBody(store);
  const tpl = template();
  const ver = selectedVersion(tpl);
  const [list, images] = await Promise.all([
    api.listInstruments(tpl.id, ver.id),
    api.listInstrumentImages(tpl.id, ver.id),
  ]);
  return { instruments: list.map((row) => ({ id: row.id })), image_ids: images.map((image) => image.id) };
}

async function saveVersion() {
  const tpl = template();
  const base = selectedVersion(tpl);
  const basedOn = base === newestVersion(tpl) ? "" : ` (op basis van ${versionLabel(tpl, base.id)})`;
  const note = await askText({ title: `Opslaan als v${newestVersion(tpl).version + 1} van ${tpl.name}${basedOn}`, label: "Wat is er veranderd? (optioneel)", placeholder: "Bijv. typfout in stap 2 hersteld", confirm: "Opslaan" });
  if (note === null) return;
  try {
    const koffer = await kofferForSave();
    const { version } = await api.saveVersion(tpl.id, store.flow, note, koffer);
    store.versionId = version.id;
    store.kofferInstruments = null;
    store.kofferSaved = null;
    await reload();
    // Same rules as deployVersion on the server; saving is still allowed.
    const steps = version.snapshot.steps || [];
    const problems = [
      [!steps.length, "deze versie heeft geen stappen en kan nog niet live"],
      [steps.some((s) => !s.substeps?.length), "deze versie heeft een stap zonder deelstappen en kan nog niet live"],
      [steps.some((s) => s.substeps?.some((sub) => !String(sub.prompt || "").trim())), "er zijn deelstappen zonder instructies; deze versie kan nog niet live"],
      [steps.some((s) => !String(s.prompt || "").trim()), "er zijn stappen zonder instructies; deze versie kan nog niet live"],
    ];
    const problem = problems.find(([found]) => found)?.[1] || "";
    toast(`Opgeslagen als ${versionLabel(template(), version.id)}. ${problem ? `Let op: ${problem}.` : "Live zetten doe je via Deploy live."}`, problem ? "warning" : "success");
    render();
  } catch (err) {
    toast(`Opslaan mislukt: ${err.message}`, "error");
  }
}

async function saveAsNewTemplate() {
  const base = template();
  const message = base && `Het nieuwe template begint met ${versionLabel(base, selectedVersion(base).id)} van ${base.name}${store.dirty ? ", inclusief je niet-opgeslagen wijzigingen" : ""}, en met een kopie van zijn Documentenbibliotheek.`;
  const name = await askText({ title: "Opslaan als nieuw template", message, label: "Naam van het nieuwe template", placeholder: "Bijv. SiS 4.0 – Mobiliteit", confirm: "Opslaan", required: true });
  if (!name) return;
  try {
    const koffer = await kofferForSave();
    const tpl = await api.saveAsNewTemplate(name, store.flow || store.state.default_flow, base?.id, koffer);
    await reload();
    await selectTemplate(tpl.id);
    toast(`Template “${tpl.name}” opgeslagen. Live zetten doe je via Deploy live.`, "success");
  } catch (err) {
    toast(`Aanmaken mislukt: ${err.message}`, "error");
  }
}

// ── Routing (hash routes, so the browser's back button works) ─────
const currentRoute = () => {
  const r = location.hash.replace(/^#\/?/, "");
  if (!ROUTES[r]) return DEFAULT_ROUTE;
  // A page that needs a template goes to the editor, where one is picked.
  if (ROUTES[r].gated && !template()) {
    history.replaceState(null, "", "#/editor");
    return "editor";
  }
  return r;
};

window.addEventListener("hashchange", render);

window.addEventListener("beforeunload", (e) => {
  if (store.dirty) e.preventDefault();
});

function crumbsFor(route) {
  const def = ROUTES[route];
  if (!def.editor) return [{ label: def.title, route }];
  const tpl = template();
  const crumbs = [{ label: "Editor", route: "editor" }, ...(tpl ? [{ label: tpl.name, route: "editor" }] : [])];
  if (route !== "editor") crumbs.push({ label: def.title, route });
  return crumbs;
}

export const dirtyFlag = () =>
  h("span", { id: "dirty-flag", class: "dirty-flag", hidden: !store.dirty }, " · niet-opgeslagen wijzigingen", h("span", { class: "dirty-parts" }, dirtyText()));

function subtitleFor(def) {
  if (!def.editor) return null;
  const tpl = template();
  return ["Template ", h("strong", {}, tpl.name), ` · ${versionStatus(tpl)}`, dirtyFlag()];
}

// "v3 geselecteerd (live)", or "v8 geselecteerd · v3 live" when the selected version is not the live one.
export function versionStatus(tpl) {
  const selected = `${versionLabel(tpl, selectedVersion(tpl).id)} geselecteerd`;
  if (selectedVersion(tpl).id === tpl.live_version_id) return `${selected} (live)`;
  return `${selected} · ${tpl.live_version_id ? `${versionLabel(tpl, tpl.live_version_id)} live` : "niet live"}`;
}

let lastRoute = null;

export function render() {
  const route = currentRoute();
  if (route !== lastRoute) Object.assign(store.ui, { depTemplate: null, depVersion: null }); // Deploy live starts from the Editor's selection.
  const def = ROUTES[route];
  document.title = `${def.title} - Beleidskompas Admin`;
  document.getElementById("sidebar").replaceChildren(...sidebar(route, { locked: !template() }));

  const tpl = template();
  const actions = def.editor && tpl
    ? [
        h("button", { class: "btn btn-primary", onClick: saveVersion }, "Opslaan als nieuwe versie"),
      ]
    : [];
  document.getElementById("toolbar").replaceChildren(
    ...toolbar({ crumbs: crumbsFor(route), actions }),
  );

  const { controls, content, subtitle, notice } = def.page({ store, render, markDirty, selectTemplate, saveAsNewTemplate, reload });
  const body = document.getElementById("body");
  // Only a new page starts at the top; a redraw of the same page keeps the scroll position.
  const scrollTop = route === lastRoute ? body.scrollTop : 0;
  body.replaceChildren(header({ title: def.title, subtitle: subtitle ?? subtitleFor(def), controls, notice }), content);
  body.scrollTop = scrollTop;
  lastRoute = route;
}

async function init() {
  try {
    await reload();
  } catch (err) {
    document.getElementById("body").replaceChildren(h("p", { class: "error" }, `Laden mislukt: ${err.message}`));
    return;
  }
  render();
}

init();
