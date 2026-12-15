"use strict";

/**
 * Reads the instrument profiles from instrument_profielen_scoremodel.csv,
 * next to this file.
 *
 * An instrument profile is what that file says about one policy instrument:
 * its name and the five things score.js compares a case with. Replace the
 * CSV file to use a newer version of the profiles.
 */

const fs = require("node:fs");
const path = require("node:path");

const { parse } = require("csv-parse/sync");

const PROFILES_FILE = path.join(__dirname, "instrument_profielen_scoremodel.csv");

// The words a profile can use. An answer about a case uses the same words.
const INTERVENTION_REASONS = ["marktfalen", "publiek_goed_dienst", "sociale_rechtvaardigheid", "externe_effecten", "bescherming_burgers"];
const LEGAL_BASES = ["wettelijk", "bovenwettelijk", "beide"];
const STAKEHOLDERS = ["inwoners", "bedrijven_instellingen", "gemeenten_overheden"];

// The roles from the lightest to the heaviest.
const ROLES = ["faciliteren", "stimuleren", "regisseren", "reguleren"];

// The columns of the file that a profile is made of.
const COLUMNS = [
  "instrument_id",
  "instrument",
  "categorie",
  ...INTERVENTION_REASONS,
  "rolprofiel",
  "sturing_op_doelrealisatie_score",
  "wettelijke_en_provinciale_kaders",
  "belanghebbenden",
];

/** The words of a field like "faciliteren, regisseren". */
function wordsIn(field) {
  return field.split(",").map((word) => word.trim()).filter(Boolean);
}

/** The profile in one row of the file. Throws when a value in the row is
 *  not a value the scoring knows, such as a misspelled role. */
function profileOf(row) {
  const fail = (column, expected) => {
    throw new Error(`The profile "${row.instrument_id}" has "${row[column]}" in the column "${column}". Expected ${expected}.`);
  };

  const points = (column) => {
    const number = Number(row[column]);
    if (row[column] === "" || !(number >= 0 && number <= 100)) fail(column, "a number from 0 to 100");
    return number;
  };

  const oneOf = (column, allowed) => {
    if (!allowed.includes(row[column])) fail(column, `one of ${allowed.join(", ")}`);
    return row[column];
  };

  const someOf = (column, allowed) => {
    const words = wordsIn(row[column]);
    if (!words.length || words.some((word) => !allowed.includes(word))) fail(column, `one or more of ${allowed.join(", ")}`);
    return words;
  };

  return {
    instrument_id: row.instrument_id,
    instrument: row.instrument,
    category: row.categorie,
    // The points the instrument gets for each reason for government intervention.
    intervention_reasons: Object.fromEntries(INTERVENTION_REASONS.map((reason) => [reason, points(reason)])),
    // The roles the instrument fits best.
    roles: someOf("rolprofiel", ROLES),
    // How actively the province steers with the instrument, from 0 (very passive) to 100 (very active).
    steering: points("sturing_op_doelrealisatie_score"),
    legal_basis: oneOf("wettelijke_en_provinciale_kaders", LEGAL_BASES),
    // The stakeholders the instrument is meant for.
    stakeholders: someOf("belanghebbenden", STAKEHOLDERS),
  };
}

/** The profiles in the text of the profiles file, one for each instrument.
 *  Throws when the file is not what the scoring expects. A wrong file is
 *  then noticed when the file is read, not when an agent asks for scores. */
function parseInstrumentProfiles(csvText) {
  // A spreadsheet program with Dutch settings saves the file with semicolons
  // between the fields. No column name has a comma or a semicolon.
  const delimiter = csvText.split("\n", 1)[0].includes(";") ? ";" : ",";
  const rows = parse(csvText, { columns: true, bom: true, delimiter, skip_empty_lines: true });

  const missing = COLUMNS.filter((column) => !rows.length || !(column in rows[0]));
  if (missing.length) throw new Error(`The instrument profiles have no column ${missing.join(", ")}`);

  return rows.map(profileOf);
}

function readInstrumentProfiles() {
  return parseInstrumentProfiles(fs.readFileSync(PROFILES_FILE, "utf8"));
}

module.exports = { INTERVENTION_REASONS, LEGAL_BASES, ROLES, STAKEHOLDERS, parseInstrumentProfiles, readInstrumentProfiles };
