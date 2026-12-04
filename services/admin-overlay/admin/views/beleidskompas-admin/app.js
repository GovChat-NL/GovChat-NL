// Beleidskompas admin UI: state, routing and the page frame (sidebar, toolbar, header).
import * as api from "./api.js";
import { h, icon, toast, askText } from "./dom.js";
import { sidebar } from "./components/sidebar.js";
import { toolbar } from "./components/toolbar.js";
import { header } from "./components/header.js";
import { dropdown } from "./components/dropdown.js";
import { renderGeneral } from "./pages/general.js";
import { renderEditor } from "./pages/editor.js";
import { renderDocuments } from "./pages/documents.js";
import { renderFlow } from "./pages/flow.js";
import { renderDeploy } from "./pages/deploy.js";
import { renderFeedback } from "./pages/feedback.js";

const ROUTES = {
  general: { title: "Algemeen", page: renderGeneral },
  editor: { title: "Editor", page: renderEditor, editor: true },
  // gated: only open once a template is selected in the Editor.
  "editor/documents": { title: "Documentenbibliotheek", page: renderDocuments, editor: true, gated: true },
  "editor/flow": { title: "Flow builder", page: renderFlow, editor: true, gated: true },
  deploy: { title: "Deploy", page: renderDeploy },
  feedback: { title: "Feedback", page: renderFeedback },
};
const DEFAULT_ROUTE = "general";

export const store = {
  state: null, // server state: templates, live, settings, default_flow
  templates: [],
  templateId: null, // nothing selected until the admin picks a template in the Editor
  versionId: null, // version the working copy starts from; null means the newest
  flow: null, // working copy of the chosen version; saved as a whole, always as a new version
  dirty: false,
  documents: [],
  answerFeedback: null,
  generalFeedback: null,
  ui: { docId: null, stepId: null, fbTemplate: "all", fbVersion: "all", fbPeriod: "30", fbCategory: "all", fbFrom: "", fbTo: "", depTemplate: null, depVersion: null },
};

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

// The version the admin edits: the one picked in the header, else the newest, live or not.
const baseVersion = (tpl) => tpl.versions.find((v) => v.id === store.versionId) || newestVersion(tpl);

function flowOf(tpl) {
  return tpl ? structuredClone(baseVersion(tpl)?.snapshot || store.state.default_flow) : null;
}

async function loadDocuments() {
  const tpl = template();
  store.documents = tpl ? await api.listDocuments() : [];
}

export async function reload() {
  const { state } = await api.getState();
  store.state = state;
  store.templates = api.listTemplates(state);
  if (!store.templates.some((t) => t.id === store.templateId)) store.templateId = null;
  store.flow = flowOf(template());
  store.dirty = false;
  store.answerFeedback = null;
  await loadDocuments();
}

export async function selectTemplate(id) {
  if (store.dirty && !confirm("Er zijn niet-opgeslagen wijzigingen. Toch wisselen van template?")) return;
  store.templateId = id;
  store.versionId = null;
  store.flow = flowOf(template());
  store.dirty = false;
  store.ui.stepId = null;
  store.ui.docId = null;
  await loadDocuments();
  render();
}

function selectVersion(id) {
  if (!store.dirty || confirm("Er zijn niet-opgeslagen wijzigingen. Toch wisselen van versie?")) {
    store.versionId = id;
    store.flow = flowOf(template());
    store.dirty = false;
  }
  render();
}

// Header dropdown of the Editor pages: which saved version to edit.
export const versionPicker = (tpl) =>
  dropdown({ label: "Versie", value: baseVersion(tpl).id, options: versionOptions(tpl), onChange: selectVersion });

export function markDirty() {
  store.dirty = true;
  const el = document.getElementById("dirty-flag");
  if (el) el.hidden = false;
  const save = document.getElementById("save-version");
  if (save) save.disabled = false;
}

async function saveVersion() {
  const tpl = template();
  const base = baseVersion(tpl);
  const basedOn = `op basis van ${versionLabel(tpl, base.id)}`;
  const note = await askText({ title: `Opslaan als nieuwe versie van ${tpl.name} (${basedOn})`, label: "Wat is er veranderd? (optioneel)", placeholder: "Bijv. typfout in stap 2 hersteld", value: base === newestVersion(tpl) ? "" : `Op basis van ${versionLabel(tpl, base.id)}`, confirm: "Opslaan" });
  if (note === null) return;
  try {
    const { version } = await api.saveVersion(tpl.id, store.flow, note);
    store.versionId = null; // continue on the new, newest version
    await reload();
    toast(`Opgeslagen als ${versionLabel(template(), version.id)}, ${basedOn}. Live zetten doe je via Deploy.`, "success");
    render();
  } catch (err) {
    toast(`Opslaan mislukt: ${err.message}`, "error");
  }
}

async function saveAsNewTemplate() {
  const name = await askText({ title: "Opslaan als nieuw template", label: "Naam van het nieuwe template", placeholder: "Bijv. SiS 4.0 – Mobiliteit", confirm: "Opslaan", required: true });
  if (!name) return;
  try {
    const tpl = await api.saveAsNewTemplate(name, store.flow || store.state.default_flow);
    await reload();
    await selectTemplate(tpl.id);
    toast(`Template “${name}” opgeslagen. Live zetten doe je via Deploy.`, "success");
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
  h("span", { id: "dirty-flag", class: "dirty-flag", hidden: !store.dirty }, " · niet-opgeslagen wijzigingen");

function subtitleFor(def) {
  if (!def.editor) return null;
  const tpl = template();
  return ["Template ", h("strong", {}, tpl.name), ` · ${versionStatus(tpl)} · `, versionPicker(tpl), dirtyFlag()];
}

// "v2 live", or "v3 nieuwste · v2 live" when the newest version is not deployed yet.
export function versionStatus(tpl) {
  const newest = newestVersion(tpl);
  const live = tpl.live_version_id ? `${versionLabel(tpl, tpl.live_version_id)} live` : "niet live";
  return newest.id === tpl.live_version_id ? live : `${versionLabel(tpl, newest.id)} nieuwste · ${live}`;
}

let lastRoute = null;

export function render() {
  const route = currentRoute();
  const def = ROUTES[route];
  document.title = `${def.title} - Beleidskompas Admin`;
  document.getElementById("sidebar").replaceChildren(...sidebar(route, { locked: !template() }));

  const tpl = template();
  const actions = def.editor && tpl
    ? [
        h("button", { class: "btn btn-secondary", onClick: saveAsNewTemplate }, icon("branch", 14), "Opslaan als nieuw template"),
        h("button", { id: "save-version", class: "btn btn-primary", disabled: !store.dirty, onClick: saveVersion }, "Opslaan als nieuwe versie"),
      ]
    : [];
  document.getElementById("toolbar").replaceChildren(
    ...toolbar({ crumbs: crumbsFor(route), actions }),
  );

  const { controls, content, subtitle } = def.page({ store, render, markDirty, selectTemplate, saveAsNewTemplate, reload });
  const body = document.getElementById("body");
  // Only a new page starts at the top; a redraw of the same page keeps the scroll position.
  const scrollTop = route === lastRoute ? body.scrollTop : 0;
  body.replaceChildren(header({ title: def.title, subtitle: subtitle ?? subtitleFor(def), controls }), content);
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
