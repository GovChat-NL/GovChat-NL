import { h } from "../dom.js";
import { toggle } from "./toggle.js";

// The documents of a step that one substep uses, behind a button that opens.
// `docs` are the documents picked for the step. A substep without a choice of
// its own uses all of them.
export function substepDocuments({ sub, docs, onChange }) {
  const on = new Set(sub.document_ids ? sub.document_ids.map(String) : docs.map((d) => d.id));
  const count = () => `Documenten ${docs.filter((d) => on.has(d.id)).length}/${docs.length}`;
  const summary = h("summary", { class: "btn btn-small btn-secondary" }, count());
  const toggles = docs.map((d) =>
    toggle({
      checked: on.has(d.id),
      label: d.filename,
      onChange: (v) => {
        if (v) on.add(d.id);
        else on.delete(d.id);
        sub.document_ids = docs.map((doc) => doc.id).filter((id) => on.has(id));
        summary.textContent = count();
        onChange();
      },
    }),
  );
  return h("details", { class: "substep-docs" }, summary, h("div", { class: "doc-checks" }, toggles));
}
