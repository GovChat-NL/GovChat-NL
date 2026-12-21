import { getLibreChatAuthToken } from "../../shared/librechat-api.js";
import { referenceFrom, withReference } from "../../shared/error-reference.js";

export const BASE = "/govchat-api/anonimiseren";
export class ApiError extends Error {
  constructor(status, code, reference = "") { super("Request failed"); this.status = status; this.code = code; this.reference = reference; }
}
export function errorMessage(error) {
  const codes = {
    DISABLED: "Anonimiseren is uitgeschakeld. Neem contact op met je beheerder.",
    SERVICE_UNAVAILABLE: "De detectieservice is niet bereikbaar. Probeer het over een paar minuten opnieuw of neem contact op met je beheerder.",
    ANALYSIS_FAILED: "Het document kon niet worden doorzocht. Probeer het opnieuw.",
    SERVER_RESTARTED: "De server is opnieuw gestart terwijl dit document werd doorzocht. Je kunt het opnieuw proberen.",
    UNSUPPORTED_FORMAT: "Dit bestand is geen PDF, afbeelding, Word-document of e-mail. Sla het eerst op als PDF en upload het opnieuw.",
    CONVERTER_MISSING: "Word-documenten kunnen in deze installatie niet worden gelezen. Sla het document op als PDF en upload het opnieuw.",
    CONVERSION_FAILED: "Dit document kon niet naar PDF worden omgezet. Sla het in Word op als PDF en upload het opnieuw.",
    ENCRYPTED_DOCUMENT: "Dit document is beveiligd met een wachtwoord. Upload een kopie zonder beveiliging.",
    UNREADABLE_DOCUMENT: "Dit bestand kan niet worden gelezen. Mogelijk is het beschadigd.",
    EMPTY_DOCUMENT: "Dit bestand heeft geen pagina's.",
    TOO_MANY_PAGES: "Dit document heeft te veel pagina's. Splits het in delen.",
    PAGE_TOO_LARGE: "Een pagina of afbeelding in dit bestand is te groot om te verwerken.",
    UPLOAD_TOO_LARGE: "Het bestand is leeg of te groot.",
    HISTORY_FULL: "Je hebt het maximale aantal documenten bereikt. Verwijder eerst een document dat je niet meer nodig hebt.",
    QUEUE_FULL: "Er worden al veel documenten doorzocht. Wacht tot er een klaar is.",
    OPEN_PROPOSALS: "Er staan nog voorstellen open. Beoordeel ze eerst, zodat niets ongezien wordt gelakt of vrijgegeven.",
    VERIFICATION_FAILED: "De eindcontrole van het gelakte bestand is niet geslaagd. Er is geen bestand afgegeven. Onder “Eindcontrole” staat welk onderdeel niet klopt; neem daarmee contact op met je beheerder.",
    STILL_READABLE: "De eindcontrole vond tekst die je elders hebt gelakt en die hier nog leesbaar is. Er is geen bestand afgegeven. De plekken staan als nieuwe voorstellen in de lijst: beoordeel ze en download opnieuw.",
    NO_FINAL_CHECK: "Er is nog geen eindcontrole gedaan. Download eerst de gelakte PDF.",
    INVALID_PATTERN: "Dit patroon zegt te weinig. Gebruik # voor een cijfer, @ voor een letter of * voor een stuk van een woord, met minstens twee vaste tekens. Voorbeeld: Z-####-######.",
    TOO_MANY_MATCHES: "Dit woord komt te vaak voor. Zoek op een langer woord of een naam.",
    TOO_MANY_FINDINGS: "Dit document heeft te veel passages. Splits het in delen.",
    NOT_READY: "Dit document is nog niet klaar.",
    INVALID_GROUND: "Deze weigergrond bestaat niet.",
  };
  const statuses = {
    400: "Dit verzoek klopt niet. Vernieuw de pagina en probeer het opnieuw.",
    401: "Je sessie is verlopen. Log opnieuw in om verder te gaan.",
    403: "Dit verzoek is niet toegestaan. Open Anonimiseren via dezelfde GovChat-omgeving.",
    404: "Dit document bestaat niet meer, is verlopen of is niet beschikbaar voor jouw account.",
    413: "Het bestand is te groot.",
    415: "Dit bestandstype wordt niet ondersteund. Upload een PDF, een afbeelding, een Word-document of een e-mail (.eml of .msg).",
    429: "Er zijn te veel verzoeken. Wacht even voordat je het opnieuw probeert.",
    503: "Anonimiseren is tijdelijk niet beschikbaar. Probeer het later opnieuw of neem contact op met je beheerder.",
  };
  // Bij een fout van de server: de referentiecode voor een melding bij de helpdesk.
  return withReference(codes[error?.code] || statuses[error?.status] || "De verbinding is onderbroken. Controleer je document voordat je verdergaat.", error);
}
export function createApi(fetcher = globalThis.fetch, tokenProvider = force => getLibreChatAuthToken(force)) {
  async function send(path, options = {}) {
    let response;
    const init = { credentials: "include", cache: "no-store", ...options };
    try {
      // Every request carries the shared, cached LibreChat access token, as in the
      // Versimpelaar and the Vertaler. Without it the first attempt of every request
      // was refused (401) and each retry asked LibreChat for a fresh token.
      // Only an explicit authentication rejection gets one fresh token and one retry, never an uncertain write.
      const withToken = async force => ({ ...init, headers: { ...init.headers, Authorization: `Bearer ${await tokenProvider(force)}` } });
      response = await fetcher(BASE + path, await withToken(false));
      if (response.status === 401 && !options.signal?.aborted) {
        response = await fetcher(BASE + path, await withToken(true));
      }
    } catch (error) {
      if (/sessie|sessietoken|Log opnieuw in/i.test(error?.message || "")) throw new ApiError(401, "UNAUTHORIZED");
      throw error;
    }
    return response;
  }
  async function request(path, options) {
    const response = await send(path, options);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.ok !== true) throw new ApiError(response.status, data?.error?.code || "INVALID_RESPONSE", referenceFrom(response));
    return data;
  }
  // Page images and downloads: binary answers, errors still arrive as JSON.
  async function binary(path, type, signal) {
    const response = await send(path, { signal });
    if (!response.ok) { const data = await response.json().catch(() => null); throw new ApiError(response.status, data?.error?.code || "INVALID_RESPONSE", referenceFrom(response)); }
    if (!String(response.headers.get("content-type") || "").startsWith(type)) throw new ApiError(502, "INVALID_RESPONSE");
    return response.blob();
  }
  const id = value => encodeURIComponent(value);
  const json = (method, body, signal) => ({ method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return {
    config: signal => request("/config", { signal }),
    documents: signal => request("/documents", { signal }),
    document: (value, signal) => request(`/documents/${id(value)}`, { signal }),
    upload: (file, signal) => request("/documents", {
      method: "POST", signal, body: file,
      headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(file.name) },
    }),
    rename: (value, title, signal) => request(`/documents/${id(value)}`, json("PATCH", { title }, signal)),
    remove: (value, signal) => request(`/documents/${id(value)}`, { method: "DELETE", signal }),
    retry: (value, signal) => request(`/documents/${id(value)}/retry`, { method: "POST", signal }),
    decide: (value, updates, signal) => request(`/documents/${id(value)}/decisions`, json("POST", { updates }, signal)),
    addManual: (value, body, signal) => request(`/documents/${id(value)}/findings`, json("POST", body, signal)),
    search: (value, body, signal) => request(`/documents/${id(value)}/search`, json("POST", body, signal)),
    removeFindings: (value, ids, signal) => request(`/documents/${id(value)}/findings/remove`, json("POST", { ids }, signal)),
    removeFinding: (value, finding, signal) => request(`/documents/${id(value)}/findings/${id(finding)}`, { method: "DELETE", signal }),
    page: (value, page, signal) => binary(`/documents/${id(value)}/pages/${Number(page)}`, "image/png", signal),
    exportPdf: (value, signal) => binary(`/documents/${id(value)}/export.pdf`, "application/pdf", signal),
    reviewCopy: (value, signal) => binary(`/documents/${id(value)}/review.pdf`, "application/pdf", signal),
    finalCheck: (value, signal) => binary(`/documents/${id(value)}/final-check.txt`, "text/plain", signal),
    justification: (value, signal) => binary(`/documents/${id(value)}/justification.csv`, "text/csv", signal),
    inventory: signal => binary("/inventory.csv", "text/csv", signal),
  };
}
// "jpg" also stands for .jpeg and "tif" for .tiff.
const ALIASES = { jpg: ["jpg", "jpeg"], tif: ["tif", "tiff"] };
export const extensions = config => (config?.formats || ["pdf"]).flatMap(format => ALIASES[format] || [format]);
export function validateFile(file, config) {
  const extension = String(file?.name || "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (!extensions(config).includes(extension)) return extensions(config).includes("docx") ? "Kies een PDF, een afbeelding (PNG, JPG, TIFF, BMP of WebP), een Word-document of een e-mail (.eml of .msg)." : "Kies een PDF, een afbeelding (PNG, JPG, TIFF, BMP of WebP) of een e-mail (.eml of .msg). Sla een Word-document eerst op als PDF.";
  if (!file.size) return "Dit bestand is leeg.";
  if (file.size > config.maxUploadBytes) return `Het bestand is te groot. Maximaal ${Math.round(config.maxUploadBytes / 1024 / 1024 * 10) / 10} MB.`;
  return "";
}
