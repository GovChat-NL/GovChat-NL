import { h, icon } from "../dom.js";

// Flow builder list: the steps shown vertically, connected, each expandable into its editor.
export function flowList({ steps, expandedId, onToggle, onMove, renderEditor }) {
  return h(
    "ol",
    { class: "flow-list" },
    steps.map((step, idx) => {
      const open = step.id === expandedId;
      return h(
        "li",
        { class: `flow-step${open ? " is-open" : ""}` },
        // Mouse shortcut for the title button, which stays the one keyboard/screen-reader toggle.
        h("span", { class: "flow-num", "aria-hidden": "true", onClick: () => onToggle(open ? null : step.id) }, String(idx + 1)),
        h(
          "div",
          { class: "flow-card" },
          h(
            "div",
            { class: "flow-card-head" },
            h(
              "button",
              { class: "flow-title", "aria-expanded": open ? "true" : "false", onClick: () => onToggle(open ? null : step.id) },
              h("strong", {}, step.title || `Stap ${idx + 1}`),
              h("span", { class: "flow-desc" }, step.description || ""),
            ),
            h("button", { class: "icon-btn", "aria-label": "Stap omhoog", disabled: idx === 0, onClick: () => onMove(idx, -1) }, icon("up", 18)),
            h("button", { class: "icon-btn", "aria-label": "Stap omlaag", disabled: idx === steps.length - 1, onClick: () => onMove(idx, 1) }, icon("down", 18)),
          ),
          open ? h("div", { class: "flow-editor" }, renderEditor(step)) : null,
        ),
      );
    }),
  );
}
