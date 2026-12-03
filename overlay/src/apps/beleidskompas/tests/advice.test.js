// Unit tests for format/advice.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { parseAdvice, needsSpecialistTeam } from "../format/advice.js";

const advice = [
  "⚠️ Demo-antwoord.",
  "## Publiek belang",
  "**Oordeel:** Ja, er is een publiek belang.",
  "Toelichting.",
  "## Provinciaal belang",
  "Oordeel: Nee",
  "## Aannames en ontbrekende informatie",
  "- Eerste aanname",
  "- Tweede aanname",
  "- geen",
  "---",
  "Dit is geen besluit.",
].join("\n");

test("parseAdvice splits the answer into sections, verdicts and disclaimer, and gives null for other text", () => {
  const parsed = parseAdvice(advice);
  assert.equal(parsed.isDemo, true);
  assert.equal(parsed.disclaimer, "Dit is geen besluit.");
  assert.deepEqual(parsed.sections.map((s) => s.heading), ["Publiek belang", "Provinciaal belang", "Aannames en ontbrekende informatie"]);
  assert.equal(parsed.sections[0].verdict, "Ja, er is een publiek belang.");
  assert.equal(parsed.sections[0].text, "Toelichting.");
  assert.equal(parsed.sections[1].verdict, "Nee");
  assert.equal(parsed.sections[2].verdict, "");

  assert.equal(parseAdvice(""), null);
  assert.equal(parseAdvice("Er ging iets mis."), null);
});

test("parseAdvice reads the progress percentage, and gives none for a report without one", () => {
  assert.equal(parseAdvice("### Voortgang\n**Voortgang:** 75%\n\n**Open vragen:**\n- Wat is de urgentie?").progress, "75");
  assert.equal(parseAdvice(advice).progress, "");
});

test("the Voortgang section of a report shows its level and the open questions, never the percentage", () => {
  const [section] = parseAdvice("### Voortgang\n**Voortgang:** 50%\n\n**Open vragen:**\n- Wat is de urgentie?").sections;
  assert.equal(section.level.label, "Matig");
  assert.equal(section.text, "**Open vragen:**\n- Wat is de urgentie?");
  assert.equal(parseAdvice("### Voortgang\n**Voortgang:** 100%\n- Niets open.").sections[0].level.label, "Uitstekend");
  assert.equal(parseAdvice(advice).sections[0].level, null);
});

test("needsSpecialistTeam flags a negative verdict or three open assumptions", () => {
  assert.equal(needsSpecialistTeam(parseAdvice(advice)), true);

  const clear = parseAdvice(["## Publiek belang", "Oordeel: Ja", "## Aannames", "- Een", "- Twee", "- geen"].join("\n"));
  assert.equal(needsSpecialistTeam(clear), false);

  const open = parseAdvice(["## Publiek belang", "Oordeel: Ja", "## Aannames", "- Een", "- Twee", "- Drie"].join("\n"));
  assert.equal(needsSpecialistTeam(open), true);
});
