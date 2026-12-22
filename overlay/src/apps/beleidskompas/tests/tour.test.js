// Unit test for the steps of the tour in tour.json. Run with `node --test`
// in this folder (or `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (name) => readFileSync(new URL(`../${name}`, import.meta.url), "utf-8");

test("every step of the tour points at an element of the page and has a text", () => {
  const page = read("index.html");
  for (const step of JSON.parse(read("tour.json"))) {
    assert.match(step.element, /^#[\w-]+$/);
    assert.ok(page.includes(`id="${step.element.slice(1)}"`), `${step.element} is not in index.html`);
    assert.ok(step.popover.title && step.popover.description, `${step.element} has no text`);
  }
});
