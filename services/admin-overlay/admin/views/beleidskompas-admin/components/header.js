import { h } from "../dom.js";

// Page header (current page) with a subheader (current template) and an optional notice, plus optional controls on the right.
// It stays at the top while the page scrolls.
export function header({ title, subtitle, controls, notice }) {
  return h(
    "header",
    { class: "page-header" },
    h("div", {}, h("h1", {}, title), subtitle ? h("div", { class: "subheader" }, subtitle) : null, notice),
    controls ? h("div", { class: "header-controls" }, controls) : null,
  );
}
