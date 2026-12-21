// Instrumentenkoffer: the template's instruments, which the Instrumentenkiezer scores and whose description the user reads,
// and the images those descriptions show.
import * as api from "../api.js";
import { h, icon, card, field, bound, toast, askText, formatBytes } from "../dom.js";
import { toggle } from "../components/toggle.js";
import { sectionTree, IMAGE_LIST } from "../components/instrument-sections.js";

// The words of a profile, as the scoring uses them, and how they show.
const REASONS = {
  marktfalen: "Marktfalen",
  publiek_goed_dienst: "Publiek goed of dienst",
  sociale_rechtvaardigheid: "Sociale rechtvaardigheid",
  externe_effecten: "Externe effecten",
  bescherming_burgers: "Bescherming burgers",
};
const ROLES = { faciliteren: "Faciliteren", stimuleren: "Stimuleren", regisseren: "Regisseren", reguleren: "Reguleren" };
const LEGAL_BASES = { wettelijk: "Wettelijk", bovenwettelijk: "Bovenwettelijk", beide: "Beide" };
const STAKEHOLDERS = { inwoners: "Inwoners", bedrijven_instellingen: "Bedrijven en instellingen", gemeenten_overheden: "Gemeenten en overheden" };

const notice = () =>
  h("p", { class: "notice notice-info" }, icon("info", 14), "Instrumenten en afbeeldingen horen bij het template, niet bij een versie. Wijzigingen gelden direct; er komt geen nieuwe versie.");

// Loads the selected template's instruments and images; an answer for a template that is no longer selected is dropped.
async function load(store) {
  const templateId = store.templateId;
  const lists = await Promise.all([api.listInstruments(templateId), api.listInstrumentImages(templateId)]);
  if (templateId === store.templateId) [store.instruments, store.instrumentImages] = lists;
}

async function refresh(store, render) {
  try {
    await load(store);
  } catch (err) {
    toast(`Vernieuwen mislukt: ${err.message}`, "error");
  }
  render();
}

export function renderInstruments(ctx) {
  const { store, render } = ctx;
  if (!store.instruments) {
    load(store)
      .then(() => { store.instrumentsError = null; render(); })
      .catch((err) => { store.instruments = []; store.instrumentImages = []; store.instrumentsError = err.message; render(); });
    return { content: h("p", { class: "muted" }, "Instrumenten laden…") };
  }
  return store.ui.instrument ? instrumentEditor(ctx) : instrumentList(ctx);
}

function instrumentList({ store, render }) {
  const instruments = store.instruments;
  const templateId = store.templateId;

  const open = async (id) => {
    try {
      store.ui.instrument = await api.getInstrument(id);
      render();
    } catch (err) {
      toast(`Openen mislukt: ${err.message}`, "error");
    }
  };

  // The new order shows at once and is saved at once.
  const moveTo = async (i, delta) => {
    instruments.splice(i + delta, 0, ...instruments.splice(i, 1));
    render();
    try {
      await api.orderInstruments(templateId, instruments.map((ins) => ins.id));
    } catch (err) {
      toast(`Volgorde opslaan mislukt: ${err.message}`, "error");
      await refresh(store, render);
    }
  };

  const remove = async (ins) => {
    if ((await askText({ title: "Instrument verwijderen?", message: `Weet je zeker dat je “${ins.name}” wilt verwijderen? De beschrijving gaat mee.`, confirm: "Verwijderen" })) === null) return;
    try {
      await api.deleteInstrument(ins.id);
      toast(`Instrument “${ins.name}” verwijderd.`, "success");
    } catch (err) {
      toast(`Verwijderen mislukt: ${err.message}`, "error");
    }
    await refresh(store, render);
  };

  const libraryInput = h("input", { type: "file", hidden: true, accept: ".json,application/json" });
  libraryInput.addEventListener("change", async () => {
    const file = libraryInput.files?.[0];
    libraryInput.value = "";
    if (!file) return;
    let library;
    try {
      library = JSON.parse(await file.text());
    } catch (err) {
      toast(`“${file.name}” is geen geldige JSON: ${err.message}`, "error");
      return;
    }
    try {
      const { added, replaced, missing_images: missing = [] } = await api.importInstruments(templateId, library);
      const todo = missing.length ? ` Nog te uploaden afbeeldingen: ${missing.join(", ")}.` : "";
      toast(`Bibliotheek geïmporteerd: ${added} toegevoegd, ${replaced} vervangen.${todo}`, missing.length ? "warning" : "success");
    } catch (err) {
      toast(`Importeren mislukt: ${err.message}`, "error");
    }
    await refresh(store, render);
  });

  const controls = [
    h("button", { class: "btn btn-secondary", title: "Een JSON-bestand met { instruments: [...] }; een instrument met dezelfde sleutel wordt vervangen", onClick: () => libraryInput.click() }, icon("upload", 14), "Bibliotheek uploaden"),
    libraryInput,
    h("button", { class: "btn btn-primary", onClick: () => { store.ui.instrument = newInstrument(); render(); } }, icon("plus", 14), "Instrument toevoegen"),
  ];

  const list = instruments.length
    ? h(
        "table",
        { class: "table" },
        h("thead", {}, h("tr", {}, h("th", {}, "Naam"), h("th", {}, "Categorie"), h("th", {}, "Sleutel"), h("th", {}, "Beschrijving"), h("th", {}))),
        h(
          "tbody",
          {},
          instruments.map((ins, i) =>
            h(
              "tr",
              {},
              h("td", {}, h("button", { class: "ins-name", title: "Bewerken", onClick: () => open(ins.id) }, ins.name)),
              h("td", {}, ins.category),
              h("td", {}, h("code", {}, ins.instrument_id)),
              h("td", {}, ins.has_description ? "Ja" : h("span", { class: "muted" }, "Nee")),
              h(
                "td",
                {},
                h(
                  "div",
                  { class: "ins-tools" },
                  h("button", { class: "icon-btn", title: "Omhoog", "aria-label": "Instrument omhoog", disabled: i === 0, onClick: () => moveTo(i, -1) }, icon("up", 16)),
                  h("button", { class: "icon-btn", title: "Omlaag", "aria-label": "Instrument omlaag", disabled: i === instruments.length - 1, onClick: () => moveTo(i, 1) }, icon("down", 16)),
                  h("button", { class: "icon-btn is-danger", title: "Verwijderen", "aria-label": "Instrument verwijderen", onClick: () => remove(ins) }, icon("trash", 16)),
                ),
              ),
            ),
          ),
        ),
      )
    : h("p", { class: "empty" }, "Nog geen instrumenten. Upload een bibliotheek of voeg een instrument toe.");

  return {
    notice: notice(),
    controls,
    content: h(
      "div",
      { class: "stack" },
      store.instrumentsError ? h("p", { class: "notice notice-error" }, h("span", {}, `Laden mislukt: ${store.instrumentsError}`)) : null,
      card("Instrumenten", list),
      imagesCard({ store, render }),
    ),
  };
}

function imagesCard({ store, render }) {
  const images = store.instrumentImages;

  const uploadInput = h("input", { type: "file", multiple: true, hidden: true, accept: "image/png,image/jpeg,image/gif,image/webp" });
  uploadInput.addEventListener("change", async () => {
    try {
      const files = [...(uploadInput.files || [])];
      for (const file of files) await api.uploadInstrumentImage(store.templateId, file);
      if (files.length) toast("Afbeelding(en) geüpload", "success");
    } catch (err) {
      toast(`Uploaden mislukt: ${err.message}`, "error");
    } finally {
      uploadInput.value = "";
    }
    await refresh(store, render);
  });

  const remove = async (image) => {
    if ((await askText({ title: "Afbeelding verwijderen?", message: `Weet je zeker dat je “${image.filename}” wilt verwijderen?`, confirm: "Verwijderen" })) === null) return;
    try {
      await api.deleteInstrumentImage(image.id);
      toast(`Afbeelding “${image.filename}” verwijderd.`, "success");
    } catch (err) {
      toast(`Verwijderen mislukt: ${err.message}`, "error");
    }
    await refresh(store, render);
  };

  return card(
    "Afbeeldingen",
    h("p", { class: "field-hint" }, "Een beschrijving toont een afbeelding via de bestandsnaam. Een upload met dezelfde bestandsnaam vervangt de afbeelding."),
    images.length
      ? h(
          "table",
          { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}), h("th", {}, "Bestandsnaam"), h("th", {}, "Grootte"), h("th", {}))),
          h(
            "tbody",
            {},
            images.map((image) =>
              h(
                "tr",
                {},
                h("td", {}, h("img", { class: "ins-thumb", src: api.instrumentImageUrl(image.id), alt: image.filename, loading: "lazy" })),
                h("td", {}, image.filename),
                h("td", {}, formatBytes(image.size)),
                h("td", { class: "cell-right" }, h("button", { class: "icon-btn is-danger", title: "Verwijderen", "aria-label": "Afbeelding verwijderen", onClick: () => remove(image) }, icon("trash", 16))),
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "Nog geen afbeeldingen."),
    h("div", { class: "card-actions" }, h("button", { class: "btn btn-secondary", onClick: () => uploadInput.click() }, icon("upload", 14), "Afbeeldingen uploaden"), uploadInput),
  );
}

const newInstrument = () => ({
  instrument_id: "",
  name: "",
  category: "",
  profile: { intervention_reasons: {}, roles: [], stakeholders: [] },
  sections: [],
});

// A number from 0 to 100 bound to obj[key]; left empty, the key is missing, so the server names it.
function points(obj, key) {
  const el = h("input", { class: "input", type: "number", min: 0, max: 100 });
  el.value = obj[key] ?? "";
  el.addEventListener("input", () => {
    if (el.value === "") delete obj[key];
    else obj[key] = Number(el.value);
  });
  return el;
}

// One or more of options, kept in the order of options.
const checks = (obj, key, options) =>
  h(
    "div",
    { class: "check-row" },
    Object.entries(options).map(([value, label]) =>
      toggle({ form: "check", checked: obj[key].includes(value), label, onChange: (on) => { obj[key] = Object.keys(options).filter((o) => (o === value ? on : obj[key].includes(o))); } }),
    ),
  );

function instrumentEditor({ store, render }) {
  const ins = store.ui.instrument;
  const profile = ins.profile;

  const save = async () => {
    const { id, ...body } = ins;
    try {
      if (id) await api.updateInstrument(id, body);
      else await api.addInstrument(store.templateId, body);
    } catch (err) {
      toast(`Opslaan mislukt: ${err.message}`, "error");
      return;
    }
    toast(`Instrument “${ins.name}” opgeslagen.`, "success");
    store.ui.instrument = null;
    await refresh(store, render);
  };

  const legalBasis = h(
    "select",
    { class: "input", onChange: (e) => { if (e.target.value) profile.legal_basis = e.target.value; else delete profile.legal_basis; } },
    h("option", { value: "" }, "Kies…"),
    Object.entries(LEGAL_BASES).map(([value, label]) => h("option", { value, selected: value === profile.legal_basis }, label)),
  );

  const controls = [
    h("button", { class: "btn btn-secondary", onClick: () => { store.ui.instrument = null; render(); } }, "Annuleren"),
    h("button", { class: "btn btn-primary", onClick: save }, "Instrument opslaan"),
  ];

  return {
    notice: notice(),
    controls,
    content: h(
      "div",
      { class: "stack" },
      card(
        ins.id ? ins.name : "Nieuw instrument",
        h(
          "div",
          { class: "form-grid" },
          field("Naam", bound(ins, "name")),
          field("Sleutel", bound(ins, "instrument_id"), "Uniek binnen het template, bijv. subsidies."),
          field("Categorie", bound(ins, "category"), "Bijv. Financieel."),
        ),
      ),
      card(
        "Scoreprofiel",
        h("p", { class: "field-hint" }, "De Instrumentenkiezer vergelijkt een casus met dit profiel. Alle velden zijn verplicht."),
        h("span", { class: "field-label" }, "Redenen voor overheidsingrijpen (0–100)"),
        h("div", { class: "form-grid" }, Object.entries(REASONS).map(([key, label]) => field(label, points(profile.intervention_reasons, key)))),
        field("Rollen", checks(profile, "roles", ROLES)),
        h(
          "div",
          { class: "form-grid" },
          field("Sturing op doelrealisatie (0–100)", points(profile, "steering"), "0 is zeer passief, 100 zeer actief."),
          field("Wettelijke en provinciale kaders", legalBasis),
        ),
        field("Belanghebbenden", checks(profile, "stakeholders", STAKEHOLDERS)),
      ),
      card(
        "Beschrijving",
        h("p", { class: "field-hint" }, "Secties met een titel en een optioneel label (bijv. A), in de volgorde waarin de gebruiker ze leest. Een sectie bevat tekst, lijsten, tabellen, afbeeldingen en opmerkingen, en kan subsecties hebben. Zonder secties heeft het instrument geen beschrijving."),
        sectionTree({ sections: ins.sections, onChange: render }),
        h("datalist", { id: IMAGE_LIST }, store.instrumentImages.map((image) => h("option", { value: image.filename }))),
      ),
    ),
  };
}
