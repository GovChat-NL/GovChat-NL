// Diagramspecificatie voor GovChat-NL: één declaratief JSON-formaat voor procesdiagrammen en
// beslisbomen, streng gevalideerd. Dit bestand draait ongewijzigd in de browser (overlay) en in
// Node (overlay-admin). services/admin-overlay/admin/lib/diagram-spec.js is een identieke kopie;
// een test bewaakt dat. Een specificatie bevat alleen gegevens: stappen en pijlen met platte
// tekst. Geen code, geen HTML, geen opmaak en geen URL's.
(function (root, factory) {
  "use strict";
  if (typeof module === "object" && module && module.exports) module.exports = factory();
  else root.GovChatDiagramSpec = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const FENCE = "procesdiagram";
  const KINDS = Object.freeze(["start", "stap", "beslissing", "document", "einde"]);
  const DIRECTIONS = Object.freeze(["omlaag", "rechts"]);
  const LIMITS = Object.freeze({
    bytes: 16384, title: 120, subtitle: 200, source: 200, text: 90, arrowText: 30, role: 40,
    steps: 40, arrows: 80, roles: 6, id: 24,
  });
  const FIELDS = Object.freeze({
    diagram: ["titel", "ondertitel", "richting", "stappen", "pijlen", "bron"],
    step: ["id", "tekst", "soort", "rol"],
    arrow: ["van", "naar", "tekst"],
  });
  const ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

  // Afkeuringen zijn gewone Error-objecten met een Nederlandse uitleg en een herkenbaar kenmerk.
  function fail(message) {
    const problem = new Error(message);
    problem.code = "INVALID_INPUT";
    problem.diagramSpec = true;
    throw problem;
  }
  function isSpecProblem(value) { return Boolean(value) && value.diagramSpec === true; }
  function isObject(value) { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }

  // Platte tekst: geen stuurtekens en geen onzichtbare richtings- of opmaaktekens. Tekens als < en >
  // blijven toegestaan ("< 8 weken"): de weergave gebruikt uitsluitend tekstknopen, nooit HTML.
  const FORBIDDEN_TEXT = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
  function text(value, label, maximum, { optional = false } = {}) {
    if (value === undefined || value === null || value === "") {
      if (optional) return undefined;
      fail(`${label} ontbreekt`);
    }
    if (typeof value !== "string") fail(`${label} moet tekst zijn`);
    const trimmed = value.trim().replace(/ {2,}/g, " ");
    if (!trimmed) { if (optional) return undefined; fail(`${label} ontbreekt`); }
    if (trimmed.length > maximum) fail(`${label} is langer dan ${maximum} tekens`);
    if (FORBIDDEN_TEXT.test(trimmed)) fail(`${label} bevat niet-toegestane tekens`);
    return trimmed;
  }
  function identifier(value, label) {
    const id = typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : value;
    if (typeof id !== "string" || !id) fail(`${label} ontbreekt`);
    if (id.length > LIMITS.id || !ID.test(id)) fail(`${label} mag alleen letters, cijfers, - en _ bevatten (maximaal ${LIMITS.id} tekens)`);
    if (["__proto__", "constructor", "prototype"].includes(id)) fail(`${label} is niet toegestaan`);
    return id;
  }
  function onlyFields(object, allowed, label) {
    for (const key of Object.keys(object)) if (!allowed.includes(key)) fail(`${label}: onbekend veld "${String(key).slice(0, 40)}"`);
  }
  function assign(target, key, value) { if (value !== undefined) target[key] = value; }

  // Geeft een genormaliseerde kopie terug met uitsluitend bekende velden, of gooit een afkeuring (zie fail).
  function validateDiagramSpec(input) {
    if (!isObject(input)) fail("Het diagram moet een JSON-object zijn");
    onlyFields(input, FIELDS.diagram, "Diagram");
    const result = {};
    assign(result, "titel", text(input.titel, "titel", LIMITS.title));
    assign(result, "ondertitel", text(input.ondertitel, "ondertitel", LIMITS.subtitle, { optional: true }));
    if (input.richting !== undefined && !DIRECTIONS.includes(input.richting)) fail(`richting moet een van deze waarden zijn: ${DIRECTIONS.join(", ")}`);
    if (input.richting === "rechts") result.richting = "rechts";

    if (!Array.isArray(input.stappen) || input.stappen.length < 2) fail("stappen moet een lijst met minstens twee stappen zijn");
    if (input.stappen.length > LIMITS.steps) fail(`Maximaal ${LIMITS.steps} stappen; splits een groter proces in deelprocessen`);
    const ids = new Set();
    const roles = new Set();
    result.stappen = input.stappen.map((item, index) => {
      const label = `stappen[${index}]`;
      if (!isObject(item)) fail(`${label} moet een object zijn`);
      onlyFields(item, FIELDS.step, label);
      const step = { id: identifier(item.id, `${label}.id`), tekst: text(item.tekst, `${label}.tekst`, LIMITS.text) };
      if (ids.has(step.id)) fail(`${label}.id "${step.id}" komt meer dan één keer voor`);
      ids.add(step.id);
      if (item.soort !== undefined && !KINDS.includes(item.soort)) fail(`${label}.soort moet een van deze waarden zijn: ${KINDS.join(", ")}`);
      if (item.soort !== undefined && item.soort !== "stap") step.soort = item.soort;
      const role = text(item.rol, `${label}.rol`, LIMITS.role, { optional: true });
      if (role !== undefined) { step.rol = role; roles.add(role); }
      return step;
    });
    if (roles.size > LIMITS.roles) fail(`Maximaal ${LIMITS.roles} verschillende rollen`);

    if (!Array.isArray(input.pijlen) || !input.pijlen.length) fail("pijlen moet een lijst met minstens één pijl zijn");
    if (input.pijlen.length > LIMITS.arrows) fail(`Maximaal ${LIMITS.arrows} pijlen`);
    const pairs = new Set();
    const outgoing = new Map();
    const connected = new Set();
    result.pijlen = input.pijlen.map((item, index) => {
      const label = `pijlen[${index}]`;
      if (!isObject(item)) fail(`${label} moet een object zijn`);
      onlyFields(item, FIELDS.arrow, label);
      const arrow = { van: identifier(item.van, `${label}.van`), naar: identifier(item.naar, `${label}.naar`) };
      for (const end of ["van", "naar"]) if (!ids.has(arrow[end])) fail(`${label}.${end} verwijst naar onbekende stap "${arrow[end]}"`);
      if (arrow.van === arrow.naar) fail(`${label} wijst van een stap naar dezelfde stap`);
      const pair = `${arrow.van}\n${arrow.naar}`;
      if (pairs.has(pair)) fail(`${label} staat er dubbel in (${arrow.van} naar ${arrow.naar})`);
      pairs.add(pair);
      assign(arrow, "tekst", text(item.tekst, `${label}.tekst`, LIMITS.arrowText, { optional: true }));
      if (!outgoing.has(arrow.van)) outgoing.set(arrow.van, []);
      outgoing.get(arrow.van).push(arrow);
      connected.add(arrow.van); connected.add(arrow.naar);
      return arrow;
    });
    for (const step of result.stappen) {
      if (!connected.has(step.id)) fail(`Stap "${step.id}" heeft geen pijl; verbind elke stap of laat hem weg`);
      const leaving = outgoing.get(step.id) || [];
      if (step.soort === "beslissing") {
        if (leaving.length < 2) fail(`Beslissing "${step.id}" heeft minstens twee uitgaande pijlen nodig`);
        if (leaving.some((arrow) => arrow.tekst === undefined)) fail(`Elke pijl vanuit beslissing "${step.id}" heeft een tekst nodig, zoals "Ja" of "Nee"`);
      }
      if (step.soort === "einde" && leaving.length) fail(`Vanuit eindpunt "${step.id}" mag geen pijl vertrekken`);
    }
    assign(result, "bron", text(input.bron, "bron", LIMITS.source, { optional: true }));
    return result;
  }

  // Leest de tekst van een diagramblok. Geeft { spec } of { error } terug; gooit nooit.
  function parseDiagramBlock(source) {
    if (typeof source !== "string") return { error: "Geen diagramtekst" };
    if (source.length > LIMITS.bytes) return { error: "Het diagram is te groot" };
    let parsed;
    try { parsed = JSON.parse(source); } catch { return { error: "Geen geldige JSON", incomplete: true }; }
    try { return { spec: validateDiagramSpec(parsed) }; } catch (error) {
      return { error: isSpecProblem(error) ? error.message : "Ongeldig diagram" };
    }
  }

  function toMarkdown(spec) { return "```" + FENCE + "\n" + JSON.stringify(spec) + "\n```"; }

  return { FENCE, KINDS, DIRECTIONS, LIMITS, isSpecProblem, validateDiagramSpec, parseDiagramBlock, toMarkdown };
});
