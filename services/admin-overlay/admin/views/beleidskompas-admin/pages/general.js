// General: settings for all templates.
import * as api from "../api.js";
import { h, card, field, bound, toast } from "../dom.js";
import { toggle } from "../components/toggle.js";

export function renderGeneral({ store }) {
  const settings = { ...store.state.settings };

  const settingsCard = card(
    "Instellingen",
    h(
      "div",
      { class: "form-grid" },
      field("Bewaartermijn casussen (dagen)", bound(settings, "retention_days", { type: "number" })),
      field("Standaardmodel", bound(settings, "default_model"), "Moet een chatmodel van LiteLLM zijn (standaard govchat-default)."),
      field("Aantal zoekresultaten", bound(settings, "search_result_count", { type: "number" }), "Zoveel passages krijgt een agent per zoekvraag (1 tot en met 20, standaard 8)."),
      field(
        "Minimale overeenkomst per document",
        bound(settings, "search_min_similarity", { type: "number" }),
        "Een document krijgt altijd een plaats in de zoekresultaten als zijn best passende passage minstens zo dicht bij de zoekvraag ligt (0 tot en met 1, standaard 0,5).",
      ),
      field("Maximale lengte sectie (tekens)", bound(settings, "section_max_length", { type: "number" }), "Zoveel tekst rond een passage krijgt een agent als hij om de sectie vraagt (standaard 4000)."),
    ),
    h(
      "div",
      { class: "toggle-list" },
      toggle({ checked: settings.enforce_source_citation, label: "Bronvermelding verplicht", onChange: (v) => (settings.enforce_source_citation = v) }),
      toggle({ checked: settings.require_human_validation, label: "Menselijke validatie verplicht", onChange: (v) => (settings.require_human_validation = v) }),
    ),
    h(
      "div",
      { class: "card-actions" },
      h(
        "button",
        {
          class: "btn btn-primary",
          onClick: async () => {
            try {
              const res = await api.saveSettings(settings);
              store.state.settings = res.settings;
              toast("Instellingen opgeslagen", "success");
            } catch (err) {
              toast(`Opslaan mislukt: ${err.message}`, "error");
            }
          },
        },
        "Instellingen opslaan",
      ),
    ),
  );

  return { subtitle: "Geldt voor alle templates", content: h("div", { class: "stack" }, settingsCard) };
}
