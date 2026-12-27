import { getLibreChatAuthToken } from "../../shared/librechat-api.js";
import { referenceFrom, withReference } from "../../shared/error-reference.js";

export const BASE = "/govchat-api/vergelijken";
export class ApiError extends Error {
  constructor(status, code, reference = "") { super("Request failed"); this.status = status; this.code = code; this.reference = reference; }
}
const KEPT = " Je teksten blijven staan.";
export function errorMessage(error) {
  const codes = {
    MODEL_UNAVAILABLE: "Het taalmodel was niet bereikbaar. De tabel is wel gemaakt. Probeer de toelichting over een paar minuten opnieuw.",
    MODEL_NOT_CONFIGURED: "De toelichting door AI is nog niet ingesteld. De tabel is wel gemaakt. Neem contact op met je beheerder.",
    CONTENT_FILTERED: "Het filter van de AI-aanbieder hield de tekst tegen. Er is geen toelichting geschreven. De tabel is wel gemaakt.",
    MODEL_REFUSED: "Het taalmodel wilde geen toelichting schrijven. De tabel is wel gemaakt.",
    INVALID_MODEL_OUTPUT: "Het taalmodel gaf geen bruikbaar antwoord. Er is geen toelichting geschreven. Probeer het opnieuw.",
    EXPLANATION_FAILED: "De toelichting schrijven is niet gelukt. De tabel is wel gemaakt. Probeer het opnieuw.",
    SERVER_RESTARTED: "De server is opnieuw gestart. De toelichting is niet afgemaakt. Je kunt haar opnieuw laten schrijven.",
    AI_DISABLED: "Toelichting door AI staat uit in deze omgeving.",
    NOTHING_TO_EXPLAIN: "Er zijn geen wijzigingen om toe te lichten.",
    INVALID_NOTE: "Een toelichting mag maximaal 1000 tekens hebben.",
    INVALID_TITLE: "Geef een naam van 1 tot 160 tekens.",
    QUEUE_FULL: "Er worden al twee toelichtingen voor je geschreven, of het is erg druk. Wacht tot er een klaar is.",
    DISABLED: "De app Vergelijken is uitgeschakeld. Neem contact op met je beheerder.",
    ENCRYPTED_DOCUMENT: "Dit document is beveiligd. Upload een kopie zonder wachtwoord of plak de tekst." + KEPT,
    UNREADABLE_DOCUMENT: "De tekst in dit document is niet goed leesbaar. Plak de tekst of gebruik een andere versie." + KEPT,
    EMPTY_DOCUMENT: "Er staat geen leesbare tekst in dit document. Is het een scan? Plak dan de tekst." + KEPT,
    DOCUMENT_TOO_LARGE: "Er staat te veel tekst in dit document, of het bestand is te groot." + KEPT,
    INPUT_TOO_LARGE: "De tekst overschrijdt de tekenlimiet. Er is niets ingekort." + KEPT,
    UPLOAD_TOO_LARGE: "Het bestand is leeg of te groot." + KEPT,
    UNSUPPORTED_FORMAT: "Dit bestandstype wordt niet ondersteund." + KEPT,
    UNSUPPORTED_DOCUMENT: "Dit bestandstype wordt niet ondersteund." + KEPT,
    EXTRACTION_NOT_CONFIGURED: "Deze omgeving kan alleen tekstbestanden uitlezen. Plak de tekst of vraag je beheerder om documentverwerking." + KEPT,
    EXTRACTION_TIMEOUT: "Het uitlezen duurde te lang. Probeer het opnieuw of plak de tekst." + KEPT,
    EXTRACTION_UNAVAILABLE: "Documenten uitlezen is tijdelijk niet beschikbaar. Probeer het later opnieuw." + KEPT,
    EXTRACTION_FAILED: "Het document kon niet worden uitgelezen. Gebruik een leesbaar document zonder wachtwoord." + KEPT,
    EXTRACTOR_BUSY: "Er worden op dit moment veel documenten uitgelezen. Wacht even en probeer het opnieuw." + KEPT,
  };
  const statuses = {
    400: "Vul beide versies in en probeer het opnieuw.",
    401: "Je sessie is verlopen. Log opnieuw in om verder te gaan.",
    403: "Dit verzoek is niet toegestaan. Open de app via dezelfde GovChat-omgeving.",
    404: "Dit item bestaat niet meer, is verlopen of is niet beschikbaar voor jouw account.",
    413: "De tekst of het bestand is te groot. Maak de invoer kleiner en probeer het opnieuw.",
    415: "Dit bestandstype wordt niet ondersteund.",
    422: "Er kon geen bruikbare tekst worden gelezen. Controleer of het document leesbaar en niet beveiligd is.",
    429: "Er zijn te veel verzoeken. Wacht even voordat je het opnieuw probeert.",
    503: "De app Vergelijken is tijdelijk niet beschikbaar. Probeer het later opnieuw of neem contact op met je beheerder.",
  };
  // Bij een fout van de server: de referentiecode voor een melding bij de helpdesk.
  return withReference(codes[error?.code] || statuses[error?.status] || "De verbinding of verwerking is onderbroken. Probeer het opnieuw.", error);
}
export function createApi(fetcher = globalThis.fetch, tokenProvider = force => getLibreChatAuthToken(force)) {
  async function send(path, options = {}) {
    const init = { credentials: "include", cache: "no-store", ...options };
    try {
      // Every request carries the shared, cached LibreChat access token; the
      // server checks it at LibreChat. Only an explicit authentication
      // rejection gets one fresh token and one retry, never an uncertain write.
      const withToken = async force => ({ ...init, headers: { ...init.headers, Authorization: `Bearer ${await tokenProvider(force)}` } });
      let response = await fetcher(BASE + path, await withToken(false));
      if (response.status === 401 && !options.signal?.aborted) response = await fetcher(BASE + path, await withToken(true));
      return response;
    } catch (error) {
      if (/sessie|sessietoken|Log opnieuw in/i.test(error?.message || "")) throw new ApiError(401, "UNAUTHORIZED");
      throw error;
    }
  }
  async function request(path, options) {
    const response = await send(path, options);
    const data = await response.json().catch(() => null);
    if (!response.ok || !data || data.ok !== true) throw new ApiError(response.status, data?.error?.code || "INVALID_RESPONSE", referenceFrom(response));
    return data;
  }
  const id = value => encodeURIComponent(value);
  const json = (method, body, signal) => ({ method, signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return {
    config: signal => request("/config", { signal }),
    list: signal => request("/comparisons", { signal }),
    get: (value, signal) => request(`/comparisons/${id(value)}`, { signal }),
    create: (body, signal) => request("/comparisons", json("POST", body, signal)),
    rename: (value, title, signal) => request(`/comparisons/${id(value)}`, json("PATCH", { title }, signal)),
    remove: (value, signal) => request(`/comparisons/${id(value)}`, { method: "DELETE", signal }),
    note: (value, row, text, signal) => request(`/comparisons/${id(value)}/rows/${id(row)}/note`, json("PUT", { text }, signal)),
    explain: (value, signal) => request(`/comparisons/${id(value)}/explanation`, { method: "POST", signal }),
    cancelExplain: (value, signal) => request(`/comparisons/${id(value)}/explanation/cancel`, { method: "POST", signal }),
    upload: (file, signal) => request("/uploads", {
      method: "POST", signal, body: file,
      headers: { "Content-Type": file.type || "application/octet-stream", "X-Filename": encodeURIComponent(file.name) },
    }),
    // The Word file: a binary answer, errors still arrive as JSON.
    async exportDocx(value, { notes, layout }, signal) {
      const response = await send(`/comparisons/${id(value)}/export.docx?toelichting=${notes ? 1 : 0}&opmaak=${layout ? 1 : 0}`, { signal });
      if (!response.ok) { const data = await response.json().catch(() => null); throw new ApiError(response.status, data?.error?.code || "INVALID_RESPONSE", referenceFrom(response)); }
      return response.blob();
    },
  };
}
export function validateFile(file, config) {
  const extension = String(file?.name || "").split(".").pop().toLowerCase();
  if (!config?.formats?.includes(extension)) return `Kies een bestand van dit type: ${(config?.formats || []).join(", ")}.`;
  if (!file.size) return "Dit bestand is leeg. Kies een bestand met tekst.";
  if (file.size > config.maxUploadBytes) return `Het bestand is te groot. Maximaal ${Math.round(config.maxUploadBytes / 1024 / 1024 * 10) / 10} MB.`;
  return "";
}

// ── The table as text, for the clipboard and for "Verder in…" ─────────
export const TYPE_LABELS = { changed: "Gewijzigd", added: "Nieuw", removed: "Vervallen", moved: "Verplaatst" };
export const FLAG_LABELS = { opmaak: "Alleen hoofdletters of leestekens", nummering: "Alleen nummering", getallen: "Getal of datum gewijzigd" };
export const isMinor = row => row.flags.includes("opmaak") || row.flags.includes("nummering");
export const visibleRows = (rows, hideMinor) => hideMinor ? rows.filter(row => !isMinor(row)) : rows;
const cellText = (row, side) => row[side] === null ? (side === "was" ? "(nieuw)" : "(vervallen)") : row[side];
export function tableText(rows, labels, withNotes) {
  const line = cells => cells.map(cell => String(cell).replace(/[\t\n]+/g, " ")).join("\t");
  return [line(["Plek", labels.old, labels.new, ...(withNotes ? ["Toelichting"] : [])]),
    ...rows.map(row => line([row.location, cellText(row, "was"), cellText(row, "wordt"), ...(withNotes ? [row.note?.text || ""] : [])]))].join("\n");
}
const escape = value => String(value).replace(/[&<>"]/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);
function cellMarkup(row, side) {
  if (row[side] === null) return `<em>${escape(cellText(row, side))}</em>`;
  if (row.type !== "changed") return row.type === "removed" ? `<s>${escape(row.was)}</s>` : row.type === "added" ? `<u>${escape(row.wordt)}</u>` : escape(row[side]);
  const keep = side === "was" ? -1 : 1;
  return row.parts.filter(part => part[0] === 0 || part[0] === keep).map(part => part[0] === 0 ? escape(part[1]) : keep === -1 ? `<s>${escape(part[1])}</s>` : `<u>${escape(part[1])}</u>`).join("");
}
// Markup for the clipboard only (pasting into Word or Outlook keeps the
// table and the strike-through); it is never put into this page.
export function tableMarkup(rows, labels, withNotes) {
  const head = ["Plek", labels.old, labels.new, ...(withNotes ? ["Toelichting"] : [])].map(cell => `<th>${escape(cell)}</th>`).join("");
  const body = rows.map(row => `<tr><td>${escape(row.location)}</td><td>${cellMarkup(row, "was")}</td><td>${cellMarkup(row, "wordt")}</td>${withNotes ? `<td>${escape(row.note?.text || "")}</td>` : ""}</tr>`).join("");
  return `<table border="1" cellpadding="4" style="border-collapse:collapse"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
}
// Both versions as the comparison read them, to edit and compare again.
export function versions(result) {
  const byId = new Map(result.rows.map(row => [row.id, row])), was = [], wordt = [];
  for (const item of result.sequence) {
    if (!item.row) { was.push(item.text); wordt.push(item.text); continue; }
    const row = byId.get(item.row);
    if (row.type === "moved") { (item.side === "was" ? was : wordt).push(item.side === "was" ? row.was : row.wordt); continue; }
    if (row.was !== null) was.push(row.was);
    if (row.wordt !== null) wordt.push(row.wordt);
  }
  return { was: was.join("\n\n"), wordt: wordt.join("\n\n") };
}
