import { getLibreChatAuthToken } from "../../shared/librechat-api.js";

export const BASE = "/govchat-api/transcriptie";

export class ApiError extends Error {
  constructor(status, code, message) { super(message || code || "Request failed"); this.status = status; this.code = code; }
}

const MESSAGES = {
  TOO_MANY_SESSIONS: "Je hebt het maximale aantal sessies bereikt. Verwijder oude sessies.",
  UNSUPPORTED_FORMAT: "Dit bestandstype wordt niet ondersteund. Gebruik bijvoorbeeld mp3, m4a, wav of mp4.",
  UPLOAD_TOO_LARGE: "Het bestand is te groot.",
  NO_TRANSCRIPT: "Er is nog geen tekst om uit te werken.",
  TOO_LONG: "De maximale opnameduur is bereikt.",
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
export function errorMessage(e) {
  if (!e) return "Er ging iets mis.";
  return MESSAGES[e.code] || (e.status && STATUS[e.status]) || (e.status ? e.message : "Geen verbinding met de server. We proberen het opnieuw.");
}

// Same-origin cookies; on 401 retry once with a fresh LibreChat token.
export async function request(path, options = {}, { raw = false } = {}) {
  const init = { credentials: "include", cache: "no-store", ...options };
  let response = await fetch(BASE + path, init);
  if (response.status === 401) {
    let token;
    try { token = await getLibreChatAuthToken(true); } catch { throw new ApiError(401, "UNAUTHORIZED"); }
    response = await fetch(BASE + path, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
  }
  if (raw && response.ok) return response;
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.ok !== true) throw new ApiError(response.status, data?.error?.code, data?.error?.message);
  return data;
}
const json = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}) });
const id = v => encodeURIComponent(v);

export const api = {
  config: () => request("/config"),
  saveSettings: body => request("/settings", json("PUT", body)),
  sessions: q => request(`/sessions${q ? `?q=${encodeURIComponent(q)}` : ""}`),
  session: (sid, rev) => request(`/sessions/${id(sid)}${rev !== undefined ? `?rev=${rev}` : ""}`),
  create: body => request("/sessions", json("POST", body)),
  patch: (sid, body) => request(`/sessions/${id(sid)}`, json("PATCH", body)),
  remove: sid => request(`/sessions/${id(sid)}`, { method: "DELETE" }),
  finish: (sid, body) => request(`/sessions/${id(sid)}/finish`, json("POST", body)),
  retry: sid => request(`/sessions/${id(sid)}/retry`, { method: "POST" }),
  output: (sid, kind, body) => request(`/sessions/${id(sid)}/outputs/${id(kind)}`, json("POST", body)),
  putChunk: (sid, idx, wav, startMs, durationMs) => request(`/sessions/${id(sid)}/chunks/${idx}`, {
    method: "PUT", body: wav, headers: { "Content-Type": "audio/wav", "X-Start-Ms": String(startMs), "X-Duration-Ms": String(durationMs) },
  }),
  exportUrl: (sid, format, include) => `${BASE}/sessions/${id(sid)}/export?format=${format}${include ? `&include=${encodeURIComponent(include)}` : ""}`,
  // Upload with progress (fetch has no upload progress).
  upload(sid, file, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", `${BASE}/sessions/${id(sid)}/upload`);
      xhr.withCredentials = true;
      xhr.setRequestHeader("Content-Type", "application/octet-stream");
      xhr.setRequestHeader("X-Filename", encodeURIComponent(file.name));
      xhr.upload.onprogress = e => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
      xhr.onload = () => {
        let data = null; try { data = JSON.parse(xhr.responseText); } catch { /* not json */ }
        if (xhr.status >= 200 && xhr.status < 300 && data?.ok) resolve(data);
        else reject(new ApiError(xhr.status, data?.error?.code, data?.error?.message));
      };
      xhr.onerror = () => reject(new ApiError(0, "NETWORK"));
      xhr.send(file);
    });
  },
};
