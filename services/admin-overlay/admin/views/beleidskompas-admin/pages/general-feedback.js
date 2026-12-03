// General feedback: free-text messages about Beleidskompas as a whole, newest first, with the sender's e-mail address.
import * as api from "../api.js";
import { h, formatDate } from "../dom.js";
import { dropdown } from "../components/dropdown.js";

// What a feedback item can be about, as the page of Beleidskompas offers it.
const CATEGORIES = [
  { value: "generic", label: "Algemeen" },
  { value: "process", label: "Proces" },
  { value: "app", label: "App" },
];
const categoryLabel = (value) => CATEGORIES.find((c) => c.value === value)?.label || value;

export function renderGeneralFeedback({ store, render }) {
  if (!store.generalFeedback) {
    api
      .listGeneralFeedback()
      .then((items) => { store.generalFeedback = items; store.generalFeedbackError = null; render(); })
      .catch((err) => { store.generalFeedback = []; store.generalFeedbackError = err.message; render(); });
    return { subtitle: "Berichten van gebruikers", content: h("p", { class: "muted" }, "Feedback laden…") };
  }

  const { ui } = store;
  const filter = h(
    "div",
    { class: "filter-bar" },
    dropdown({ label: "Categorie", value: ui.fbCategory, options: [{ value: "all", label: "Alle categorieën" }, ...CATEGORIES], onChange: (v) => { ui.fbCategory = v; render(); } }),
  );
  const items = store.generalFeedback.filter((item) => ui.fbCategory === "all" || item.category === ui.fbCategory);
  const list = items.length
    ? h("div", { class: "fb-group" }, items.map(row))
    : h("p", { class: "empty" }, store.generalFeedback.length ? "Geen feedback in deze categorie." : "Nog geen algemene feedback.");

  return {
    subtitle: `${items.length} ${items.length === 1 ? "bericht" : "berichten"}`,
    content: h(
      "div",
      { class: "stack" },
      store.generalFeedbackError ? h("p", { class: "error" }, `Feedback laden mislukt: ${store.generalFeedbackError}`) : null,
      filter,
      list,
    ),
  };
}

function row(item) {
  return h(
    "article",
    { class: "fb-row is-general" },
    h(
      "div",
      { class: "fb-main" },
      h("div", { class: "fb-meta" }, h("time", { datetime: item.created_at }, formatDate(item.created_at)), h("span", {}, item.email), h("span", { class: "badge badge-waiting" }, categoryLabel(item.category))),
      h("p", { class: "fb-comment" }, item.text),
    ),
  );
}
