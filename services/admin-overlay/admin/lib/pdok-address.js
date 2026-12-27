"use strict";

// Het juiste adres kiezen uit de resultaten van de PDOK Locatieserver.
// De bron sorteert op een eigen score. Bij "Limburglaan 10 Maastricht" staat daardoor "Limburglaan 5B-10"
// boven "Limburglaan 10", en bij "Markt 1 Sittard" staat "Oude Markt 1A-1" boven "Markt 1". Wie alleen het
// eerste resultaat neemt, zoekt dan op het verkeerde pand. Deze module leest straat en huisnummer uit de
// vraag en kiest het resultaat dat daar precies bij past. Vindt hij dat niet, dan zegt hij dat erbij.

const POSTCODE = /(?<![\p{L}\p{N}])(\d{4})\s?([A-Za-z]{2})(?![\p{L}\p{N}])/u;
// Huisnummer met een letter eraan vast (3a) en een toevoeging na een streepje (10-TR, 5B-10).
const NUMBER = /(?<![\p{L}\p{N}])(\d{1,5})([A-Za-z]{0,2})(?:-([\p{L}\p{N}]{1,6}))?(?![\p{L}\p{N}])/gu;

const fold = (value) => String(value || "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("nl")
  .replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const suffixOf = (letter, addition) => `${letter || ""}${addition || ""}`.toLocaleLowerCase("nl");

// Straat, huisnummer, postcode en plaats uit een adres zoals een gebruiker het typt. Zonder huisnummer: null.
function parseAddressQuery(query) {
  if (typeof query !== "string") return null;
  let rest = query;
  let postcode = null;
  const code = POSTCODE.exec(rest);
  if (code) {
    postcode = `${code[1]}${code[2].toUpperCase()}`;
    rest = `${rest.slice(0, code.index)} ${rest.slice(code.index + code[0].length)}`;
  }
  // Het laatste getal is het huisnummer: in "Plein 1992 1" hoort 1992 bij de straatnaam.
  const numbers = [...rest.matchAll(NUMBER)];
  const found = numbers[numbers.length - 1];
  if (!found) return null;
  const street = fold(rest.slice(0, found.index));
  const place = fold(rest.slice(found.index + found[0].length)).split(" ").filter(Boolean);
  // Alleen een getal, zonder straat of postcode, is geen adres.
  if (!street && !postcode) return null;
  return { street, number: found[1].replace(/^0+(?=\d)/, ""), suffix: suffixOf(found[2], found[3]), postcode, place };
}

// De weergavenaam van een adres bij PDOK: "Limburglaan 5B-10, 6221SH Maastricht".
function parseDisplayName(name) {
  const head = String(name || "").split(",")[0].trim();
  const match = /^(.*?)\s+(\d+)(\S*)$/u.exec(head);
  if (!match) return null;
  return { street: fold(match[1]), number: match[2], suffix: match[3].replace(/-/g, "").toLocaleLowerCase("nl") };
}

// Past dit resultaat precies bij het gevraagde adres? topHit: PDOK zet dit resultaat zelf bovenaan. Dan mogen
// de straat en de plaats anders gespeld zijn (Burg. Cortenstraat tegenover Burgemeester Cortenstraat), zolang
// het huisnummer en de postcode kloppen.
function matchesAddress(wanted, doc, { topHit = false } = {}) {
  if (!doc || doc.type !== "adres") return false;
  const shown = parseDisplayName(doc.weergavenaam);
  if (!shown || shown.number !== wanted.number || shown.suffix !== wanted.suffix) return false;
  const haystack = ` ${fold(`${doc.weergavenaam} ${doc.gemeentenaam || ""}`)} `;
  if (wanted.postcode && !haystack.includes(` ${wanted.postcode.toLocaleLowerCase("nl")} `)) return false;
  if (topHit) return true;
  if (wanted.street && shown.street !== wanted.street) return false;
  return wanted.place.every((word) => haystack.includes(` ${word} `));
}

// search(extra) haalt resultaten op; extra is null of { huisnummer } voor een gerichte tweede vraag.
// Geeft { hit, exact }: exact is true (het gevraagde adres), false (er is een huisnummer gevraagd dat niet
// precies is gevonden; hit is dan het beste resultaat van de bron) of null (de vraag had geen huisnummer).
async function findAddress(query, search) {
  const wanted = parseAddressQuery(query);
  const first = await search(null);
  if (!wanted) return { hit: first[0] || null, exact: null };
  let hit = first.find((doc) => matchesAddress(wanted, doc));
  if (hit) return { hit, exact: true };
  if (matchesAddress(wanted, first[0], { topHit: true })) return { hit: first[0], exact: true };
  const second = await search({ huisnummer: wanted.number });
  hit = second.find((doc) => matchesAddress(wanted, doc));
  if (hit) return { hit, exact: true };
  return { hit: first[0] || null, exact: false };
}

const INEXACT_NOTE = "Het adres met dit huisnummer is niet precies gevonden bij PDOK. Er is gezocht op de plek die hier als gevonden staat; controleer of dat de bedoelde plek is en vraag anders om de postcode.";

module.exports = { parseAddressQuery, parseDisplayName, matchesAddress, findAddress, INEXACT_NOTE };
