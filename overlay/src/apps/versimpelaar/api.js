import { getLibreChatAuthToken } from "../../shared/librechat-api.js";
import { referenceFrom, withReference } from "../../shared/error-reference.js";

export const BASE = "/govchat-api/versimpelaar";
export class ApiError extends Error {
  constructor(status, code, reference = "") { super("Request failed"); this.status = status; this.code = code; this.reference = reference; }
}
export function errorMessage(error) {
  const codes = {
    WORKFLOW_UNAVAILABLE: "De vereenvoudigingsdienst was niet bereikbaar. Je tekst is niet verloren: probeer het over een paar minuten opnieuw.",
    WORKFLOW_TIMEOUT: "De vereenvoudigingsdienst reageerde te traag. Probeer het opnieuw, eventueel met een kortere tekst.",
    MODEL_UNAVAILABLE: "Het taalmodel was niet bereikbaar. Probeer het over een paar minuten opnieuw.",
    WORKFLOW_FAILED: "De vereenvoudigingsdienst gaf voor geen enkel tekstdeel een bruikbaar antwoord. Probeer het opnieuw of neem contact op met je beheerder.",
    SERVER_RESTARTED: "De server is opnieuw gestart. Deze verwerking is niet automatisch hervat. Je kunt opnieuw proberen.",
    SENTENCE_TOO_LONG: "Een zin of kop is te lang om veilig te verwerken. Deel deze op en probeer opnieuw.",
    FACT_CHECK_FAILED: "De automatische controle vond mogelijk een gewijzigde betekenis, feit, term of wetsverwijzing. Er is geen goedgekeurd resultaat. Controleer de bron en probeer opnieuw of herschrijf zelf.",
    INVALID_MODEL_OUTPUT: "De AI gaf geen bruikbaar antwoord. Er is geen goedgekeurd resultaat. Probeer later opnieuw.",
    INVALID_WORKFLOW_OUTPUT: "Het antwoord voldeed niet aan de vereiste controles. Er is geen goedgekeurd resultaat. Probeer later opnieuw.",
    TOO_MANY_CHUNKS: "De tekst bevat te veel tekstdelen. Verwerk een kleiner document.",
    INVALID_TERMS: "Gebruik maximaal 100 termen van 120 tekens, één per regel, zonder besturingstekens.",
    DISABLED: "Versimpelaar is uitgeschakeld. Neem contact op met je beheerder.",
    TEXT_ENCODING: "Dit tekstbestand is niet als UTF-8 opgeslagen. Sla het opnieuw op als UTF-8 of plak de tekst. Je huidige tekst blijft behouden.",
    ENCRYPTED_DOCUMENT: "Dit document is beveiligd. Upload een niet-versleutelde kopie of plak de volledige tekst. Je huidige tekst blijft behouden.",
    UNREADABLE_EXTRACTION: "De uitgelezen tekst is onvoldoende leesbaar. Exporteer het document opnieuw of plak de volledige tekst. Je huidige tekst blijft behouden.",
    INVALID_EXTRACTION: "De extractie bevat ongeldige besturingstekens. Exporteer het document opnieuw of plak de volledige tekst. Je huidige tekst blijft behouden.",
    EMPTY_EXTRACTION: "Het document bevat geen leesbare tekst. Je huidige tekst blijft behouden.",
    INCOMPLETE_EXTRACTION: "Niet alle documentinhoud kon veilig worden uitgelezen. Er is geen gedeeltelijke tekst opgeslagen. Je huidige tekst blijft behouden.",
    INPUT_TOO_LARGE: "De tekst overschrijdt de tekenlimiet. Er is niets ingekort. Je huidige tekst blijft behouden.",
    UPLOAD_TOO_LARGE: "Het bestand is leeg of overschrijdt de uploadlimiet. Je huidige tekst blijft behouden.",
    EXTRACTION_RESPONSE_TOO_LARGE: "Het document levert te veel extractiegegevens op. Er is niets ingekort. Je huidige tekst blijft behouden.",
    EXTRACTION_TIMEOUT: "Het uitlezen duurde te lang. Probeer opnieuw of plak de volledige tekst. Je huidige tekst blijft behouden.",
    EXTRACTION_UNAVAILABLE: "Documentextractie is tijdelijk niet bereikbaar. Probeer later opnieuw. Je huidige tekst blijft behouden.",
    EXTRACTION_FAILED: "Het document kon niet volledig en leesbaar worden uitgelezen. Exporteer het opnieuw of plak de volledige tekst. Je huidige tekst blijft behouden.",
    EXTRACTOR_BUSY: "Documentextractie is bezet. Wacht even en probeer opnieuw. Je huidige tekst blijft behouden.",
  };
  const statuses = {
    400: "Controleer de tekst en de te behouden termen. Een heel lange zin of kop moet je zelf opdelen.",
    401: "Je sessie is verlopen. Log opnieuw in om verder te gaan.",
    403: "Dit verzoek is niet toegestaan. Open Versimpelaar via dezelfde GovChat-omgeving.",
    404: "Dit item bestaat niet meer, is verlopen of is niet beschikbaar voor jouw account.",
    413: "De tekst of het bestand is te groot. Maak de invoer kleiner en probeer opnieuw.",
    415: "Dit bestandsformaat wordt niet ondersteund. Gebruik PDF, DOCX, DOC, ODT, TXT of RTF.",
    422: "Er kon geen bruikbare tekst worden gelezen. Controleer of het document leesbaar en niet beveiligd is.",
    429: "Er zijn te veel verzoeken of opgeslagen bestanden. Wacht even of verwijder een oud bestand voordat je opnieuw probeert.",
    502: "De verwerking kon niet veilig worden afgerond. Er is geen goedgekeurd resultaat. Probeer later opnieuw.",
    503: "Versimpelaar is tijdelijk niet beschikbaar. Probeer later opnieuw of neem contact op met je beheerder.",
  };
  // Bij een fout van de server: de referentiecode voor een melding bij de helpdesk.
  return withReference(codes[error?.code] || statuses[error?.status] || "De verbinding of verwerking is onderbroken. Er is geen nieuw goedgekeurd resultaat. Controleer de status voordat je opnieuw probeert.", error);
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
    }
    catch (error) {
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
  if (!config?.formats?.includes(extension)) return "Kies een PDF-, DOCX-, DOC-, ODT-, TXT- of RTF-bestand.";
  if (!file.size) return "Dit bestand is leeg. Kies een bestand met tekst.";
  if (file.size > config.maxUploadBytes) return `Het bestand is te groot. Maximaal ${Math.round(config.maxUploadBytes / 1024 / 1024 * 10) / 10} MB.`;
  return "";
}
export function parseTerms(value) {
  const terms = [...new Set(String(value).split(/\r?\n/).map(term => term.trim()).filter(Boolean))];
  if (terms.length > 100 || terms.some(term => term.length > 120 || /[\x00-\x1f]/.test(term))) throw new ApiError(400, "INVALID_TERMS");
  return terms;
}
