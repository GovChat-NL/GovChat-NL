import { h, icon, field, bound, askText } from "../dom.js";
import { toggle } from "./toggle.js";

// The id of the <datalist> with the template's image file names; the page adds it once.
export const IMAGE_LIST = "instrument-image-files";

// The pieces a section can hold, in the order of the add buttons, each with how a new one starts.
const PIECES = {
  text: { label: "Tekst", empty: () => ({ type: "text", text: "" }) },
  list: { label: "Lijst", empty: () => ({ type: "list", ordered: false, items: [""] }) },
  table: { label: "Tabel", empty: () => ({ type: "table", rows: [["", ""]] }) },
  image: { label: "Afbeelding", empty: () => ({ type: "image", file: "" }) },
  note: { label: "Opmerking", empty: () => ({ type: "note", text: "" }) },
};

const move = (list, i, delta) => list.splice(i + delta, 0, ...list.splice(i, 1));

const addButton = (label, onClick) => h("button", { class: "btn btn-small btn-secondary", onClick }, icon("plus", 14), label);

// Up, down and remove for item i of list. onChange redraws the page.
function tools(list, i, what, onChange, onRemove = () => { list.splice(i, 1); onChange(); }) {
  return h(
    "div",
    { class: "ins-tools" },
    h("button", { class: "icon-btn", title: "Omhoog", "aria-label": `${what} omhoog`, disabled: i === 0, onClick: () => { move(list, i, -1); onChange(); } }, icon("up", 16)),
    h("button", { class: "icon-btn", title: "Omlaag", "aria-label": `${what} omlaag`, disabled: i === list.length - 1, onClick: () => { move(list, i, 1); onChange(); } }, icon("down", 16)),
    h("button", { class: "icon-btn is-danger", title: "Verwijderen", "aria-label": `${what} verwijderen`, onClick: onRemove }, icon("trash", 16)),
  );
}

// The description of an instrument: sections with a title, an optional label and ordered pieces, nested to any depth.
// Typing changes the sections in place; adding, moving and removing call onChange.
export function sectionTree({ sections, onChange, nested = false }) {
  return h(
    "div",
    { class: "stack-sm" },
    sections.map((sec, i) => sectionEditor(sec, sections, i, onChange)),
    h("div", { class: "card-actions" }, addButton(nested ? "Subsectie toevoegen" : "Sectie toevoegen", () => { sections.push({ title: "", pieces: [], sections: [] }); onChange(); })),
  );
}

function sectionEditor(sec, siblings, i, onChange) {
  sec.pieces ||= [];
  sec.sections ||= [];
  const remove = async () => {
    if ((await askText({ title: `Sectie “${sec.title || "zonder titel"}” verwijderen?`, message: "De sectie, haar onderdelen en haar subsecties worden verwijderd.", confirm: "Verwijderen" })) === null) return;
    siblings.splice(i, 1);
    onChange();
  };
  return h(
    "div",
    { class: "ins-section" },
    h("div", { class: "ins-section-head" }, field("Label", bound(sec, "label")), field("Titel", bound(sec, "title")), tools(siblings, i, "Sectie", onChange, remove)),
    sec.pieces.map((piece, j) =>
      h(
        "div",
        { class: "ins-piece" },
        h("div", { class: "stack-sm" }, h("span", { class: "ins-piece-type" }, PIECES[piece.type]?.label || piece.type), pieceEditor(piece, onChange)),
        tools(sec.pieces, j, "Onderdeel", onChange),
      ),
    ),
    h("div", { class: "card-actions" }, Object.values(PIECES).map(({ label, empty }) => addButton(label, () => { sec.pieces.push(empty()); onChange(); }))),
    sectionTree({ sections: sec.sections, onChange, nested: true }),
  );
}

function pieceEditor(piece, onChange) {
  if (piece.type === "list") return listEditor(piece, onChange);
  if (piece.type === "table") return tableEditor(piece, onChange);
  if (piece.type === "image") {
    const file = bound(piece, "file");
    file.setAttribute("list", IMAGE_LIST);
    file.placeholder = "Kies of typ een bestandsnaam";
    return h("div", { class: "form-grid" }, field("Afbeelding", file, "Een afbeelding uit de lijst Afbeeldingen."), field("Bijschrift", bound(piece, "caption")));
  }
  return bound(piece, "text", { multiline: true, rows: 4 });
}

function listEditor(piece, onChange) {
  return h(
    "div",
    { class: "stack-sm" },
    h("div", {}, toggle({ form: "check", checked: piece.ordered, label: "Genummerd", onChange: (v) => (piece.ordered = v) })),
    piece.items.map((_, k) => h("div", { class: "ins-row" }, bound(piece.items, k), tools(piece.items, k, "Punt", onChange))),
    h("div", { class: "card-actions" }, addButton("Punt toevoegen", () => { piece.items.push(""); onChange(); })),
  );
}

function tableEditor(piece, onChange) {
  // The server stores a table without a header row as header: [].
  if (!piece.header?.length) delete piece.header;
  // Every row as wide as the widest, so each column can be removed as a whole.
  const cols = Math.max(1, piece.header?.length || 0, ...piece.rows.map((r) => r.length));
  const lines = [piece.header, ...piece.rows].filter(Boolean);
  for (const line of lines) while (line.length < cols) line.push("");
  const cells = (line) => line.map((_, c) => h("td", {}, bound(line, c)));

  return h(
    "div",
    { class: "stack-sm" },
    h("div", {}, toggle({ form: "check", checked: Boolean(piece.header), label: "Kopregel", onChange: (v) => { if (v) piece.header = Array(cols).fill(""); else delete piece.header; onChange(); } })),
    h(
      "table",
      { class: "ins-table" },
      h(
        "thead",
        {},
        h(
          "tr",
          {},
          Array.from({ length: cols }, (_, c) =>
            h("th", {}, h("button", { class: "icon-btn is-danger", title: "Kolom verwijderen", "aria-label": `Kolom ${c + 1} verwijderen`, disabled: cols === 1, onClick: () => { for (const line of lines) line.splice(c, 1); onChange(); } }, icon("trash", 14))),
          ),
          h("th", {}),
        ),
      ),
      h(
        "tbody",
        {},
        piece.header ? h("tr", { class: "is-header" }, cells(piece.header), h("td", {})) : null,
        piece.rows.map((row, r) =>
          h("tr", {}, cells(row), h("td", {}, h("button", { class: "icon-btn is-danger", title: "Rij verwijderen", "aria-label": `Rij ${r + 1} verwijderen`, onClick: () => { piece.rows.splice(r, 1); onChange(); } }, icon("trash", 14)))),
        ),
      ),
    ),
    h(
      "div",
      { class: "card-actions" },
      addButton("Rij", () => { piece.rows.push(Array(cols).fill("")); onChange(); }),
      addButton("Kolom", () => { for (const line of lines) line.push(""); onChange(); }),
    ),
  );
}
