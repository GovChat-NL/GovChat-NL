"use strict";
// De versie van GovChat-NL die deze server draait (zie docs/releases.md).
// Compose legt het bestand VERSION uit de checkout in de container. Er staat
// geen geheim in, dus het mag op de statuspagina en in de zijbalk.
const fs = require("fs");
const path = require("path");

const DEFAULT_FILE = path.join(__dirname, "..", "VERSION");
// Kalenderversie JJ.MM.patch (zoals Ubuntu), met -dev op de ontwikkelbranch. Andere inhoud tonen we niet.
const PATTERN = /^\d{2}\.(?:0[1-9]|1[0-2])\.(?:0|[1-9]\d*)(?:-dev)?$/;

function parseVersion(text) {
  const value = String(text || "").trim();
  if (!PATTERN.test(value)) return null;
  return { version: value, development: value.endsWith("-dev") };
}

function readVersion(file = DEFAULT_FILE) {
  try {
    return parseVersion(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Korte tekst voor beheerders: "26.12.0", "27.03.0-dev (ontwikkelversie)" of "onbekend". */
function versionLabel(info) {
  if (!info) return "onbekend";
  return info.development ? `${info.version} (ontwikkelversie)` : info.version;
}

module.exports = { DEFAULT_FILE, PATTERN, parseVersion, readVersion, versionLabel };
