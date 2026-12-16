// Referentiecode bij een foutmelding.
//
// De proxy geeft elk verzoek een code van tien tekens (header X-Request-Id).
// Bij een fout van de server toont de app die code, zodat de gebruiker hem bij
// een melding kan noemen en de helpdesk de fout terugvindt in GovChat Admin
// (Foutmeldingen). De code zegt niets over de gebruiker. De beheerder kan het
// tonen uitzetten; dat staat in /govchat-overlay/error-reference.json.
export const REFERENCE_FORMAT = /^[0-9a-f]{10}$/;
const CONFIG_URL = "/govchat-overlay/error-reference.json";
let enabled = true;
let loading = null;

export function loadReferenceSetting(fetcher = globalThis.fetch) {
  if (loading) return loading;
  loading = Promise.resolve()
    .then(() => fetcher(CONFIG_URL, { cache: "no-store", credentials: "same-origin" }))
    .then(response => (response && response.ok ? response.json() : null))
    .then(data => { if (data && data.enabled === false) enabled = false; })
    .catch(() => {});
  return loading;
}
// Alleen voor tests.
export function setReferenceEnabled(value) { enabled = value !== false; loading = Promise.resolve(); }

export function referenceFrom(response) {
  const value = String(response?.headers?.get?.("x-request-id") || "").trim().toLowerCase();
  return REFERENCE_FORMAT.test(value) ? value : "";
}
// Een code hoort bij een fout van de server (status 500 of hoger) of bij een
// taak die op de server mislukte. Bij invoerfouten, een verlopen sessie of
// "te druk" helpt een code de gebruiker niet.
export function showsReference(error) {
  if (!enabled || !REFERENCE_FORMAT.test(String(error?.reference || ""))) return false;
  const status = Number(error?.status);
  return !(status > 0 && status < 500);
}
export function referenceSentence(reference) {
  return `Referentiecode: ${reference}. Noem deze code bij een melding.`;
}
export function withReference(message, error) {
  return showsReference(error) ? `${message} ${referenceSentence(error.reference)}` : message;
}

// Een fout die niet in GovChat Admin ontstond (de chat, het Beleidskompas):
// meld de code, zodat de helpdesk hem onder Foutmeldingen vindt. Alleen code,
// onderdeel en status; geen tekst uit het gesprek.
export function reportReference(fetcher, { reference, part, status = null }) {
  if (!REFERENCE_FORMAT.test(String(reference || ""))) return Promise.resolve();
  return Promise.resolve()
    .then(() => fetcher("/govchat-api/error-references", {
      method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
      body: JSON.stringify({ reference, part, status: Number.isInteger(status) ? status : null }),
    }))
    .catch(() => {});
}

if (typeof window !== "undefined" && typeof window.fetch === "function") loadReferenceSetting(window.fetch.bind(window));
