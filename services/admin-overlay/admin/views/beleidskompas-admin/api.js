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
// The new template gets a copy of the documents of the library of template fromTemplateId.
export const saveAsNewTemplate = (name, flow, fromTemplateId) =>
  request("POST", `${BASE}/templates`, { name, flow, from_template_id: fromTemplateId }).then((data) => data.template);

// ── Documents ──────────────────────────────────────────────────────

// WIRED: GET /api/beleidskompas/documents (the libraries of all templates, each document with its template_id; without file contents)
export const listDocuments = () => request("GET", `${BASE}/documents`).then((d) => d.documents || []);

// WIRED: POST /api/beleidskompas/templates/:id/documents (file sent as base64)
export async function uploadDocument(templateId, file) {
  const contentBase64 = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
  return request("POST", `${BASE}/templates/${templateId}/documents`, {
    filename: file.name,
    mime_type: file.type || "application/octet-stream",
    content_base64: contentBase64,
  });
}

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
