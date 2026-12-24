// Flow builder: the steps, each with its texts, role, substeps, documents and tools; plus the rules and prompts for all steps.
import * as api from "../api.js";
import { h, icon, card, field, bound, reveal, askText } from "../dom.js";
import { flowList } from "../components/flow-list.js";
import { toggle } from "../components/toggle.js";
import { substepChoice } from "../components/substep-choice.js";

// The names of a substep's search levels 1 to 5. What each level tells the agent is SEARCH_LEVELS in
// agents/beleidskompas/step-agent.js; a substep without a level is level 2.
const SEARCH_LEVELS = ["Algemeen", "Standaard", "Hoofdpunten", "Meeste uitspraken", "Elke zin"];

// The step's <li> in the rendered list (index in store.flow.steps).
const stepEl = (idx) => document.querySelectorAll(".flow-list > .flow-step")[idx];

// A substep is looked up by its id, and its position in the step can change. So a new
// substep gets a random code that says nothing about its position, like sub_k3x9q2m7.
export function newSubstepId() {
  return `sub_${randomCode()}`;
}

// Not crypto.randomUUID: that only works over HTTPS or on localhost.
function randomCode() {
  const characters = "abcdefghijklmnopqrstuvwxyz0123456789";
  const randomNumbers = crypto.getRandomValues(new Uint8Array(8));
  let code = "";
  for (const number of randomNumbers) code += characters[number % characters.length];
  return code;
}

export function renderFlow({ store, render, markDirty }) {
  const steps = store.flow.steps;
  const flow = store.flow;
  // Not from app.js: importing it starts the admin page, which breaks the unit tests.
  const tpl = store.templates.find((t) => t.id === store.templateId);
  const version = tpl.versions.find((v) => v.id === store.versionId) || tpl.versions[0];
  const text = (obj, key, rows, hint) => field(LABELS[key], bound(obj, key, { multiline: true, rows, onInput: markDirty }), hint);

  const notice = h(
    "p",
    { class: "notice notice-info" },
    icon("info", 14),
    `Je bewerkt v${version.version} (${version.id === tpl.live_version_id ? "live" : "niet live"}) van ${tpl.name}. Opslaan maakt v${tpl.versions[0].version + 1}, die pas live gaat via “Deploy live”.`,
  );

  const changed = () => { markDirty(); render(); };
  const list = flowList({
    steps,
    expandedId: store.ui.stepId,
    onToggle: (id) => {
      store.ui.stepId = id;
      render();
      if (id) reveal(stepEl(steps.findIndex((s) => s.id === id)));
    },
    onMove: (idx, delta) => {
      const [step] = steps.splice(idx, 1);
      steps.splice(idx + delta, 0, step);
      changed();
      reveal(stepEl(idx + delta));
    },
    onRemove: async (idx) => {
      if ((await askText({ title: `Stap “${steps[idx].title || `Stap ${idx + 1}`}” verwijderen?`, message: "De stap en al zijn deelstappen worden verwijderd.", confirm: "Verwijderen" })) === null) return;
      steps.splice(idx, 1);
      changed();
    },
    // Adds a new step at the end and opens it. A random id, like a new substep.
    onAdd: () => {
      const id = `step_${randomCode()}`;
      steps.push({ id, title: "", description: "", info: "", prompt: "", tools: ["document_search"], substeps: [] });
      store.ui.stepId = id;
      changed();
      const el = stepEl(steps.length - 1);
      reveal(el);
      el?.querySelector(".flow-editor input")?.focus({ preventScroll: true });
    },
    renderEditor: (step) => stepEditor(step, { store, markDirty, render }),
  });

  // One list for the whole flow ({{rules}} in every step's prompt).
  const rules = card("Opmaakregels", text(flow, "rules", 6, "Eén regel per regel. Gelden voor elke stap."));

  const prompts = card(
    "Prompts",
    text(flow, "report_prompt", 10, "Prompt voor het stapresultaat. Plaatshouders: {{role}} {{substeps}} {{rules}} {{substep_format}}."),
    text(flow, "conversation_prompt", 10, "Prompt voor de gewone gespreksbeurten in een stap."),
    text(flow, "orchestrator_prompt", 6, "De instructie van de orchestrator, de agent die elk bericht ontvangt en de agent van een stap aanroept. Plaatshouder: {{steps}}."),
    text(flow, "report_disclaimer", 2, "Staat onder elk stapresultaat."),
  );

  // The texts the factsheet of a step is made with, from the reports of its substeps.
  const factsheet = card(
    "Factsheet",
    text(flow, "factsheet_prompt", 6, "De opdracht voor het model dat van de uitwerkingen van de deelstappen van een stap de factsheet maakt."),
    text(flow, "factsheet_example", 10, "Een voorbeeld van een factsheet. Het model neemt hier de toon en het detailniveau van over, niet de opbouw."),
    text(flow, "factsheet_guidelines", 6, "Eén regel per regel. Gelden voor elke factsheet."),
  );

  return { notice, content: h("div", { class: "stack" }, rules, prompts, factsheet, list) };
}

const LABELS = {
  rules: "Regels voor alle stappen",
  report_prompt: "Report prompt",
  conversation_prompt: "Conversation prompt",
  orchestrator_prompt: "Orchestrator prompt",
  factsheet_prompt: "Factsheet prompt",
  factsheet_example: "Voorbeeld factsheet",
  factsheet_guidelines: "Richtlijnen",
  report_disclaimer: "Disclaimer onder stapresultaat",
};

function stepEditor(step, { store, markDirty, render }) {
  const docIds = api.stepDocumentIds(step);
  const toolKeys = new Set(step.tools || []);
  // A deleted document shows, grayed, only while the step still ticks it.
  const docs = store.documents.filter((d) => d.available || docIds.has(d.id));

  const texts = h(
    "div",
    { class: "stack-sm" },
    field("Titel", bound(step, "title", { onInput: markDirty })),
    field("Beschrijving", bound(step, "description", { multiline: true, rows: 2, onInput: markDirty }), "Getoond in het overzicht en de uitleg van de stap op de Beleidskompas-pagina."),
    field("Toelichting", bound(step, "info", { multiline: true, rows: 6, onInput: markDirty }), "Getoond achter de infoknop van de stap op de Beleidskompas-pagina. Ondersteunt markdown: koppen (##), vet (**tekst**) en lijsten (- of 1.)."),
    field("Instructies", bound(step, "prompt", { multiline: true, rows: 6, onInput: markDirty }), "De rol van het model voor deze stap."),
  );

  const docList = h(
    "div",
    { class: "doc-checks" },
    docs.length
      ? docs.map((d) =>
          toggle({
            form: "check",
            checked: docIds.has(d.id),
            label: d.available ? d.filename : h("span", { class: "muted" }, `${d.filename} (verwijderd)`),
            onChange: (v) => {
              if (v) docIds.add(d.id);
              else docIds.delete(d.id);
              step.document_ids = [...docIds];
              // A document that is new for the step is on for every substep.
              if (v) for (const sub of step.substeps || []) sub.document_ids?.push(d.id);
              markDirty();
              render();
            },
          }),
        )
      : h("p", { class: "muted" }, "Nog geen documenten in de Documentenbibliotheek."),
  );

  const toolList = h(
    "div",
    { class: "doc-checks" },
    store.state.tools.map((tool) =>
      toggle({
        form: "check",
        checked: toolKeys.has(tool.key),
        label: tool.name,
        onChange: (v) => {
          if (v) toolKeys.add(tool.key);
          else toolKeys.delete(tool.key);
          step.tools = [...toolKeys];
          // A tool that is new for the step is on for every substep that has a choice of its own.
          if (v) for (const sub of step.substeps || []) sub.tools?.push(tool.key);
          markDirty();
          render();
        },
      }),
    ),
  );

  const moveSub = (i, delta) => {
    const [sub] = step.substeps.splice(i, 1);
    step.substeps.splice(i + delta, 0, sub);
    markDirty();
    render();
  };
  const substeps = h(
    "div",
    { class: "substeps" },
    (step.substeps || []).map((sub, i) =>
      h(
        "div",
        { class: "substep" },
        // Same label rule as stepFromTemplate in agents/beleidskompas/template.js.
        h("span", { class: "substep-id" }, `${store.flow.steps.indexOf(step) + 1}.${i + 1}`),
        h(
          "div",
          { class: "stack-sm" },
          field("Titel", bound(sub, "title", { onInput: markDirty })),
          field("Instructies", bound(sub, "prompt", { multiline: true, rows: 3, onInput: markDirty })),
          field("Vereiste antwoordstructuur", bound(sub, "answer_format", { multiline: true, rows: 3, onInput: markDirty })),
          h(
            "label",
            { class: "search-level" },
            "Zoekintensiteit",
            h("input", {
              type: "range", min: 1, max: 5, step: 1, value: sub.search_level ?? 2,
              onInput: (e) => {
                sub.search_level = Number(e.target.value);
                e.target.nextSibling.textContent = SEARCH_LEVELS[sub.search_level - 1];
                markDirty();
              },
            }),
            h("span", {}, SEARCH_LEVELS[(sub.search_level ?? 2) - 1]),
          ),
          h(
            "div",
            { class: "substep-choices" },
            substepChoice({ sub, key: "document_ids", label: "Documenten", items: docs.filter((d) => d.available && docIds.has(d.id)).map((d) => ({ id: d.id, name: d.filename })), onChange: markDirty }),
            substepChoice({ sub, key: "tools", label: "Tools", items: store.state.tools.filter((tool) => toolKeys.has(tool.key)).map((tool) => ({ id: tool.key, name: tool.name })), onChange: markDirty }),
          ),
        ),
        h(
          "div",
          { class: "stack-sm" },
          h("button", { class: "icon-btn", "aria-label": "Substap omhoog", disabled: i === 0, onClick: () => moveSub(i, -1) }, icon("up", 18)),
          h("button", { class: "icon-btn", "aria-label": "Substap omlaag", disabled: i === step.substeps.length - 1, onClick: () => moveSub(i, 1) }, icon("down", 18)),
          h("button", { class: "icon-btn is-danger", "aria-label": "Substap verwijderen", onClick: () => { step.substeps.splice(i, 1); markDirty(); render(); } }, icon("trash", 18)),
        ),
      ),
    ),
    h(
      "button",
      {
        class: "btn btn-small btn-secondary",
        onClick: () => {
          step.substeps = [...(step.substeps || []), { id: newSubstepId(), title: "", prompt: "", answer_format: "" }];
          markDirty();
          render();
          const row = document.querySelector(".flow-step.is-open .substep:last-of-type");
          reveal(row);
          row?.querySelector("input")?.focus({ preventScroll: true });
        },
      },
      icon("plus", 14),
      "Substap toevoegen",
    ),
  );

  // Not shown: the step id.
  return h(
    "div",
    { class: "stack" },
    texts,
    card(
      "Documenten",
      h("p", { class: "field-hint" }, "De assistent van deze stap zoekt in de aangevinkte documenten."),
      docList,
    ),
    card(
      "Tools",
      h("p", { class: "field-hint" }, "De assistent van deze stap gebruikt alleen de aangevinkte tools."),
      toolList,
    ),
    card("Substappen", substeps),
    h(
      "div",
      { class: "flow-editor-foot" },
      // Edits are already in the working copy; this only closes the step. The server gets them with "Opslaan als nieuwe versie".
      h(
        "button",
        {
          class: "btn btn-primary",
          title: "Bewaart de stap in je wijzigingen; opslaan op de server doe je met “Opslaan als nieuwe versie”",
          onClick: () => {
            store.ui.stepId = null;
            render();
            reveal(stepEl(store.flow.steps.indexOf(step)));
          },
        },
        "Stap opslaan",
      ),
    ),
  );
}
