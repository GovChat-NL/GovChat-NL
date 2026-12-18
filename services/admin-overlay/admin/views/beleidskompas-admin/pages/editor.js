// Editor landing page: template picker, template settings, versions, export/import.
import * as api from "../api.js";
import { h, icon, card, field, bound, toast, askText, formatDate } from "../dom.js";
import { templateSelector } from "../components/template-selector.js";
import { template, versionLabel, versionStatus, selectedVersion, dirtyFlag } from "../app.js";

export function renderEditor({ store, render, markDirty, selectTemplate, saveAsNewTemplate, reload }) {
  const tpl = template();
  const flow = store.flow;

  // The picker replaces the subtitle: it already names the template and its versions.
  const picker = templateSelector({
    templates: store.templates,
    currentId: tpl?.id,
    versionId: tpl ? selectedVersion(tpl).id : null,
    meta: tpl ? versionStatus(tpl) : null,
    onSelect: selectTemplate,
    onSelectVersion: selectTemplate,
    onNew: saveAsNewTemplate,
  });

  // Gate: the template settings, Documentenbibliotheek and Flow builder open once a template is picked.
  if (!tpl) {
    return {
      subtitle: picker,
      content: h("div", { class: "stack" }, h("p", { class: "empty" }, "Kies een template of maak een nieuw template aan.")),
    };
  }

  const settingsCard = card(
    "Template-instellingen",
    field("Titel", bound(flow, "title", { onInput: markDirty }), "Getoond boven de Beleidskompas-pagina."),
    field("Disclaimer", bound(flow, "disclaimer", { multiline: true, onInput: markDirty })),
    field("Contactgegevens kennisteam", bound(flow, "specialist_contact", { multiline: true, rows: 4, onInput: markDirty }), "Hoe een gebruiker het kennisteam bereikt, bijvoorbeeld e-mailadres, telefoonnummer en kamer. De assistent toont deze tekst in de chat als een gebruiker hulp nodig heeft. Leeg laten betekent het standaardadres."),
  );

  const versionsCard = card(
    "Versies",
    h("p", { class: "muted" }, "Een andere versie kies je in het templatemenu bovenaan (›). Kleine wijzigingen sla je op als nieuwe versie. Grotere, bewuste wijzigingen sla je op als nieuw template, ook via dat menu. Live zetten doe je via Deploy live."),
    h(
      "table",
      { class: "table table-versions" },
      h("thead", {}, h("tr", {}, h("th", {}, "Versie"), h("th", {}, "Opgeslagen"), h("th", {}, "Omschrijving"))),
      h(
        "tbody",
        {},
        tpl.versions.map((v) =>
          h(
            "tr",
            {},
            h(
              "td",
              {},
              h("strong", {}, versionLabel(tpl, v.id)),
              // Only "Live" and "Geselecteerd" fit on one line; "Document Verwijderd" goes under the first badge.
              h(
                "span",
                { class: "version-badges" },
                v.id === tpl.live_version_id ? h("span", { class: "badge badge-live" }, "Live") : null,
                v.id === selectedVersion(tpl).id ? h("span", { class: "badge badge-waiting" }, "Geselecteerd") : null,
                api.ticksDeletedDocument(v, store.documents) ? h("span", { class: "badge badge-failed", title: "Vinkt een verwijderd document aan en kan niet live" }, "Document Verwijderd") : null,
              ),
            ),
            h("td", {}, formatDate(v.published_at)),
            h("td", {}, v.note || h("span", { class: "muted" }, "—")),
          ),
        ),
      ),
    ),
  );

  const importInput = h("input", { type: "file", accept: "application/json,.json", hidden: true });
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0];
    if (!file) return;
    try {
      const json = JSON.parse(await file.text());
      if ((await askText({ title: "Template importeren?", message: `“${file.name}” wordt een nieuw template.`, confirm: "Importeren" })) === null) return;
      const { template: imported } = await api.importState(json);
      await reload();
      await selectTemplate(imported.id);
      toast("Configuratie geïmporteerd", "success");
      render();
    } catch (err) {
      toast(`Importeren mislukt: ${err.message}`, "error");
    } finally {
      importInput.value = "";
    }
  });
  const transferCard = card(
    "Export en import",
    h("p", { class: "muted" }, "Exporteer de geselecteerde versie met de documenten van de Documentenbibliotheek. Importeren maakt een nieuw template met zijn eigen Documentenbibliotheek; live zetten doe je via Deploy live."),
    h(
      "div",
      { class: "card-actions" },
      h("a", { class: "btn btn-secondary", href: api.exportUrl(tpl.id, selectedVersion(tpl).id), download: "beleidskompas-template.json" }, icon("download", 14), "Exporteren"),
      h("button", { class: "btn btn-secondary", onClick: () => importInput.click() }, icon("upload", 14), "Importeren"),
      importInput,
    ),
  );

  const live = Boolean(tpl.live_version_id);
  const deleteCard = card(
    "Template verwijderen",
    h("p", { class: "muted" }, live
      ? "Dit template is live en kan niet worden verwijderd. Zet eerst een ander template live via Deploy live."
      : "Verwijdert het template met al zijn versies en de documenten van zijn Documentenbibliotheek. Casussen en feedback blijven leesbaar."),
    h("div", { class: "card-actions" }, h("button", {
      class: "btn btn-danger",
      disabled: live,
      onClick: async () => {
        if ((await askText({ title: `Template “${tpl.name}” verwijderen?`, message: "Het template, al zijn versies en de documenten van zijn Documentenbibliotheek worden verwijderd. Dit kan niet ongedaan worden gemaakt.", confirm: "Verwijderen" })) === null) return;
        try {
          await api.deleteTemplate(tpl.id);
          if (store.ui.fbTemplate === tpl.id) Object.assign(store.ui, { fbTemplate: "all", fbVersion: "all" }); // Feedback filter on the deleted template.
          await reload();
          toast(`Template “${tpl.name}” verwijderd.`, "success");
          render();
        } catch (err) {
          toast(`Verwijderen mislukt: ${err.message}`, "error");
        }
      },
    }, icon("trash", 14), "Template verwijderen")),
  );

  return { subtitle: [picker, dirtyFlag()], content: h("div", { class: "stack" }, settingsCard, versionsCard, transferCard, deleteCard) };
}
