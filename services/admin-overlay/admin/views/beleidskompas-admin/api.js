// Admin templates, versions and documents are persisted through the PostgreSQL-backed API.

const BASE = "/api/beleidskompas";

async function request(method, url, body) {
  const res = await fetch(url, {
    method,
    credentials: "same-origin",
    headers: body === undefined ? {} : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // requireAuth redirects to /login when the admin session is gone.
  if (res.redirected && new URL(res.url).pathname === "/login") {
    window.location.href = "/login";
    throw new Error("Sessie verlopen");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

// ── Template, versions, settings ───────────────────────────────────

// WIRED: GET /api/beleidskompas/state → { state }
export const getState = () => request("GET", `${BASE}/state`);

// WIRED: POST /api/beleidskompas/settings
export const saveSettings = (settings) => request("POST", `${BASE}/settings`, settings);

// Creating and saving do not deploy: the selected saved version goes live via Deploy.
// koffer: { instruments, image_ids }, the instrumentenkoffer of the new version (see kofferBody in app.js).
export const saveVersion = (templateId, flow, note, koffer) => request("POST", `${BASE}/templates/${templateId}/versions`, { flow, note, ...koffer });

export const deployVersion = (tpl, versionId) => request("POST", `${BASE}/templates/${tpl.id}/versions/${versionId}/deploy`);

// WIRED: DELETE /api/beleidskompas/templates/:id (409 when the template is live)
export const deleteTemplate = (templateId) => request("DELETE", `${BASE}/templates/${templateId}`);

export const exportUrl = (templateId, versionId) => `${BASE}/templates/${templateId}/export?version=${versionId}`;
export const importState = (json) => request("POST", `${BASE}/import`, json);
export const listTemplates = (state) => state.templates;
// koffer: the instrumentenkoffer of the new template (see kofferBody in app.js).
// The new template gets a copy of the documents of the library of template fromTemplateId.
export const saveAsNewTemplate = (name, flow, fromTemplateId, koffer) =>
  request("POST", `${BASE}/templates`, { name, flow, from_template_id: fromTemplateId, ...koffer }).then((data) => data.template);

// ── Documents ──────────────────────────────────────────────────────

// WIRED: GET /api/beleidskompas/templates/:id/documents (the library of one template, without file contents)
export const listDocuments = (templateId) => request("GET", `${BASE}/templates/${templateId}/documents`).then((d) => d.documents || []);

// The body of a file upload: the file sent as base64.
async function fileBody(file) {
  const contentBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return {
    filename: file.name,
    mime_type: file.type || "application/octet-stream",
    content_base64: contentBase64,
  };
}

// WIRED: POST /api/beleidskompas/templates/:id/documents (file sent as base64)
export const uploadDocument = async (templateId, file) => request("POST", `${BASE}/templates/${templateId}/documents`, await fileBody(file));

// WIRED: PATCH /api/beleidskompas/documents/:id (rename, tags)
export const updateDocument = (id, patch) =>
  request("PATCH", `${BASE}/documents/${encodeURIComponent(id)}`, patch);

// WIRED: DELETE /api/beleidskompas/documents/:id
export const deleteDocument = (id) =>
  request("DELETE", `${BASE}/documents/${encodeURIComponent(id)}`);

// WIRED: GET /api/beleidskompas/documents/:id/download
export const downloadUrl = (id) =>
  `${BASE}/documents/${encodeURIComponent(id)}/download`;

export const reindexDocument = (id) =>
  request("POST", `${BASE}/documents/${encodeURIComponent(id)}/reindex`);

// The documents picked for a step. The agent of that step searches them once the version is live.
export const stepDocumentIds = (step) =>
  new Set((step.document_ids || []).map(String));

// All feedback, of both kinds, as one Excel file.
export const feedbackExportUrl = "/api/beleidskompas-feedback-export";


export const listGeneralFeedback = async () => (await request("GET", "/api/beleidskompas-general-feedback")).items || [];

// The template follows from version_id; items without a known version show as "Onbekend template".
export async function listAnswerFeedback(templates) {
  const data = await request("GET", "/api/beleidskompas-feedback");
  return (data.items || []).map((item) => ({
    ...item,
    template_id: templates.find((t) => t.versions.some((v) => v.id === String(item.version_id)))?.id || null,
  }));
}

// ── Instrumentenkoffer ─────────────────────────────────────────────
// The instruments and images belong to a version. The page keeps changes in a working copy;
// they reach the server with saveVersion or saveAsNewTemplate.

export const listInstruments = (templateId, versionId) =>
  request("GET", `${BASE}/templates/${templateId}/versions/${versionId}/instruments`).then((d) => d.instruments || []);

export const listInstrumentImages = (templateId, versionId) =>
  request("GET", `${BASE}/templates/${templateId}/versions/${versionId}/instrument-images`).then((d) => d.images || []);

// The instrumentenkoffer of a saved version in the import format, without the images.
export const instrumentsExportUrl = (templateId, versionId) => `${BASE}/templates/${templateId}/versions/${versionId}/instruments/export`;

export const getInstrument = (id) => request("GET", `${BASE}/instruments/${encodeURIComponent(id)}`).then((d) => d.instrument);

// The server checks instruments and answers them in stored form, with a key made from the name where none was given. Stores nothing.
export const checkInstruments = (instruments) => request("POST", `${BASE}/instruments/check`, { instruments }).then((d) => d.instruments);

// Stored at once as a new image; a version uses it once its id is in image_ids.
export const uploadInstrumentImage = async (templateId, file) =>
  request("POST", `${BASE}/templates/${templateId}/instrument-images`, await fileBody(file)).then((d) => d.image);

export const instrumentImageUrl = (id) => `${BASE}/instrument-images/${encodeURIComponent(id)}/file`;
