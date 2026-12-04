// Flow builder: the four fixed steps, each with its texts, role, substeps and documents; plus the rules and prompts for all steps.
import * as api from "../api.js";
import { h, icon, card, field, bound, reveal } from "../dom.js";
import { flowList } from "../components/flow-list.js";
import { toggle } from "../components/toggle.js";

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
  const text = (obj, key, rows, hint) => field(LABELS[key], bound(obj, key, { multiline: true, rows, onInput: markDirty }), hint);

  const notice = h(
    "p",
    { class: "notice notice-info" },
    icon("info", 14),
    "Titel, beschrijving, deelstappen, documenten, instructies, regels en prompts gaan bij Deploy naar de pagina en de assistent. " +
      "De vier stappen zelf staan vast (SiS 4.0).",
  );

  const list = flowList({
    steps,
    expandedId: store.ui.stepId,
    onToggle: (id) => {
      store.ui.stepId = id;
      render();
      if (id) reveal(stepEl(steps.findIndex((s) => s.id === id)));
    },
    renderEditor: (step) => stepEditor(step, { store, markDirty, render }),
  });

  // One list for the whole flow, like rules.md on the agent side ({{rules}} in every step's prompt).
  const rules = card("Opmaakregels", text(flow, "rules", 6, "Eén regel per regel. Gelden voor elke stap."));

  // Named after the prompt files the defaults come from (agents/beleidskompas/prompts/); the label is only text.
  const prompts = card(
    "Prompts",
    text(flow, "report_prompt", 10, "Prompt voor het stapresultaat; standaard uit prompts/report-prompt.md. Plaatshouders: {{role}} {{substeps}} {{rules}} {{substep_format}}."),
    text(flow, "conversation_prompt", 10, "Prompt voor de gewone gespreksbeurten in een stap; standaard uit prompts/conversation-prompt.md."),
    text(flow, "orchestrator_prompt", 6, "De instructie van de orchestrator, de agent die elk bericht ontvangt en de agent van een stap aanroept; standaard uit prompts/orchestrator-prompt.md. Plaatshouder: {{steps}}."),
    text(flow, "report_disclaimer", 2, "Staat onder elk stapresultaat."),
  );

  // The factsheet of a substep is made of its report, with these three texts.
  const factsheet = card(
    "Factsheet",
    text(flow, "factsheet_prompt", 10, "Prompt waarmee van het rapport van een deelstap de factsheet wordt gemaakt; standaard uit prompts/factsheet-prompt.md. Plaatshouders: {{guidelines}} {{example}}."),
    text(flow, "factsheet_guidelines", 6, "Richtlijnen voor de factsheet; komen op de plaats van {{guidelines}}."),
    text(flow, "factsheet_example", 14, "Een voorbeeld van een complete factsheet; komt op de plaats van {{example}}."),
  );

  return { content: h("div", { class: "stack" }, notice, rules, prompts, factsheet, list) };
}

const LABELS = {
  rules: "Regels voor alle stappen",
  report_prompt: "Report prompt",
  conversation_prompt: "Conversation prompt",
  orchestrator_prompt: "Orchestrator prompt",
  report_disclaimer: "Disclaimer onder stapresultaat",
  factsheet_prompt: "Factsheet prompt",
  factsheet_guidelines: "Richtlijnen",
  factsheet_example: "Voorbeeld-factsheet",
};

function stepEditor(step, { store, markDirty, render }) {
  const docIds = api.stepDocumentIds(step);

  const texts = h(
    "div",
    { class: "stack-sm" },
    field("Titel", bound(step, "title", { onInput: markDirty })),
    field("Beschrijving", bound(step, "description", { multiline: true, rows: 2, onInput: markDirty }), "Getoond in het overzicht en de uitleg van de stap op de Beleidskompas-pagina."),
    field("Instructies", bound(step, "prompt", { multiline: true, rows: 6, onInput: markDirty }), "De rol van het model voor deze stap."),
  );

  const docList = h(
    "div",
    { class: "doc-checks" },
    store.documents.length
      ? store.documents.map((d) =>
          toggle({
            form: "check",
            checked: docIds.has(d.id),
            label: d.filename,
            onChange: (v) => {
              if (v) docIds.add(d.id);
              else docIds.delete(d.id);
              step.document_ids = [...docIds];
              markDirty();
            },
          }),
        )
      : h("p", { class: "muted" }, "Nog geen documenten in de Documentenbibliotheek."),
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

  // Not shown: the step id (fixed, stap1..stap4).
  return h(
    "div",
    { class: "stack" },
    texts,
    card(
      "Documenten",
      h("p", { class: "field-hint" }, "De assistent van deze stap zoekt in de aangevinkte documenten."),
      docList,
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
