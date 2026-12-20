// Persoonsgegevens verbergen in de chat: de regels zonder pagina.
//
// Een bericht gaat met placeholders zoals [PERSOON_1] naar het taalmodel; de
// browser onthoudt welke waarde bij welke placeholder hoort en zet de echte
// waarde terug in wat de gebruiker ziet. Die koppeling staat alleen in het
// geheugen van dit tabblad (zie createMasker) en wordt nergens opgeslagen.
//
// Welke tekst een persoonsgegeven is, bepaalt de detectieservice van de app
// Anonimiseren (dezelfde regels en namenlijsten). localHits hieronder is
// alleen het vangnet als die service niet bereikbaar is: vaste vormen zoals
// e-mailadressen, rekeningnummers en postcodes, en een naam direct na "de heer"
// of "mevrouw". Zie docs/persoonsgegevens-verbergen.md.

// Soort gegeven (zoals de detectieservice ze noemt) en het woord in de placeholder.
export const LABELS = Object.freeze({
  naam: "PERSOON", adres: "ADRES", telefoon: "TELEFOON", email: "EMAIL", bsn: "BSN",
  iban: "REKENING", kenteken: "KENTEKEN", geboortedatum: "GEBOORTEDATUM", nummer: "NUMMER",
});
// Hoe de chat het aantal noemt, enkelvoud en meervoud.
export const KIND_WORDS = Object.freeze({
  naam: ["naam", "namen"], adres: ["adres", "adressen"], telefoon: ["telefoonnummer", "telefoonnummers"],
  email: ["e-mailadres", "e-mailadressen"], bsn: ["BSN", "BSN's"], iban: ["rekeningnummer", "rekeningnummers"],
  kenteken: ["kenteken", "kentekens"], geboortedatum: ["geboortedatum", "geboortedatums"], nummer: ["persoonlijk nummer", "persoonlijke nummers"],
});
const LABEL_SET = new Set(Object.values(LABELS));
// [PERSOON_1], ook zoals een model hem soms terugschrijft: [persoon 1], [ PERSOON-1 ].
const BRACKETED = /\[\s*([A-Za-z]{3,14})[ _-]?(\d{1,4})\s*\]/g;
// PERSOON_1 zonder haken, alleen precies zo geschreven.
const BARE = /(?<![\p{L}\p{N}_[])([A-Z]{3,14})_(\d{1,4})(?![\p{L}\p{N}_])/gu;
// Snelle voorcontrole of een tekst een placeholder kan bevatten.
export const HINT = /[A-Za-z]{3,14}[ _-]?\d/;

// Eén vaste schrijfwijze per placeholder.
const canonical = (label, number) => `${label.toUpperCase()}_${Number(number)}`;

// Plaatsen van placeholders die al in de tekst staan (bijvoorbeeld bij een
// bewerkt bericht): daarin wordt niets opnieuw vervangen.
function placeholderRanges(text) {
  const ranges = [];
  for (const match of text.matchAll(BRACKETED)) if (LABEL_SET.has(match[1].toUpperCase())) ranges.push([match.index, match.index + match[0].length]);
  for (const match of text.matchAll(BARE)) if (LABEL_SET.has(match[1])) ranges.push([match.index, match.index + match[0].length]);
  return ranges;
}

// Hits van de service en van het vangnet samen: langste eerst, zonder overlap,
// zonder witruimte of leestekens aan de randen.
export function chooseHits(text, ...lists) {
  const taken = placeholderRanges(text);
  const chosen = [];
  const all = lists.flat().filter((hit) => hit && Object.hasOwn(LABELS, hit.kind)
    && Number.isInteger(hit.start) && Number.isInteger(hit.end) && hit.start >= 0 && hit.end <= text.length && hit.start < hit.end);
  all.sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start);
  for (let { start, end, kind } of all) {
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /[\s,;:]/.test(text[end - 1])) end--;
    if (end - start < 2 || taken.some(([a, b]) => start < b && end > a)) continue;
    taken.push([start, end]);
    chosen.push({ start, end, kind });
  }
  return chosen.sort((a, b) => a.start - b.start);
}

// --- Vangnet: vaste vormen ---------------------------------------------------
const EMAIL = /(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?![\w-])/g;
const IBAN = /(?<![A-Za-z0-9])[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,3})?(?![A-Za-z0-9])/g;
const PHONE = /(?<![A-Za-z\d+])(?:\+31[ -]?(?:\(0\)[ -]?)?|0031[ -]?|0)[1-9](?:[ .-]?\d){8}(?![A-Za-z\d])/g;
const BSN = /(?:bsn|burgerservicenummer|sofinummer|sofi-nummer)(?:[- ]?nummer)?\s*(?:is|:)?\s*(\d(?:[ .]?\d){7,8})(?!\d)/dgi;
const POSTCODE = /(?<![\p{L}\p{N}])[1-9]\d{3} ?(?!SA|SD|SS)[A-Z]{2}(?![\p{L}\p{N}])/gu;
const ADDRESSED = /(?<!\p{L})(?:de heer|dhr\.?|meneer|mevrouw|mevr\.?|mw\.?)\s+((?:[A-Z]\.\s?){0,6}(?:(?:van|de|der|den|ter|ten|het)\s+){0,3}\p{Lu}[\p{Ll}'’]+(?:-\p{Lu}[\p{Ll}'’]+)?)/dgu;

export function validIban(value) {
  const compact = String(value).replace(/ /g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{8,30}$/.test(compact)) return false;
  const moved = compact.slice(4) + compact.slice(0, 4);
  let rest = 0;
  for (const ch of moved) {
    const digits = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const digit of digits) rest = (rest * 10 + Number(digit)) % 97;
  }
  return rest === 1;
}
// Elfproef van het BSN (acht cijfers krijgen een nul ervoor).
export function validBsn(value) {
  const digits = String(value).replace(/\D/g, "").padStart(9, "0");
  if (digits.length !== 9) return false;
  let sum = 0;
  for (let i = 0; i < 8; i++) sum += Number(digits[i]) * (9 - i);
  sum -= Number(digits[8]);
  return sum % 11 === 0 && digits !== "000000000";
}

export function localHits(text) {
  const hits = [];
  const add = (start, end, kind) => hits.push({ start, end, kind });
  for (const m of text.matchAll(EMAIL)) add(m.index, m.index + m[0].length, "email");
  for (const m of text.matchAll(IBAN)) {
    // Het patroon kan doorlopen in een kort woord erna; laat groepen vallen tot het nummer klopt.
    let value = m[0];
    while (value && !validIban(value) && value.includes(" ")) value = value.slice(0, value.lastIndexOf(" "));
    if (validIban(value)) add(m.index, m.index + value.length, "iban");
  }
  for (const m of text.matchAll(PHONE)) add(m.index, m.index + m[0].length, "telefoon");
  for (const m of text.matchAll(BSN)) if (validBsn(m[1])) add(m.indices[1][0], m.indices[1][1], "bsn");
  for (const m of text.matchAll(POSTCODE)) add(m.index, m.index + m[0].length, "adres");
  for (const m of text.matchAll(ADDRESSED)) add(m.indices[1][0], m.indices[1][1], "naam");
  return hits;
}

// --- De koppeling placeholder ↔ waarde ------------------------------------------
// Dezelfde waarde krijgt in dit tabblad steeds dezelfde placeholder, ook in een
// volgend bericht, zodat het model ziet dat het om dezelfde persoon gaat.
const sameValue = (kind, value) => {
  const text = String(value).normalize("NFKC").toLowerCase();
  return `${kind}\u0000${kind === "naam" || kind === "adres" ? text.replace(/\s+/g, " ").trim() : text.replace(/[\s.-]/g, "")}`;
};

export function createMasker() {
  const byValue = new Map();
  const byPlaceholder = new Map();
  const counters = new Map();

  function placeholderFor(kind, value) {
    const key = sameValue(kind, value);
    let name = byValue.get(key);
    if (!name) {
      const label = LABELS[kind];
      const number = (counters.get(label) || 0) + 1;
      counters.set(label, number);
      name = canonical(label, number);
      byValue.set(key, name);
      byPlaceholder.set(name, value);
    }
    return name;
  }

  // De tekst voor het model en wat er is vervangen.
  function mask(text, hits) {
    const replaced = [];
    let out = "", at = 0;
    for (const hit of chooseHits(text, hits)) {
      const value = text.slice(hit.start, hit.end);
      const name = placeholderFor(hit.kind, value);
      out += `${text.slice(at, hit.start)}[${name}]`;
      at = hit.end;
      replaced.push({ kind: hit.kind, value, placeholder: `[${name}]` });
    }
    return { text: out + text.slice(at), replaced };
  }

  // De echte waarden terug. Een placeholder die dit tabblad niet kent, blijft staan.
  function unmask(text) {
    if (!byPlaceholder.size || typeof text !== "string" || !HINT.test(text)) return text;
    return text
      .replace(BRACKETED, (whole, label, number) => byPlaceholder.get(canonical(label, number)) ?? whole)
      .replace(BARE, (whole, label, number) => byPlaceholder.get(canonical(label, number)) ?? whole);
  }

  return { mask, unmask, get size() { return byPlaceholder.size; } };
}

// --- Verzoeken van de chat --------------------------------------------------------
// Verzoeken waarmee LibreChat een nieuw bericht naar het model stuurt. Een
// verzoek zonder tekstveld (afbreken, status) laat maskBody ongemoeid.
export function isChatSend(method, url) {
  if (String(method || "GET").toUpperCase() !== "POST") return false;
  let path;
  try { path = new URL(url, globalThis.location?.href || "http://localhost/").pathname; } catch { return false; }
  if (/^\/api\/agents\/chat\/(stream|abort|status|active)(\/|$)/.test(path)) return false;
  return /^\/api\/(agents\/chat|ask|edit|assistants\/chat)(\/|$)/.test(path);
}

// De body van zo'n verzoek met de tekst gemaskeerd. Zonder bruikbare tekst komt
// de body ongewijzigd terug (report null).
export async function maskBody(body, maskText) {
  let payload;
  try { payload = JSON.parse(body); } catch { return { body, report: null }; }
  if (!payload || typeof payload !== "object" || typeof payload.text !== "string" || !payload.text.trim()) return { body, report: null };
  const result = await maskText(payload.text);
  const next = { ...payload, text: result.text };
  const files = Array.isArray(payload.files) ? payload.files.length : 0;
  return { body: JSON.stringify(next), report: { ...result, files } };
}

// "2 namen en 1 e-mailadres"
export function describeCounts(replaced) {
  const counts = new Map();
  for (const item of replaced) counts.set(item.kind, (counts.get(item.kind) || 0) + 1);
  const parts = [...counts].map(([kind, n]) => `${n} ${(KIND_WORDS[kind] || [kind, kind])[n === 1 ? 0 : 1]}`);
  return parts.length > 1 ? `${parts.slice(0, -1).join(", ")} en ${parts.at(-1)}` : parts[0] || "";
}
