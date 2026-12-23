"use strict";

/**
 * The format of an instrument of the instrumentenkoffer, and of an
 * instrumentenkoffer file that holds many instruments:
 * `{ "instruments": [ ... ] }`.
 *
 * An instrument has a key (`instrument_id`), a name, a category, the
 * profile the Instrumentenkiezer scores a case against, and a description
 * in `sections`. A section has a title, an optional label, pieces in
 * reading order and sections of its own. A piece is a text, a list, a
 * table, an image (by the file name of an uploaded image) or a note.
 *
 * checkInstrument and checkInstrumentenkoffer give the stored form, without
 * the fields the format does not know, or answer 400 with what is wrong. An
 * instrument without a key stays without one; linkVersion makes it when the
 * instrument is stored. A name occurs once in an instrumentenkoffer.
 */

const { HttpError } = require("../shared/errors");

// The words a profile can use. An answer about a case uses the same words.
const INTERVENTION_REASONS = ["marktfalen", "publiek_goed_dienst", "sociale_rechtvaardigheid", "externe_effecten", "bescherming_burgers"];
const LEGAL_BASES = ["wettelijk", "bovenwettelijk", "beide"];
const STAKEHOLDERS = ["inwoners", "bedrijven_instellingen", "gemeenten_overheden"];

// The roles from the lightest to the heaviest.
const ROLES = ["faciliteren", "stimuleren", "regisseren", "reguleren"];

const isObject = (value) => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const isTextList = (value) => Array.isArray(value) && value.every((item) => typeof item === "string");

/** The key made from a name: lower case, without accents, every run of
 *  other characters than a-z and 0-9 one underscore, none at the ends. */
const instrumentKey = (name) =>
  typeof name === "string"
    ? name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")
    : "";

/** A name without case, accents and surrounding spaces, a run of spaces
 *  counting as one, to compare names. */
const plain = (name) => String(name).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");

/** Answers 400 when two of `instruments` have the same name (see plain). */
function checkUniqueNames(instruments) {
  const names = instruments.map((instrument) => plain(instrument.name));
  const at = names.findIndex((name, i) => names.indexOf(name) !== i);
  if (at >= 0) throw new HttpError(400, `Er staan twee instrumenten met de naam "${instruments[at].name}" in de instrumentenkoffer`);
}

/** Whether `input` gives its own instrument_id. */
const givesKey = (input) => typeof input?.instrument_id === "string" && Boolean(input.instrument_id.trim());

function checkInstrument(input) {
  if (!isObject(input)) throw new HttpError(400, "Een instrument moet een object zijn");
  const key = givesKey(input) ? input.instrument_id.trim() : undefined;
  const id = key || (typeof input.name === "string" ? input.name.trim() : "");
  if (!id) throw new HttpError(400, "Een instrument heeft geen naam");
  if (!key && !instrumentKey(id)) throw new HttpError(400, `Instrument "${id}" heeft geen instrument_id, en de naam heeft geen letters of cijfers om er een van te maken`);

  const fail = (field, expected) => {
    throw new HttpError(400, `Instrument ${id}: ${field} moet ${expected} zijn`);
  };
  const text = (value, field) => {
    if (value === undefined) return "";
    if (typeof value !== "string") fail(field, "tekst");
    return value;
  };
  const requiredText = (value, field) => {
    if (typeof value !== "string" || !value.trim()) fail(field, "een tekst die niet leeg is");
    return value.trim();
  };
  const points = (value, field) => {
    if (typeof value !== "number" || !(value >= 0 && value <= 100)) fail(field, "een getal van 0 tot en met 100");
    return value;
  };
  const oneOf = (value, field, allowed) => {
    if (!allowed.includes(value)) fail(field, `een van ${allowed.join(", ")}`);
    return value;
  };
  const someOf = (value, field, allowed) => {
    if (!Array.isArray(value) || !value.length || value.some((word) => !allowed.includes(word))) fail(field, `een lijst met een of meer van ${allowed.join(", ")}`);
    return [...value];
  };

  function piece(item, at) {
    if (!isObject(item)) fail(at, "een object");
    switch (item.type) {
      case "text":
      case "note":
        return { type: item.type, text: text(item.text, `${at}.text`) };
      case "list":
        if (item.ordered !== undefined && typeof item.ordered !== "boolean") fail(`${at}.ordered`, "true of false");
        if (!isTextList(item.items)) fail(`${at}.items`, "een lijst met teksten");
        return { type: "list", ordered: item.ordered === true, items: [...item.items] };
      case "table":
        if (item.header !== undefined && !isTextList(item.header)) fail(`${at}.header`, "een lijst met teksten");
        if (!Array.isArray(item.rows) || !item.rows.every(isTextList)) fail(`${at}.rows`, "een lijst met rijen van teksten");
        return { type: "table", header: [...(item.header || [])], rows: item.rows.map((row) => [...row]) };
      case "image":
        return { type: "image", file: requiredText(item.file, `${at}.file`), caption: text(item.caption, `${at}.caption`) };
      default:
        return fail(`${at}.type`, "text, list, table, image of note");
    }
  }

  function sections(list, at) {
    if (list === undefined) return [];
    if (!Array.isArray(list)) fail(at, "een lijst");
    return list.map((section, i) => {
      const place = `${at}[${i}]`;
      if (!isObject(section)) fail(place, "een object");
      if (section.pieces !== undefined && !Array.isArray(section.pieces)) fail(`${place}.pieces`, "een lijst");
      return {
        title: requiredText(section.title, `${place}.title`),
        label: text(section.label, `${place}.label`).trim(),
        pieces: (section.pieces || []).map((item, j) => piece(item, `${place}.pieces[${j}]`)),
        sections: sections(section.sections, `${place}.sections`),
      };
    });
  }

  const profile = input.profile;
  if (!isObject(profile)) fail("profile", "een object");
  if (!isObject(profile.intervention_reasons)) fail("profile.intervention_reasons", "een object");

  return {
    ...(key ? { instrument_id: key } : {}),
    name: requiredText(input.name, "name"),
    category: text(input.category, "category").trim(),
    profile: {
      intervention_reasons: Object.fromEntries(INTERVENTION_REASONS.map((reason) => [reason, points(profile.intervention_reasons[reason], `profile.intervention_reasons.${reason}`)])),
      roles: someOf(profile.roles, "profile.roles", ROLES),
      steering: points(profile.steering, "profile.steering"),
      legal_basis: oneOf(profile.legal_basis, "profile.legal_basis", LEGAL_BASES),
      stakeholders: someOf(profile.stakeholders, "profile.stakeholders", STAKEHOLDERS),
    },
    sections: sections(input.sections, "sections"),
  };
}

function checkInstrumentenkoffer(input) {
  if (!isObject(input) || !Array.isArray(input.instruments)) throw new HttpError(400, "Het bestand heeft geen lijst instruments");
  const instruments = input.instruments.map(checkInstrument);
  checkUniqueNames(instruments);
  const ids = instruments.map((instrument) => instrument.instrument_id).filter(Boolean);
  const double = ids.find((id, i) => ids.indexOf(id) !== i);
  if (double) throw new HttpError(400, `Instrument ${double} staat meer dan één keer in het bestand`);
  return { instruments };
}

module.exports = { INTERVENTION_REASONS, LEGAL_BASES, ROLES, STAKEHOLDERS, instrumentKey, plain, checkUniqueNames, checkInstrument, checkInstrumentenkoffer };
