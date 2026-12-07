// Deploy: pick a template and one of its saved versions, and make that version live.
import * as api from "../api.js";
import { h, icon, card, toast, formatDate, askText } from "../dom.js";
import { templateSelector } from "../components/template-selector.js";
import { template, versionLabel, newestVersion, selectedVersion } from "../app.js";

export function renderDeploy({ store, render, reload }) {
  const ui = store.ui;
  // One version of one template is live at a time.
  const liveTpl = store.templates.find((t) => t.live_version_id);
  // Until a choice is made here: the Editor's template and selected version, else the live template's newest version.
  const picked = store.templates.find((t) => t.id === ui.depTemplate);
  const tpl = picked || template() || liveTpl || store.templates[0];
  if (!tpl) return { content: h("p", { class: "empty" }, "Maak eerst een template aan in de Editor.") };
  const version = tpl.versions.find((v) => v.id === ui.depVersion) || (!picked && template() ? selectedVersion(tpl) : newestVersion(tpl));
  const live = liveTpl?.versions.find((v) => v.id === liveTpl.live_version_id);

  const filters = h(
    "div",
    { class: "filter-bar" },
    templateSelector({
      templates: store.templates,
      currentId: tpl.id,
      versionId: version.id,
      meta: `${versionLabel(tpl, version.id)}${version.id === tpl.live_version_id ? " (live)" : ""}`,
      onSelect: (v) => { ui.depTemplate = v; ui.depVersion = null; render(); },
      onSelectVersion: (t, v) => { ui.depTemplate = t; ui.depVersion = v; render(); },
    }),
  );

  const describe = (t, v) => (v ? `${t.name} ${versionLabel(t, v.id)} · opgeslagen ${formatDate(v.published_at)}${v.note ? ` · ${v.note}` : ""}` : "—");
  const isLive = version.id === tpl.live_version_id;

  const deployCard = card(
    "Live zetten",
    h("dl", { class: "kv" }, h("dt", {}, "Nu live"), h("dd", {}, describe(liveTpl, live)), h("dt", {}, "Gekozen"), h("dd", {}, describe(tpl, version))),
    h(
      "div",
      { class: "card-actions" },
      h(
        "button",
        {
          class: "btn btn-primary",
          disabled: isLive,
          onClick: async () => {
            const label = `${tpl.name} ${versionLabel(tpl, version.id)}`;
            const newest = newestVersion(tpl).version;
            const newer = version.version === newest ? "" : version.version + 1 === newest ? ` Nieuwere versie v${newest} blijft bewaard.` : ` Nieuwere versies (v${version.version + 1}–v${newest}) blijven bewaard.`;
            const lose = store.dirty ? " Je hebt niet-opgeslagen wijzigingen in de Editor; die gaan verloren." : "";
            const message = `Gebruikers zien deze versie direct op de Beleidskompas-pagina.${newer}${lose}`;
            if ((await askText({ title: `${label} live zetten?`, message, confirm: "Live zetten" })) === null) return;
            try {
              await api.deployVersion(tpl, version.id);
              await reload();
              toast(`${label} staat live`, "success");
              render();
            } catch (err) {
              toast(`Live zetten mislukt: ${err.message}`, "error");
            }
          },
        },
        icon("upload", 14),
        isLive ? "Deze versie staat al live" : `${versionLabel(tpl, version.id)} live zetten`,
      ),
    ),
  );

  return { subtitle: "Kies een template en een opgeslagen versie om live te zetten.", content: h("div", { class: "stack" }, filters, deployCard) };
}
