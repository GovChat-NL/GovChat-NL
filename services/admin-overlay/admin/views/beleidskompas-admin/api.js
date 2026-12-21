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
export const saveVersion = (templateId, flow, note) => request("POST", `${BASE}/templates/${templateId}/versions`, { flow, note });

export const deployVersion = (tpl, versionId) => request("POST", `${BASE}/templates/${tpl.id}/versions/${versionId}/deploy`);

// WIRED: DELETE /api/beleidskompas/templates/:id (409 when the template is live)
export const deleteTemplate = (templateId) => request("DELETE", `${BASE}/templates/${templateId}`);

export const exportUrl = (templateId, versionId) => `${BASE}/templates/${templateId}/export?version=${versionId}`;
export const importState = (json) => request("POST", `${BASE}/import`, json);
export const listTemplates = (state) => state.templates;
export const saveAsNewTemplate = (name, flow) => request("POST", `${BASE}/templates`, { name, flow }).then((data) => data.template);

// ── Documents ──────────────────────────────────────────────────────

// WIRED: GET /api/beleidskompas/documents (one shared library, without file contents)
export const listDocuments = () => request("GET", `${BASE}/documents`).then((d) => d.documents || []);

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

// WIRED: POST /api/beleidskompas/documents (file sent as base64)
export const uploadDocument = async (file) => request("POST", `${BASE}/documents`, await fileBody(file));

// WIRED: PATCH /api/beleidskompas/documents/:id (rename)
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

// A version that ticks a deleted document. It cannot go live, so it is never the live one.
export const ticksDeletedDocument = (version, documents) =>
  (version.snapshot.steps || []).some((s) => documents.some((d) => !d.available && stepDocumentIds(s).has(d.id)));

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
// The instruments and images belong to a template, not to a version: saving is direct.

export const listInstruments = (templateId) =>
  request("GET", `${BASE}/templates/${templateId}/instruments`).then((d) => d.instruments || []);

export const addInstrument = (templateId, instrument) => request("POST", `${BASE}/templates/${templateId}/instruments`, instrument);

export const orderInstruments = (templateId, ids) => request("PUT", `${BASE}/templates/${templateId}/instruments/order`, { ids });

// The whole library { instruments: [...] }; answers { added, replaced, missing_images }.
export const importInstruments = (templateId, library) => request("POST", `${BASE}/templates/${templateId}/instruments/import`, library);

export const getInstrument = (id) => request("GET", `${BASE}/instruments/${encodeURIComponent(id)}`).then((d) => d.instrument);

export const updateInstrument = (id, instrument) => request("PUT", `${BASE}/instruments/${encodeURIComponent(id)}`, instrument);

export const deleteInstrument = (id) => request("DELETE", `${BASE}/instruments/${encodeURIComponent(id)}`);

export const listInstrumentImages = (templateId) =>
  request("GET", `${BASE}/templates/${templateId}/instrument-images`).then((d) => d.images || []);

// An image with the same file name replaces the one there.
export const uploadInstrumentImage = async (templateId, file) =>
  request("POST", `${BASE}/templates/${templateId}/instrument-images`, await fileBody(file));

export const instrumentImageUrl = (id) => `${BASE}/instrument-images/${encodeURIComponent(id)}/file`;

export const deleteInstrumentImage = (id) => request("DELETE", `${BASE}/instrument-images/${encodeURIComponent(id)}`);
