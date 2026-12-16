import { getLibreChatAuthToken } from "../../shared/librechat-api.js";
import { referenceFrom, withReference } from "../../shared/error-reference.js";

export const BASE = "/govchat-api/vertaler";
export class ApiError extends Error {
  constructor(status, code, reference = "") { super("Request failed"); this.status = status; this.code = code; this.reference = reference; }
}
const KEPT = " Je huidige tekst blijft behouden.";
export function errorMessage(error) {
  const codes = {
    MODEL_UNAVAILABLE: "Het taalmodel was niet bereikbaar. Je tekst is niet verloren: probeer het over een paar minuten opnieuw.",
    MODEL_NOT_CONFIGURED: "De Vertaler is nog niet ingesteld. Neem contact op met je beheerder.",
    TRANSLATION_FAILED: "Het vertalen is niet gelukt. Probeer het opnieuw of neem contact op met je beheerder.",
    INVALID_RESULT: "Het antwoord van het taalmodel voldeed niet aan de controles. Er is geen vertaling opgeslagen. Probeer het opnieuw.",
    SERVER_RESTARTED: "De server is opnieuw gestart. Deze vertaling is niet automatisch hervat. Je kunt het opnieuw proberen.",
    TOO_MANY_CHUNKS: "De tekst bevat te veel tekstdelen. Vertaal een kleiner document.",
    INVALID_LANGUAGE: "Deze taal wordt niet meer aangeboden. Kies een andere taal.",
    SAME_LANGUAGE: "De brontaal en de doeltaal zijn gelijk. Kies een andere doeltaal.",
    INVALID_TERMS: "Gebruik maximaal 100 woorden van 120 tekens, één per regel.",
    QUEUE_FULL: "Er lopen al twee vertalingen van jou, of het is erg druk. Wacht tot er een klaar is.",
    DISABLED: "De Vertaler is uitgeschakeld. Neem contact op met je beheerder.",
    ENCRYPTED_DOCUMENT: "Dit document is beveiligd. Upload een kopie zonder wachtwoord of plak de tekst." + KEPT,
    UNREADABLE_DOCUMENT: "De tekst in dit document is niet goed leesbaar. Plak de tekst of gebruik een andere versie." + KEPT,
    EMPTY_DOCUMENT: "Er staat geen leesbare tekst in dit document." + KEPT,
    DOCUMENT_TOO_LARGE: "Er staat te veel tekst in dit document, of het bestand is te groot." + KEPT,
    INPUT_TOO_LARGE: "De tekst overschrijdt de tekenlimiet. Er is niets ingekort." + KEPT,
    UPLOAD_TOO_LARGE: "Het bestand is leeg of te groot." + KEPT,
    UNSUPPORTED_FORMAT: "Dit bestandstype wordt niet ondersteund." + KEPT,
    UNSUPPORTED_DOCUMENT: "Dit bestandstype wordt niet ondersteund." + KEPT,
    UPLOAD_LIMIT: "Je hebt het maximale aantal uploads bereikt. Verwijder eerst een oude upload onder Mijn uploads." + KEPT,
    EXTRACTION_NOT_CONFIGURED: "Deze omgeving kan alleen tekstbestanden uitlezen. Plak de tekst of vraag je beheerder om documentverwerking." + KEPT,
    EXTRACTION_TIMEOUT: "Het uitlezen duurde te lang. Probeer het opnieuw of plak de tekst." + KEPT,
    EXTRACTION_UNAVAILABLE: "Documenten uitlezen is tijdelijk niet beschikbaar. Probeer het later opnieuw." + KEPT,
    EXTRACTION_FAILED: "Het document kon niet worden uitgelezen. Gebruik een leesbaar document zonder wachtwoord." + KEPT,
    EXTRACTOR_BUSY: "Er worden op dit moment veel documenten uitgelezen. Wacht even en probeer het opnieuw." + KEPT,
  };
  const statuses = {
    400: "Controleer de tekst, de talen en de woorden die onvertaald moeten blijven.",
    401: "Je sessie is verlopen. Log opnieuw in om verder te gaan.",
    403: "Dit verzoek is niet toegestaan. Open de Vertaler via dezelfde GovChat-omgeving.",
    404: "Dit item bestaat niet meer, is verlopen of is niet beschikbaar voor jouw account.",
    413: "De tekst of het bestand is te groot. Maak de invoer kleiner en probeer het opnieuw.",
    415: "Dit bestandstype wordt niet ondersteund.",
    422: "Er kon geen bruikbare tekst worden gelezen. Controleer of het document leesbaar en niet beveiligd is.",
    429: "Er zijn te veel verzoeken. Wacht even voordat je het opnieuw probeert.",
    503: "De Vertaler is tijdelijk niet beschikbaar. Probeer het later opnieuw of neem contact op met je beheerder.",
  };
  // Bij een fout van de server: de referentiecode voor een melding bij de helpdesk.
  return withReference(codes[error?.code] || statuses[error?.status] || "De verbinding of verwerking is onderbroken. Controleer de status voordat je het opnieuw probeert.", error);
}
export function createApi(fetcher = globalThis.fetch, tokenProvider = force => getLibreChatAuthToken(force)) {
  async function request(path, options = {}) {
    let response;
    const init = { credentials: "include", cache: "no-store", ...options };
    try {
      // Every request carries the shared, cached LibreChat access token; the
      // server checks it at LibreChat, so logging out or blocking an account
      // takes effect within a minute. Only an explicit authentication
      // rejection gets one fresh token and one retry, never an uncertain write.
      const withToken = async force => ({ ...init, headers: { ...init.headers, Authorization: `Bearer ${await tokenProvider(force)}` } });
      response = await fetcher(BASE + path, await withToken(false));
      if (response.status === 401 && !options.signal?.aborted) {
        response = await fetcher(BASE + path, await withToken(true));
      }
    } catch (error) {
      if (/sessie|sessietoken|Log opnieuw in/i.test(error?.message || "")) throw new ApiError(401, "UNAUTHORIZED");
      throw error;
    }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.ok !== true) throw new ApiError(response.status, data?.error?.code || "INVALID_RESPONSE", referenceFrom(response));
    return data;
  }
  const id = value => encodeURIComponent(value);
  const json = (method, body, signal) => ({ method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return {
    config: signal => request("/config", { signal }),
    jobs: signal => request("/jobs", { signal }),
    history: signal => request("/history", { signal }),
    uploads: signal => request("/uploads", { signal }),
    job: (value, signal) => request(`/jobs/${id(value)}`, { signal }),
    entry: (value, signal) => request(`/history/${id(value)}`, { signal }),
    start: (body, signal) => request("/jobs", json("POST", body, signal)),
    cancel: (value, signal) => request(`/jobs/${id(value)}/cancel`, { method: "POST", signal }),
    rename: (value, title, signal) => request(`/history/${id(value)}`, json("PATCH", { title }, signal)),
    remove: (kind, value, signal) => {
      if (!["history", "jobs", "uploads"].includes(kind)) throw new Error("Invalid resource");
      return request(`/${kind}/${id(value)}`, { method: "DELETE", signal });
    },
    upload: (file, signal) => request("/uploads", {
      method: "POST", signal, body: file,
      headers: { "Content-Type": file.type || "application/octet-stream", "X-Filename": encodeURIComponent(file.name) },
    }),
  };
}
export function validateFile(file, config) {
  const extension = String(file?.name || "").split(".").pop().toLowerCase();
  if (!config?.formats?.includes(extension)) return `Kies een bestand van dit type: ${(config?.formats || []).join(", ")}.`;
  if (!file.size) return "Dit bestand is leeg. Kies een bestand met tekst.";
  if (file.size > config.maxUploadBytes) return `Het bestand is te groot. Maximaal ${Math.round(config.maxUploadBytes / 1024 / 1024 * 10) / 10} MB.`;
  return "";
}
export function parseTerms(value) {
  const terms = [...new Set(String(value).split(/\r?\n/).map(term => term.trim()).filter(Boolean))];
  if (terms.length > 100 || terms.some(term => term.length > 120 || /[\x00-\x1f]/.test(term))) throw new ApiError(400, "INVALID_TERMS");
  return terms;
}
// "Waarschuwing" shown with a part: which kind of attention it needs.
export function warningKind(warning) {
  if (/niet vertaald en staat er nog/.test(warning)) return "original";
  if (/niet veranderd/.test(warning)) return "info";
  return "review";
}
