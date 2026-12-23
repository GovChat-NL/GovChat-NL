// Unit tests for format/instrument-description.js. Run with `node --test` in
// this folder (or `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { instrumentDescriptionHTML } from "../format/instrument-description.js";

/** The description of an instrument with one section that holds `pieces`. */
function descriptionWith(...pieces) {
  return instrumentDescriptionHTML([{ title: "Voor- en nadelen van het instrument", label: "D", pieces, sections: [] }]);
}

test("a section shows its label and title as a heading, then its pieces, then its sub-sections", () => {
  const html = instrumentDescriptionHTML([
    {
      title: "Wat is het instrument?",
      label: "A",
      pieces: [{ type: "text", text: "Uitleg." }],
      sections: [{ title: "Vormen", pieces: [{ type: "text", text: "Vormen uitgelegd." }], sections: [{ title: "Diepst", sections: [] }] }],
    },
  ]);

  assert.match(html, /<h3>A Wat is het instrument\?<\/h3>/);
  assert.match(html, /<h4>Vormen<\/h4>/);
  assert.match(html, /<h5>Diepst<\/h5>/);
  assert.ok(html.indexOf("<h3>") < html.indexOf("Uitleg.") && html.indexOf("Uitleg.") < html.indexOf("<h4>"));
  assert.ok(html.indexOf("<h4>") < html.indexOf("Vormen uitgelegd.") && html.indexOf("Vormen uitgelegd.") < html.indexOf("<h5>"));
});

test("a heading never goes deeper than h6", () => {
  let deepest = { title: "Laag 6", sections: [] };
  for (let depth = 5; depth >= 1; depth--) deepest = { title: `Laag ${depth}`, sections: [deepest] };

  const html = instrumentDescriptionHTML([deepest]);
  assert.match(html, /<h6>Laag 4<\/h6>/);
  assert.match(html, /<h6>Laag 6<\/h6>/);
});

test("a text piece is markdown: it keeps its bold and its line breaks", () => {
  const html = descriptionWith({ type: "text", text: "Een **vet** woord.\nVolgende regel." });

  assert.ok(html.includes("<strong>vet</strong>"));
  assert.ok(html.includes('<div class="gc-bk-rich"><p>Een <strong>vet</strong> woord.<br>Volgende regel.</p>'));
});

test("a list piece is a numbered or a bulleted list", () => {
  assert.ok(descriptionWith({ type: "list", ordered: false, items: ["Een", "Twee"] }).includes('<div class="gc-bk-rich"><ul><li>Een</li><li>Twee</li></ul></div>'));
  assert.ok(descriptionWith({ type: "list", ordered: true, items: ["Een"] }).includes('<div class="gc-bk-rich"><ol><li>Een</li></ol></div>'));
});

test("a table piece is a table, with a header row when it has one", () => {
  const withHeader = descriptionWith({ type: "table", header: ["Voordelen", "Nadelen"], rows: [["Snel", "Duur\nen traag"]] });
  assert.ok(withHeader.includes("<thead><tr><th>Voordelen</th><th>Nadelen</th></tr></thead>"));
  assert.ok(withHeader.includes("<tbody><tr><td>Snel</td><td>Duur\nen traag</td></tr></tbody>"));

  const withoutHeader = descriptionWith({ type: "table", rows: [["Snel"]] });
  assert.ok(!withoutHeader.includes("<thead>"));
  assert.ok(withoutHeader.includes("<tbody><tr><td>Snel</td></tr></tbody>"));
});

test("an image piece shows the uploaded image with its caption", () => {
  const html = descriptionWith({ type: "image", file: "subsidies-proces.png", image_id: "7", caption: "Het proces" });

  assert.match(html, /<figure class="gc-bk-instrument-figure"><img src="\/govchat-api\/beleidskompas\/instrument-images\/7\/file" alt="Het proces"[^>]*>/);
  assert.ok(html.includes("<figcaption>Het proces</figcaption>"));
});

test("an image that was not uploaded shows its caption and says the image is missing", () => {
  const html = descriptionWith({ type: "image", file: "subsidies-proces.png", image_id: null, caption: "Het proces" });

  assert.ok(!html.includes("<img"));
  assert.ok(html.includes("Afbeelding ontbreekt."));
  assert.ok(html.includes("<figcaption>Het proces</figcaption>"));
});

test("the image address comes from the imageHref function that is given, and a piece without image_id still says the image is missing", () => {
  const html = instrumentDescriptionHTML(
    [{ title: "Proces", pieces: [{ type: "image", file: "a.png", image_id: "7", caption: "A" }, { type: "image", file: "b.png", caption: "B" }], sections: [] }],
    { imageHref: (id) => `/admin/images/${id}` },
  );

  assert.ok(html.includes('<img src="/admin/images/7"'));
  assert.ok(!html.includes("/govchat-api/"));
  assert.equal(html.split("Afbeelding ontbreekt.").length - 1, 1);
});

test("a note piece is marked", () => {
  const html = descriptionWith({ type: "note", text: "Let op." });

  assert.match(html, /<div class="gc-bk-instrument-note">.*Let op\..*<\/div>/s);
});

test("titles, text and cells are shown as text, not as HTML", () => {
  const html = instrumentDescriptionHTML([
    {
      title: "<b>Titel</b>",
      label: "<i>D</i>",
      pieces: [
        { type: "text", text: "<script>x</script>" },
        { type: "list", ordered: false, items: ["<u>item</u>"] },
        { type: "table", header: ["<th>kop</th>"], rows: [["<td>cel</td>"]] },
        { type: "image", image_id: '7"><script>', caption: "<em>bijschrift</em>" },
        { type: "note", text: "<mark>noot</mark>" },
      ],
      sections: [],
    },
  ]);

  for (const markup of ["<b>", "<i>", "<script>", "<u>", "<th>kop", "<td>cel", "<em>", "<mark>"]) assert.ok(!html.includes(markup), markup);
  assert.ok(html.includes("&lt;b&gt;Titel&lt;/b&gt;"));
  assert.ok(html.includes("&lt;td&gt;cel&lt;/td&gt;"));
  assert.ok(html.includes("/instrument-images/7%22%3E%3Cscript%3E/file"));
});
