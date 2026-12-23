import { h } from "../dom.js";
import { toggle } from "./toggle.js";

// What of a step one substep uses (its documents, its tools), behind a button
// that opens. `items` are `{ id, name }`, the ones picked for the step. `key` is
// the field of the substep that holds its choice. A substep without a choice of
// its own uses all of them.
export function substepChoice({ sub, key, label, items, onChange }) {
  const on = new Set(sub[key] ? sub[key].map(String) : items.map((item) => item.id));
  const count = () => `${label} ${items.filter((item) => on.has(item.id)).length}/${items.length}`;
  const summary = h("summary", { class: "btn btn-small btn-secondary" }, count());
  const toggles = items.map((item) =>
    toggle({
      checked: on.has(item.id),
      label: item.name,
      onChange: (v) => {
        if (v) on.add(item.id);
        else on.delete(item.id);
        sub[key] = items.map((i) => i.id).filter((id) => on.has(id));
        summary.textContent = count();
        onChange();
      },
    }),
  );
  return h("details", { class: "substep-docs" }, summary, h("div", { class: "doc-checks" }, toggles));
}
