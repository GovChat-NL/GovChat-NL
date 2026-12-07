import { h, icon, formatDate } from "../dom.js";

// GitHub-style selector (like the branch picker): a button that opens a filterable list.
// With onSelectVersion, a chevron on each template opens its versions in a panel on the right; versionId is the selected one.
export function templateSelector({ templates, currentId, versionId, meta, onSelect, onSelectVersion, onNew }) {
  const current = templates.find((t) => t.id === currentId) || null;
  const wrap = h("div", { class: "tpl-select" });
  const button = h(
    "button",
    { class: "tpl-button", "aria-haspopup": "listbox", "aria-expanded": "false" },
    icon("branch", 14),
    h("span", { class: "tpl-button-label" }, current ? ["Template: ", h("strong", {}, current.name), meta ? ` · ${meta}` : null] : h("strong", {}, "Kies een template")),
    icon("chevronDown", 12),
  );
  const filter = h("input", { class: "tpl-filter", type: "search", placeholder: "Zoek een template…", "aria-label": "Zoek een template" });
  const list = h("ul", { class: "tpl-list", role: "listbox" });
  let expandedId = null;
  const versionList = h("ul", { class: "tpl-list", role: "listbox" });
  const versionPanel = h("div", { class: "tpl-popover tpl-versions", hidden: true });
  const popover = h(
    "div",
    { class: "tpl-popover", hidden: true },
    h("div", { class: "tpl-popover-title" }, "Kies een template"),
    filter,
    list,
    onNew
      ? h("button", { class: "tpl-new", onClick: () => { close(); onNew(); } }, icon("plus", 14), current ? "Geselecteerde versie opslaan als nieuw template" : "Nieuw template")
      : null,
  );

  const renderList = () => {
    const q = filter.value.trim().toLowerCase();
    list.replaceChildren(
      ...templates
        .filter((t) => !q || t.name.toLowerCase().includes(q))
        .map((t) => {
          const count = `${t.versions.length} versie${t.versions.length === 1 ? "" : "s"}`;
          const expanded = Boolean(onSelectVersion) && expandedId === t.id;
          const row = option(
            t.id === current?.id,
            // The template name opens its newest version.
            () => { if (t.id !== current?.id || (versionId && versionId !== t.versions[0]?.id)) onSelect?.(t.id); },
            h("span", { class: "tpl-name" }, t.name, t.live_version_id ? [" ", h("span", { class: "badge badge-live" }, "Live")] : null),
            onSelectVersion
              ? h("button", {
                  class: "tpl-toggle", "aria-expanded": String(expanded),
                  onClick: (e) => { e.stopPropagation(); expandedId = expanded ? null : t.id; renderList(); },
                }, count, icon("chevronDown", 12))
              : h("span", { class: "tpl-meta" }, count),
          );
          if (expanded) renderVersions(t);
          return row;
        }),
    );
    versionPanel.hidden = !templates.some((t) => t.id === expandedId && (!q || t.name.toLowerCase().includes(q)));
  };

  const renderVersions = (t) => {
    versionPanel.replaceChildren(h("div", { class: "tpl-popover-title" }, `Versies van ${t.name}`), versionList);
    versionList.replaceChildren(
      ...t.versions.map((v) => {
        const selected = t.id === current?.id && v.id === versionId;
        return option(
          selected,
          () => { if (!selected) onSelectVersion(t.id, v.id); },
          h("span", { class: "tpl-name" }, `v${v.version}`, v.id === t.live_version_id ? [" ", h("span", { class: "badge badge-live" }, "Live")] : null, v.note ? h("span", { class: "tpl-note", title: v.note }, v.note) : null),
          h("span", { class: "tpl-meta" }, formatDate(v.published_at)),
        );
      }),
    );
  };

  // One row of the list; pick decides whether the click changes anything.
  const option = (selected, pick, ...content) =>
    h(
      "li",
      {
        role: "option",
        "aria-selected": selected ? "true" : "false",
        class: "tpl-option",
        tabindex: "0",
        onClick: () => { close(); pick(); },
        onKeydown: (e) => { if (e.key === "Enter" && e.target === e.currentTarget) e.currentTarget.click(); },
      },
      h("span", { class: "tpl-check" }, selected ? icon("check", 14) : null),
      ...content,
    );

  const onOutside = (e) => { if (!wrap.contains(e.target)) close(); };
  function open() {
    popover.hidden = false;
    button.setAttribute("aria-expanded", "true");
    renderList();
    filter.focus();
    document.addEventListener("mousedown", onOutside);
  }
  function close() {
    popover.hidden = true;
    versionPanel.hidden = true;
    button.setAttribute("aria-expanded", "false");
    document.removeEventListener("mousedown", onOutside);
  }
  button.addEventListener("click", () => (popover.hidden ? open() : close()));
  filter.addEventListener("input", renderList);
  wrap.addEventListener("keydown", (e) => { if (e.key === "Escape") { close(); button.focus(); } });

  wrap.append(button, popover, versionPanel);
  return wrap;
}
