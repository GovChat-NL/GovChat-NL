// Instrumentenkoffer: the template's instruments, which the Instrumentenkiezer scores and whose description the user reads,
// and the images those descriptions show.
import * as api from "../api.js";
import { selectedVersion, template } from "../app.js";
import { doubleName, instrumentFile, kofferOverview, kofferText, mergeImport, nameTaken, withImageIds } from "../koffer.js";
import { h, icon, card, field, bound, toast, askText, formatBytes } from "../dom.js";
import { toggle } from "../components/toggle.js";
import { dropdown } from "../components/dropdown.js";
import { sectionTree, IMAGE_LIST } from "../components/instrument-sections.js";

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

async function loadKoffer(store) {
  const tpl = template();
  if (!tpl) return;
  const ver = selectedVersion(tpl);
  const templateId = tpl.id;
  const versionId = ver.id;
  const [list, images, exportData] = await Promise.all([
    api.listInstruments(templateId, versionId),
    api.listInstrumentImages(templateId, versionId),
    fetch(api.instrumentsExportUrl(templateId, versionId), { credentials: "same-origin" }).then(async (r) => {
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
      return data;
    }),
  ]);
  if (store.templateId !== templateId || selectedVersion(template())?.id !== versionId) return;
  store.kofferInstruments = list.map((row, i) => ({ id: row.id, ...exportData.instruments[i] }));
  store.kofferImageIds = images.map((image) => image.id);
  store.instrumentImages = images;
  store.kofferSaved = kofferText(store);
  store.instruments = list;
}

async function refresh(store, render) {
  try {
    await loadKoffer(store);
    store.instrumentsError = null;
  } catch (err) {
    toast(`Vernieuwen mislukt: ${err.message}`, "error");
  }
  render();
}

export function renderInstruments(ctx) {
  const { store, render, markDirty } = ctx;
  if (!store.kofferInstruments) {
    loadKoffer(store)
      .then(() => { store.instrumentsError = null; render(); })
      .catch((err) => {
        store.kofferInstruments = [];
        store.kofferImageIds = [];
        store.instrumentImages = [];
        store.kofferSaved = kofferText(store);
        store.instruments = [];
        store.instrumentsError = err.message;
        render();
      });
    return { content: h("p", { class: "muted" }, "Instrumenten laden…") };
  }
  return store.ui.instrument ? instrumentEditor(ctx) : instrumentList({ ...ctx, markDirty });
}

function instrumentList({ store, render, markDirty }) {
  const tpl = template();
  const ver = selectedVersion(tpl);
  const templateId = store.templateId;
  const { pending, stable } = kofferOverview(store);

  const open = (id) => {
    const found = store.kofferInstruments.find((ins) => ins.id === id);
    store.ui.instrument = structuredClone(found || { id });
    render();
  };

  const openDraft = (ins) => {
    store.ui.instrument = structuredClone(ins);
    render();
  };

  const moveInList = (list, i, delta) => {
    list.splice(i + delta, 0, ...list.splice(i, 1));
    store.kofferInstruments = list;
    markDirty();
    render();
  };

  const remove = async (ins) => {
    if (ins._unsaved === "removed") return;
    const label = ins.name || ins.instrument_id || "dit instrument";
    if ((await askText({ title: "Instrument verwijderen?", message: `Weet je zeker dat je “${label}” uit deze versie wilt halen?`, confirm: "Verwijderen" })) === null) return;
    store.kofferInstruments = store.kofferInstruments.filter((row) => row.id !== ins.id && row !== ins);
    markDirty();
    render();
  };

  // Puts an unsaved change back to the saved state: a new instrument goes, a changed one returns as saved,
  // a removed one returns after the instrument that came before it in the saved list.
  const restore = (ins) => {
    const saved = JSON.parse(store.kofferSaved).instruments;
    const list = store.kofferInstruments;
    if (ins._unsaved === "new") list.splice(ins._at, 1);
    else if (ins._unsaved === "edited") list[ins._at] = structuredClone(saved.find((s) => s.id === ins.id));
    else {
      const k = saved.findIndex((s) => s.id === ins.id);
      const before = saved.slice(0, k).reverse().find((s) => list.some((row) => row.id === s.id));
      list.splice(before ? list.findIndex((row) => row.id === before.id) + 1 : 0, 0, structuredClone(saved[k]));
    }
    markDirty();
    render();
  };

  const importInput = h("input", { type: "file", hidden: true, accept: ".json,application/json" });
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (err) {
      toast(`“${file.name}” is geen geldige JSON: ${err.message}`, "error");
      return;
    }
    try {
      const instruments = await api.checkInstruments(parsed.instruments || []);
      const merged = mergeImport(store.kofferInstruments, instruments);
      const double = doubleName(merged.instruments);
      if (double) throw new Error(`er bestaat al een instrument met de naam "${double}".`);
      store.kofferInstruments = merged.instruments;
      const missing = missingImages(instruments, store.instrumentImages);
      toast(
        `Instrumentenkoffer geïmporteerd: ${merged.added} toegevoegd, ${merged.replaced} vervangen.${missing.length ? ` Nog te uploaden afbeeldingen: ${missing.join(", ")}.` : ""}`,
        missing.length ? "warning" : "success",
      );
      markDirty();
      render();
    } catch (err) {
      toast(`Importeren mislukt: ${err.message}`, "error");
    }
  });

  const controls = [
    h("a", { class: "btn btn-secondary", href: api.instrumentsExportUrl(templateId, ver.id), download: "instrumentenkoffer.json", title: "Exporteert de instrumentenkoffer als JSON-bestand, zonder de afbeeldingen" }, icon("download", 14), "Exporteren"),
    h("button", { class: "btn btn-secondary", title: "Importeert een instrumentenkoffer uit een JSON-bestand als niet-opgeslagen wijzigingen", onClick: () => importInput.click() }, icon("upload", 14), "Importeren"),
    importInput,
    h("button", { class: "btn btn-primary", onClick: () => { store.ui.instrument = newInstrument(); render(); } }, icon("plus", 14), "Instrument toevoegen"),
  ];

  const ui = store.ui;
  const categories = [...new Set(stable.map((ins) => ins.category).filter(Boolean))];
  if (!categories.includes(ui.insCategory)) ui.insCategory = "all";
  const search = h("input", { class: "input ins-search", type: "search", placeholder: "Zoek op naam…", "aria-label": "Zoek een instrument op naam" });
  search.value = ui.insQuery;
  search.addEventListener("input", () => { ui.insQuery = search.value; showRows(); });

  const filters = h(
    "div",
    { class: "filter-bar" },
    search,
    dropdown({
      label: "Categorie",
      value: ui.insCategory,
      options: [{ value: "all", label: "Alle categorieën" }, ...categories.map((c) => ({ value: c, label: c }))],
      onChange: (v) => { ui.insCategory = v; showRows(); },
    }),
  );

  const tbody = h("tbody");
  const shownList = h("div");
  const empty = h("p", { class: "empty" }, "Geen instrumenten voor deze filters.");

  function showRows() {
    const q = ui.insQuery.trim().toLowerCase();
    const filtered = Boolean(q) || ui.insCategory !== "all";
    const shown = stable.filter((ins) => ins.name.toLowerCase().includes(q) && (ui.insCategory === "all" || ins.category === ui.insCategory));
    const moveTitle = (title) => (filtered ? "Zet de filters uit om de volgorde te wijzigen" : title);
    const order = store.kofferInstruments;
    tbody.replaceChildren(
      ...shown.map((ins) => {
        const i = order.findIndex((row) => row.id === ins.id);
        return h(
          "tr",
          {},
          h("td", {}, h("button", { class: "ins-name", title: "Bewerken", onClick: () => open(ins.id) }, ins.name)),
          h("td", {}, ins.category),
          h("td", {}, ins.has_description ? "Ja" : h("span", { class: "muted" }, "Nee")),
          h(
            "td",
            {},
            h(
              "div",
              { class: "ins-tools" },
              h("button", { class: "icon-btn", title: moveTitle("Omhoog"), disabled: filtered || i <= 0, onClick: () => moveInList(order, i, -1) }, icon("up", 16)),
              h("button", { class: "icon-btn", title: moveTitle("Omlaag"), disabled: filtered || i >= order.length - 1, onClick: () => moveInList(order, i, 1) }, icon("down", 16)),
              h("button", { class: "icon-btn is-danger", title: "Verwijderen", onClick: () => remove(ins) }, icon("trash", 16)),
            ),
          ),
        );
      }),
    );
    shownList.replaceChildren(shown.length ? h("table", { class: "table" }, h("thead", {}, h("tr", {}, h("th", {}, "Naam"), h("th", {}, "Categorie"), h("th", {}, "Beschrijving"), h("th", {}))), tbody) : empty);
  }

  const pendingBlock = pending.length
    ? card(
        "Niet-opgeslagen wijzigingen",
        h(
          "table",
          { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Naam"), h("th", {}, "Categorie"), h("th", {}, "Status"), h("th", {}))),
          h(
            "tbody",
            {},
            pending.map((ins) =>
              h(
                "tr",
                {},
                h("td", {}, ins._unsaved === "removed" ? ins.name : h("button", { class: "ins-name", onClick: () => openDraft(ins) }, ins.name)),
                h("td", {}, ins.category || ""),
                h("td", {}, ins._unsaved === "new" ? "Nieuw" : ins._unsaved === "removed" ? "Verwijderd" : "Gewijzigd"),
                h(
                  "td",
                  {},
                  h(
                    "div",
                    { class: "ins-tools" },
                    ins._unsaved !== "removed" ? h("button", { class: "btn btn-small btn-secondary", onClick: () => openDraft(ins) }, "Bewerken") : null,
                    h("button", { class: "btn btn-small btn-secondary", onClick: () => restore(ins) }, "Terugzetten"),
                  ),
                ),
              ),
            ),
          ),
        ),
      )
    : null;

  const list = stable.length
    ? [filters, shownList]
    : h("p", { class: "empty" }, "Nog geen instrumenten. Importeer een instrumentenkoffer of voeg een instrument toe.");
  if (stable.length) showRows();

  return {
    controls,
    content: h(
      "div",
      { class: "stack" },
      store.instrumentsError ? h("p", { class: "notice notice-error" }, h("span", {}, `Laden mislukt: ${store.instrumentsError}`)) : null,
      pendingBlock,
      card("Instrumenten", list),
      imagesCard({ store, render, markDirty }),
    ),
  };
}

function imagesCard({ store, render, markDirty }) {
  const shown = store.instrumentImages.filter((image) => store.kofferImageIds.includes(image.id));

  const uploadInput = h("input", { type: "file", multiple: true, hidden: true, accept: "image/png,image/jpeg,image/gif,image/webp" });
  uploadInput.addEventListener("change", async () => {
    try {
      const files = [...(uploadInput.files || [])];
      for (const file of files) {
        const image = await api.uploadInstrumentImage(store.templateId, file);
        store.instrumentImages = [...store.instrumentImages.filter((i) => i.id !== image.id), image].sort((a, b) => a.filename.localeCompare(b.filename));
        if (!store.kofferImageIds.includes(image.id)) store.kofferImageIds.push(image.id);
      }
      if (files.length) {
        toast("Afbeelding(en) geüpload", "success");
        markDirty();
      }
    } catch (err) {
      toast(`Uploaden mislukt: ${err.message}`, "error");
    } finally {
      uploadInput.value = "";
    }
    render();
  });

  const unlink = async (image) => {
    if ((await askText({ title: "Afbeelding uit deze versie halen?", message: `“${image.filename}” blijft in de database maar hoort niet meer bij de volgende opslag van deze versie.`, confirm: "Uit versie halen" })) === null) return;
    store.kofferImageIds = store.kofferImageIds.filter((id) => id !== image.id);
    markDirty();
    render();
  };

  return card(
    "Afbeeldingen",
    h("p", { class: "field-hint" }, "Een beschrijving toont een afbeelding via de bestandsnaam. Een upload wordt direct opgeslagen en hoort bij deze versie zodra je opslaat als nieuwe versie."),
    shown.length
      ? h(
          "table",
          { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}), h("th", {}, "Bestandsnaam"), h("th", {}, "Grootte"), h("th", {}))),
          h(
            "tbody",
            {},
            shown.map((image) =>
              h(
                "tr",
                {},
                h("td", {}, h("img", { class: "ins-thumb", src: api.instrumentImageUrl(image.id), alt: image.filename, loading: "lazy" })),
                h("td", {}, image.filename),
                h("td", {}, formatBytes(image.size)),
                h("td", { class: "cell-right" }, h("button", { class: "icon-btn is-danger", title: "Uit versie halen", onClick: () => unlink(image) }, icon("trash", 16))),
              ),
            ),
          ),
        )
      : h("p", { class: "muted" }, "Nog geen afbeeldingen in deze versie."),
    h("div", { class: "card-actions" }, h("button", { class: "btn btn-secondary", onClick: () => uploadInput.click() }, icon("upload", 14), "Afbeeldingen uploaden"), uploadInput),
  );
}

const newInstrument = () => ({
  name: "",
  category: "",
  profile: { intervention_reasons: {}, roles: [], stakeholders: [] },
  sections: [],
});

function points(obj, key) {
  const el = h("input", { class: "input", type: "number", min: 0, max: 100 });
  el.value = obj[key] ?? "";
  el.addEventListener("input", () => {
    if (el.value === "") delete obj[key];
    else obj[key] = Number(el.value);
  });
  return el;
}

const checks = (obj, key, options) =>
  h(
    "div",
    { class: "check-row" },
    Object.entries(options).map(([value, label]) =>
      toggle({ form: "check", checked: obj[key].includes(value), label, onChange: (on) => { obj[key] = Object.keys(options).filter((o) => (o === value ? on : obj[key].includes(o))); } }),
    ),
  );

function imageFilenames(sections) {
  return sections.flatMap((section) => [
    ...section.pieces.filter((piece) => piece.type === "image").map((piece) => piece.file),
    ...imageFilenames(section.sections || []),
  ]);
}

// Image files the descriptions name that the working copy has no image for.
function missingImages(instruments, images) {
  const files = [...new Set(instruments.flatMap((ins) => imageFilenames(ins.sections || [])))];
  const have = new Set(images.map((i) => i.filename));
  return files.filter((f) => f && !have.has(f));
}

async function showVoorbeeld(ins, images) {
  const { instrumentDescriptionHTML } = await import("/beleidskompas-admin/overlay/apps/beleidskompas/format/instrument-description.js");
  const sections = withImageIds(ins.sections || [], images);
  const body = instrumentDescriptionHTML(sections, { imageHref: (id) => api.instrumentImageUrl(id) });
  const content = h("div", { class: "ins-preview-body is-rich" });
  content.innerHTML = body;
  const modal = h(
    "div",
    { class: "ins-preview-modal", onClick: (e) => { if (e.target === modal) modal.remove(); } },
    h(
      "div",
      { class: "ins-preview-dialog gc-bk-instrument", role: "dialog", "aria-modal": "true" },
      h("div", { class: "ins-preview-head" }, h("button", { class: "btn btn-small btn-secondary", onClick: () => modal.remove() }, "Sluiten")),
      content,
    ),
  );
  document.body.appendChild(modal);
}

function instrumentEditor({ store, render, markDirty }) {
  const ins = store.ui.instrument;
  const profile = ins.profile;

  // The place in the working copy of the instrument being edited: by its stored id, or, for one that is
  // not saved yet, by the place _at that the overview gave it. A new instrument has none.
  const at = ins.id ? store.kofferInstruments.findIndex((row) => row.id === ins.id) : ins._at ?? -1;
  const nameError = h("span", { class: "field-hint", style: "color: var(--red)" }, "Er bestaat al een instrument met deze naam.");
  const saveButton = h("button", { class: "btn btn-primary", onClick: () => save() }, "Wijziging overnemen");
  const checkName = () => {
    const taken = nameTaken(store.kofferInstruments, ins.name, at);
    nameError.hidden = !taken;
    saveButton.disabled = taken;
  };
  const nameInput = bound(ins, "name", { onInput: checkName });
  checkName();

  const save = async () => {
    try {
      const { id, template_id, ...body } = ins;
      const [checked] = await api.checkInstruments([body]);
      const merged = ins.id ? { ...checked, id: ins.id } : checked;
      if (at >= 0) store.kofferInstruments[at] = merged;
      else store.kofferInstruments.push(merged);
      toast(`Wijziging van “${merged.name}” overgenomen. Ze wordt bewaard met Opslaan als nieuwe versie.`, "success");
      store.ui.instrument = null;
      markDirty();
      render();
    } catch (err) {
      toast(`Overnemen mislukt: ${err.message}`, "error");
    }
  };

  const legalBasis = h(
    "select",
    { class: "input", onChange: (e) => { if (e.target.value) profile.legal_basis = e.target.value; else delete profile.legal_basis; } },
    h("option", { value: "" }, "Kies…"),
    Object.entries(LEGAL_BASES).map(([value, label]) => h("option", { value, selected: value === profile.legal_basis }, label)),
  );

  const exportFile = () => {
    const { filename, text } = instrumentFile(ins);
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const link = h("a", { href: url, download: filename });
    link.click();
    URL.revokeObjectURL(url);
  };

  // Replaces the content of this instrument with the one in the file; the working copy only changes with "Wijziging overnemen".
  const importInput = h("input", { type: "file", hidden: true, accept: ".json,application/json" });
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    importInput.value = "";
    if (!file) return;
    let parsed;
    try {
      parsed = JSON.parse(await file.text());
    } catch (err) {
      toast(`“${file.name}” is geen geldige JSON: ${err.message}`, "error");
      return;
    }
    if (!Array.isArray(parsed?.instruments) || parsed.instruments.length !== 1) {
      toast("Importeren mislukt: het bestand moet precies één instrument bevatten.", "error");
      return;
    }
    try {
      const [checked] = await api.checkInstruments(parsed.instruments);
      const { name, category, profile, sections } = checked;
      Object.assign(ins, { name, category, profile, sections });
      const missing = missingImages([checked], store.instrumentImages);
      toast(
        `Inhoud geladen. Ze wordt bewaard met “Wijziging overnemen”.${missing.length ? ` Nog te uploaden afbeeldingen: ${missing.join(", ")}.` : ""}`,
        missing.length ? "warning" : "success",
      );
      render();
    } catch (err) {
      toast(`Importeren mislukt: ${err.message}`, "error");
    }
  });

  const controls = [
    h("button", { class: "btn btn-secondary", title: "Exporteert dit instrument zoals het nu in de editor staat als JSON-bestand, zonder de afbeeldingen", onClick: exportFile }, icon("download", 14), "Exporteren"),
    h("button", { class: "btn btn-secondary", title: "Laadt de inhoud van een JSON-bestand met één instrument in deze editor", onClick: () => importInput.click() }, icon("upload", 14), "Importeren"),
    importInput,
    h("button", { class: "btn btn-secondary", onClick: () => { store.ui.instrument = null; render(); } }, "Annuleren"),
    saveButton,
  ];

  return {
    controls,
    content: h(
      "div",
      { class: "stack" },
      card(
        ins.id ? ins.name : "Nieuw instrument",
        h(
          "div",
          { class: "form-grid" },
          h("div", {}, field("Naam", nameInput), nameError),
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
        h("div", { class: "card-actions" }, h("button", {
          class: "btn btn-secondary",
          type: "button",
          onClick: () => showVoorbeeld(ins, store.instrumentImages).catch((err) => toast(`Voorbeeld mislukt: ${err.message}`, "error")),
        }, "Voorbeeld")),
        sectionTree({ sections: ins.sections, onChange: render }),
        h("datalist", { id: IMAGE_LIST }, store.instrumentImages.map((image) => h("option", { value: image.filename }))),
      ),
    ),
  };
}