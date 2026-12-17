import { getLibreChatAuthToken, librechatFetch } from "../../shared/librechat-api.js";
import { referenceFrom, withReference } from "../../shared/error-reference.js";

export const BASE = "/govchat-api/transcriptie";

export class ApiError extends Error {
  constructor(status, code, message, reference = "") { super(message || code || "Request failed"); this.status = status; this.code = code; this.reference = reference; }
}

const MESSAGES = {
  TOO_MANY_SESSIONS: "Je hebt het maximale aantal sessies bereikt. Verwijder oude sessies.",
  UNSUPPORTED_FORMAT: "Dit bestandstype wordt niet ondersteund. Gebruik bijvoorbeeld mp3, m4a, wav of mp4.",
  UPLOAD_TOO_LARGE: "Het bestand is te groot.",
  NO_TRANSCRIPT: "Er is nog geen tekst om uit te werken.",
  TOO_LONG: "De maximale opnameduur is bereikt.",
  NO_PEOPLE_PICKER: "Je hebt geen rechten om collega's op te zoeken. Vraag je beheerder.",
  PEOPLE_SEARCH_FAILED: "Zoeken naar collega's lukte niet.",
  DISABLED: "Transcriptie staat uit. Neem contact op met je beheerder.",
};
const STATUS = {
  401: "Je sessie is verlopen. Log opnieuw in.",
  403: "Dit verzoek is niet toegestaan.",
  404: "Deze sessie bestaat niet meer.",
  413: "De invoer is te groot.",
  429: "Te veel verzoeken. Wacht even.",
  503: "Transcriptie is tijdelijk niet beschikbaar.",
};
// For these the server's own (Dutch) message says more than the status.
const SERVER_MESSAGE = new Set(["UNSUPPORTED_DOCUMENT", "DOCUMENT_TOO_LARGE", "TOO_MANY_DOCUMENTS", "EMPTY_DOCUMENT", "ENCRYPTED_DOCUMENT", "UNREADABLE_DOCUMENT",
  "EXTRACTOR_BUSY", "EXTRACTION_TIMEOUT", "EXTRACTION_FAILED", "EXTRACTION_UNAVAILABLE", "EXTRACTION_NOT_CONFIGURED", "DOCUMENTS_DISABLED", "DAILY_QUOTA"]);
export function errorMessage(e) {
  if (!e) return "Er ging iets mis.";
  if (SERVER_MESSAGE.has(e.code) && e.message && e.message !== e.code) return withReference(e.message, e);
  // Bij een fout van de server: de referentiecode voor een melding bij de helpdesk.
  return withReference(MESSAGES[e.code] || (e.status && STATUS[e.status]) || (e.status ? e.message : "Geen verbinding met de server. We proberen het opnieuw."), e);
}

// Every request carries a short-lived LibreChat access token; the server
// checks it at LibreChat, so logging out or blocking an account takes
// effect within minutes. The token is cached and shared, and only
// refreshed once after a 401: refreshing on every request would rotate the
// LibreChat session to death.
export async function authHeader(force = false) {
  try { return `Bearer ${await getLibreChatAuthToken(force)}`; }
  catch (e) { if (e instanceof TypeError) throw e; throw new ApiError(401, "UNAUTHORIZED"); }
}
async function send(path, init, force) {
  return fetch(BASE + path, { ...init, headers: { ...(init.headers || {}), Authorization: await authHeader(force) } });
}
export async function request(path, options = {}, { raw = false } = {}) {
  const init = { credentials: "same-origin", cache: "no-store", ...options };
  let response = await send(path, init, false);
  if (response.status === 401) response = await send(path, init, true);
  if (raw && response.ok) return response;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.ok !== true) throw new ApiError(response.status, data?.error?.code, data?.error?.message, referenceFrom(response));
  return data;
}
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
const id = v => encodeURIComponent(v);

export const api = {
  config: () => request("/config"),
  warmup: () => request("/warmup", { method: "POST" }),
  saveSettings: body => request("/settings", json("PUT", body)),
  sessions: q => request(`/sessions${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  session: (sid, rev) => request(`/sessions/${id(sid)}${rev !== undefined ? `?rev=${rev}` : ""}`),
  create: body => request("/sessions", json("POST", body)),
  patch: (sid, body) => request(`/sessions/${id(sid)}`, json("PATCH", body)),
  // With a token so the server can look up the owner's name at LibreChat.
  setShares: (sid, body) => request(`/sessions/${id(sid)}/shares`, json("PUT", body)),
  // LibreChat's own people picker (the one behind sharing prompts).
  searchPeople: async q => {
    const res = await librechatFetch(`/api/permissions/search-principals?q=${encodeURIComponent(q)}&type=user&limit=10`);
    if (!res.ok) throw new ApiError(res.status, res.status === 403 ? "NO_PEOPLE_PICKER" : "PEOPLE_SEARCH_FAILED");
    const data = await res.json().catch(() => ({}));
    return (data.principals || data.results || []).filter(p => (p.type || "user") === "user").map(p => ({ id: String(p.id || p._id || ""), name: p.name || p.username || "", email: p.email || "" })).filter(p => p.id);
  },
  remove: sid => request(`/sessions/${id(sid)}`, { method: "DELETE" }),
  finish: (sid, body) => request(`/sessions/${id(sid)}/finish`, json("POST", body)),
  resume: sid => request(`/sessions/${id(sid)}/resume`, { method: "POST" }),
  retry: sid => request(`/sessions/${id(sid)}/retry`, { method: "POST" }),
  output: (sid, kind, body) => request(`/sessions/${id(sid)}/outputs/${id(kind)}`, json("POST", body)),
  putChunk: (sid, idx, wav, startMs, durationMs) => request(`/sessions/${id(sid)}/chunks/${idx}`, {
    method: "PUT", body: wav, headers: { "Content-Type": "audio/wav", "X-Start-Ms": String(startMs), "X-Duration-Ms": String(durationMs) },
  }),
  // A document with the meeting (slides, agenda); the server keeps only its text.
  addDocument: (sid, file) => request(`/sessions/${id(sid)}/documents`, { method: "POST", body: file, headers: { "Content-Type": "application/octet-stream", "X-Filename": encodeURIComponent(file.name) } }),
  removeDocument: (sid, docId) => request(`/sessions/${id(sid)}/documents/${id(docId)}`, { method: "DELETE" }),
  // Returns the Response, so the caller can save or share the file.
  exportFile: (sid, format, include, extra = "") => request(`/sessions/${id(sid)}/export?format=${encodeURIComponent(format)}${include ? `&include=${encodeURIComponent(include)}` : ""}${extra}`, {}, { raw: true }),
  // Upload with progress (fetch has no upload progress).
  async upload(sid, file, onProgress) {
    const auth = await authHeader(false);
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${BASE}/sessions/${id(sid)}/upload`);
      xhr.setRequestHeader("Authorization", auth);
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
      xhr.onload = () => {
        let data = null; try { data = JSON.parse(xhr.responseText); } catch { /* not json */ }
        if (xhr.status >= 200 && xhr.status < 300 && data?.ok) resolve(data);
        else reject(new ApiError(xhr.status, data?.error?.code, data?.error?.message, String(xhr.getResponseHeader("X-Request-Id") || "").toLowerCase()));
      };
      xhr.onerror = () => reject(new ApiError(0, "NETWORK"));
      xhr.send(file);
    });
  },
};
