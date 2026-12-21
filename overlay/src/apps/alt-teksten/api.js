import { getLibreChatAuthToken } from "../../shared/librechat-api.js";
import { referenceFrom, withReference } from "../../shared/error-reference.js";

export const BASE = "/govchat-api/alt-teksten";
export class ApiError extends Error {
  constructor(status, code, reference = "") { super("Request failed"); this.status = status; this.code = code; this.reference = reference; }
}
export function errorMessage(error) {
  const codes = {
    DISABLED: "Alt-teksten is uitgeschakeld. Neem contact op met je beheerder.",
    ANALYSIS_FAILED: "Dit bestand kon niet worden gelezen. Probeer het opnieuw.",
    SERVER_RESTARTED: "De server is opnieuw gestart terwijl dit bestand werd gelezen. Je kunt het opnieuw proberen.",
    UNSUPPORTED_FORMAT: "Dit bestandstype wordt niet ondersteund. Kies een afbeelding (PNG, JPG, GIF of WebP), een Word-document (.docx) of een PDF.",
    ENCRYPTED_DOCUMENT: "Dit document is beveiligd met een wachtwoord. Upload een kopie zonder beveiliging.",
    UNREADABLE_DOCUMENT: "Dit bestand kan niet worden gelezen. Mogelijk is het beschadigd. Sla het opnieuw op en probeer het nog eens.",
    DOCUMENT_TOO_LARGE: "Dit document is te groot of te ingewikkeld om te lezen. Splits het in delen.",
    TOO_MANY_IMAGES: "Dit bestand heeft te veel afbeeldingen. Splits het in delen.",
    TOO_MANY_PAGES: "Deze PDF heeft te veel pagina's. Splits hem in delen.",
    NO_IMAGES: "Er staan geen afbeeldingen in dit bestand.",
    UPLOAD_TOO_LARGE: "Het bestand is leeg of te groot.",
    HISTORY_FULL: "Je hebt het maximale aantal uploads bereikt. Verwijder eerst een upload die je niet meer nodig hebt.",
    QUEUE_FULL: "Er worden al veel bestanden verwerkt. Wacht tot er een klaar is.",
    OPEN_PROPOSALS: "Er staan nog voorstellen open. Beoordeel ze eerst, zodat er geen ongecontroleerde tekst in het document komt.",
    NOT_TAGGED: "Deze PDF heeft geen tags. Download de teksten als lijst en pas het brondocument aan.",
    CHANGED_DOCUMENT: "Het document kon niet worden bijgewerkt: een afbeelding staat niet meer waar hij stond. Upload het document opnieuw.",
    MODEL_UNAVAILABLE: "Het taalmodel is niet bereikbaar. Probeer het over een paar minuten opnieuw of schrijf de tekst zelf.",
    INVALID_MODEL_OUTPUT: "Het taalmodel gaf geen bruikbaar voorstel. Vraag een nieuw voorstel of schrijf de tekst zelf.",
    NO_PREVIEW: "De app kan deze afbeelding niet lezen. Schrijf de tekst zelf.",
    EMPTY_ALT: "Een alt-tekst mag niet leeg zijn. Schrijf een tekst, of markeer de afbeelding als decoratief.",
    NOT_IMAGE_SET: "Afbeeldingen toevoegen kan alleen bij losse afbeeldingen.",
    NOT_READY: "Deze upload is nog niet klaar.",
    INVALID_CONTEXT: "Kies een plek uit de lijst.",
  };
  const statuses = {
    400: "Dit verzoek klopt niet. Vernieuw de pagina en probeer het opnieuw.",
    401: "Je sessie is verlopen. Log opnieuw in om verder te gaan.",
    403: "Dit verzoek is niet toegestaan. Open Alt-teksten via dezelfde GovChat-omgeving.",
    404: "Deze upload bestaat niet meer, is verlopen of is niet beschikbaar voor jouw account.",
    413: "Het bestand is te groot.",
    415: "Dit bestandstype wordt niet ondersteund.",
    429: "Er zijn te veel verzoeken. Wacht even voordat je het opnieuw probeert.",
    503: "Alt-teksten is tijdelijk niet beschikbaar. Probeer het later opnieuw of neem contact op met je beheerder.",
  };
  // Bij een fout van de server: de referentiecode voor een melding bij de helpdesk.
  return withReference(codes[error?.code] || statuses[error?.status] || "De verbinding is onderbroken. Probeer het opnieuw.", error);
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
  // Pictures and downloads: binary answers, errors still arrive as JSON.
  async function binary(path, types, signal) {
    const response = await send(path, { signal });
    if (!response.ok) { const data = await response.json().catch(() => null); throw new ApiError(response.status, data?.error?.code || "INVALID_RESPONSE", referenceFrom(response)); }
    const type = String(response.headers.get("content-type") || "");
    if (![].concat(types).some(prefix => type.startsWith(prefix))) throw new ApiError(502, "INVALID_RESPONSE");
    return response.blob();
  }
  const id = value => encodeURIComponent(value);
  const json = (method, body, signal) => ({ method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const file = (path, value, signal, extra = {}) => request(path, {
    method: "POST", signal, body: value,
    headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(value.name), ...extra },
  });
  return {
    config: signal => request("/config", { signal }),
    documents: signal => request("/documents", { signal }),
    document: (value, signal) => request(`/documents/${id(value)}`, { signal }),
    upload: (value, { context, note } = {}, signal) => file("/documents", value, signal, { ...(context ? { "X-Context": context } : {}), ...(note ? { "X-Note": encodeURIComponent(note) } : {}) }),
    addImage: (document, value, signal) => file(`/documents/${id(document)}/images`, value, signal),
    update: (value, body, signal) => request(`/documents/${id(value)}`, json("PATCH", body, signal)),
    remove: (value, signal) => request(`/documents/${id(value)}`, { method: "DELETE", signal }),
    retry: (value, signal) => request(`/documents/${id(value)}/retry`, { method: "POST", signal }),
    decide: (value, updates, signal) => request(`/documents/${id(value)}/decisions`, json("POST", { updates }, signal)),
    propose: (value, image, signal) => request(`/documents/${id(value)}/images/${id(image)}/propose`, { method: "POST", signal }),
    preview: (value, image, signal) => binary(`/documents/${id(value)}/images/${id(image)}/preview`, "image/jpeg", signal),
    texts: (value, signal) => binary(`/documents/${id(value)}/texts.txt`, "text/plain", signal),
    exportDocument: (value, signal) => binary(`/documents/${id(value)}/export`, ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"], signal),
  };
}
// "jpg" also stands for .jpeg.
export const extensions = config => (config?.formats || ["png", "jpg"]).flatMap(format => (format === "jpg" ? ["jpg", "jpeg"] : [format]));
export const isPicture = name => /\.(png|jpe?g|gif|webp)$/i.test(String(name || ""));
export function validateFile(file, config) {
  const extension = String(file?.name || "").toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (!extensions(config).includes(extension)) {
    const kinds = ["een afbeelding (PNG, JPG, GIF of WebP)", ...(config?.formats?.includes("docx") ? ["een Word-document (.docx)"] : []), ...(config?.formats?.includes("pdf") ? ["een PDF"] : [])];
    return `Kies ${kinds.length > 1 ? `${kinds.slice(0, -1).join(", ")} of ${kinds.at(-1)}` : kinds[0]}.${extension === "doc" ? " Sla een .doc-bestand eerst op als .docx." : ""}`;
  }
  if (!file.size) return "Dit bestand is leeg.";
  if (file.size > config.maxUploadBytes) return `Het bestand is te groot. Maximaal ${Math.round(config.maxUploadBytes / 1024 / 1024 * 10) / 10} MB.`;
  return "";
}
// Pure helpers of the review screen.
export const WARNING_TEXT = {
  LEEG: "De alt-tekst is leeg. Schrijf een tekst, of markeer de afbeelding als decoratief.",
  TE_LANG: "De tekst is langer dan aangeraden. Zet details in de lange beschrijving.",
  BEGINT_MET_AFBEELDING: "Begin niet met \"Afbeelding van\": een schermlezer zegt al dat het een afbeelding is.",
  BESTANDSNAAM: "Dit lijkt een bestandsnaam. Beschrijf wat de afbeelding betekent.",
};
export const ORIGIN_TEXT = {
  bestaand: "Had al een bruikbare alt-tekst. Je kunt hem aanpassen.",
  "geen-voorbeeld": "De app kan deze afbeelding niet tonen of lezen (bijvoorbeeld een tekening uit Word of een vorm). Schrijf de tekst zelf.",
  onleesbaar: "Deze afbeelding kon niet worden gelezen. Schrijf de tekst zelf.",
  mislukt: "Er kon geen voorstel worden gemaakt. Vraag een nieuw voorstel of schrijf de tekst zelf.",
};
export function counts(images) {
  const result = { alle: images.length, open: 0, goedgekeurd: 0, wacht: 0 };
  for (const image of images) {
    if (image.status === "goedgekeurd") result.goedgekeurd++;
    else result.open++;
    if (image.status === "wacht") result.wacht++;
  }
  return result;
}
export const filterImages = (images, filter) => filter === "alle" ? images : filter === "goedgekeurd" ? images.filter(image => image.status === "goedgekeurd") : images.filter(image => image.status !== "goedgekeurd");
export function nextOpen(images, currentId) {
  const open = images.filter(image => image.status === "voorstel");
  if (!open.length) return null;
  const index = images.findIndex(image => image.id === currentId);
  return open.find(image => images.indexOf(image) > index) || open[0];
}
