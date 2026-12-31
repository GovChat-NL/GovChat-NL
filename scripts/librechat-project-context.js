"use strict";

// Opt-in bridge between LibreChat (v0.8.9+) chat projects and the n8n orchestrator.
//
// LibreChat resolves a project per chat turn and appends its instructions to the
// system prompt, while project files are only reachable through LibreChat's own
// file_search tool. The n8n orchestrator ignores both. This module lets the
// orchestrator read the same project context in three steps:
//
//   1. LibreChat request middleware: resolve the project of this turn with the
//      same rule as LibreChat (an existing conversation is authoritative, a new
//      conversation uses the requested project) and attach a short-lived signed
//      grant header to the per-request bridge endpoint configuration.
//   2. The bridge forwards the grant to n8n (bridge-project-context-preload.js).
//   3. n8n exchanges the grant at the private listener below for the project
//      instructions and the content of the project files.
//
// The grant is signed with a key derived from LibreChat's JWT_SECRET, so neither
// the bridge nor n8n can mint one for another user or project. The listener also
// requires the internal service token. Content is never logged.

const crypto = require("node:crypto");
const http = require("node:http");

const HEADER = "x-govchat-project-context";
const HEADER_NAME = "X-GovChat-Project-Context";
const BRIDGE_BASE_URL = "http://n8n-openai-bridge:3333/v1";
const OBJECT_ID = /^[a-f0-9]{24}$/i;
const GRANT_SHAPE = /^[A-Za-z0-9_-]{16,512}\.[A-Za-z0-9_-]{43}$/;
const DEFAULTS = Object.freeze({ ttlMs: 15 * 60 * 1000, maxChars: 60000, maxFiles: 25, ragK: 5, ragTimeoutMs: 15000 });
const CEILINGS = Object.freeze({ maxChars: 400000, maxFiles: 100, query: 2000, body: 65536 });

const b64 = (value) => Buffer.from(value).toString("base64url");
const same = (a, b) => typeof a === "string" && typeof b === "string" &&
  crypto.timingSafeEqual(crypto.createHash("sha256").update(a).digest(), crypto.createHash("sha256").update(b).digest());

function grantKey(secret) {
  if (typeof secret !== "string" || secret.length < 16) throw new Error("Project context signing secret missing");
  return crypto.createHmac("sha256", "govchat-project-context-v1").update(secret).digest();
}

function createGrant({ userId, projectId, secret, now = Date.now(), ttlMs = DEFAULTS.ttlMs }) {
  if (!OBJECT_ID.test(String(userId)) || !OBJECT_ID.test(String(projectId))) throw new Error("Invalid project grant subject");
  const payload = b64(JSON.stringify({ v: 1, u: String(userId), p: String(projectId), exp: now + ttlMs }));
  return payload + "." + crypto.createHmac("sha256", grantKey(secret)).update(payload).digest("base64url");
}

function verifyGrant(grant, secret, now = Date.now()) {
  if (typeof grant !== "string" || !GRANT_SHAPE.test(grant)) return null;
  const [payload, signature] = grant.split(".");
  const expected = crypto.createHmac("sha256", grantKey(secret)).update(payload).digest("base64url");
  if (!same(signature, expected)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
  if (!data || data.v !== 1 || !OBJECT_ID.test(String(data.u)) || !OBJECT_ID.test(String(data.p)) ||
      !Number.isSafeInteger(data.exp) || data.exp <= now) return null;
  return { userId: data.u, projectId: data.p };
}

/** Same rule as LibreChat's resolveChatProjectContext: a stored conversation is authoritative. */
async function resolveRequestProjectId({ body, userId, store }) {
  const requested = typeof body?.chatProjectId === "string" && OBJECT_ID.test(body.chatProjectId) ? body.chatProjectId : null;
  const conversationId = typeof body?.conversationId === "string" && body.conversationId !== "" &&
    body.conversationId !== "new" && body.conversationId.length <= 200 ? body.conversationId : null;
  if (conversationId) {
    const conversation = await store.findConversation(userId, conversationId);
    if (conversation) {
      const stored = conversation.chatProjectId;
      return typeof stored === "string" && OBJECT_ID.test(stored) ? stored : null;
    }
  }
  return requested;
}

function boundedInt(value, fallback, ceiling) {
  const number = Number(value);
  if (value == null || value === "" || !Number.isSafeInteger(number) || number < 1) return fallback;
  return Math.min(number, ceiling);
}

function isExpired(file, now) {
  if (file.expiredAt == null) return false;
  const expiry = file.expiredAt instanceof Date ? file.expiredAt.getTime() : Number(new Date(file.expiredAt));
  return !Number.isFinite(expiry) || expiry <= now;
}

/**
 * Loads instructions and file content for an owned project. Files with stored
 * extracted text are returned as (bounded) text; embedded-only files are searched
 * through the RAG API with the user's question, like LibreChat's file_search.
 */
async function loadProjectContext({ store, ragQuery, userId, projectId, query, maxChars, maxFiles, now = Date.now() }) {
  const project = await store.findProject(userId, projectId);
  // A store that applies LibreChat's own access rule (shared projects, v0.9.0+) may return a
  // project of another owner. Every other store is owner-only and is checked again here.
  const native = store.verifiesAccess === true;
  if (!project || (!native && String(project.user ?? userId) !== String(userId))) return { project: null, files: [] };
  // In a shared project a file stays in the library of whoever added it.
  const adders = new Map(native && Array.isArray(project.contributed)
    ? project.contributed.filter((ref) => ref && typeof ref.file_id === "string").map((ref) => [ref.file_id, String(ref.user)]) : []);
  const fileOwner = (fileId) => (native ? adders.get(fileId) ?? String(project.user) : String(userId));
  const charLimit = boundedInt(maxChars, DEFAULTS.maxChars, CEILINGS.maxChars);
  const fileLimit = boundedInt(maxFiles, DEFAULTS.maxFiles, CEILINGS.maxFiles);
  const rawInstructions = typeof project.instructions === "string" ? project.instructions : "";
  const instructions = rawInstructions.slice(0, charLimit);
  let budget = charLimit - instructions.length;

  const fileIds = [...new Set((Array.isArray(project.file_ids) ? project.file_ids : []).filter((id) => typeof id === "string" && id))];
  const selected = fileIds.slice(0, fileLimit);
  const records = selected.length ? await store.findFiles(userId, selected, project) : [];
  const byId = new Map((records || []).filter((file) => file && file.trashedAt == null &&
    String(file.user ?? fileOwner(file.file_id)) === fileOwner(file.file_id) &&
    (file.tenantId || null) === (project.tenantId || null)).map((file) => [file.file_id, file]));
  const question = typeof query === "string" ? query.trim().slice(0, CEILINGS.query) : "";

  const files = [];
  for (const fileId of selected) {
    const file = byId.get(fileId);
    const filename = typeof file?.filename === "string" ? file.filename.slice(0, 255) : "onbekend bestand";
    if (!file || isExpired(file, now) || (file.context != null && file.context !== "message_attachment")) {
      files.push({ file_id: fileId, filename, mode: "unavailable" });
      continue;
    }
    if (typeof file.text === "string" && file.text.trim()) {
      const content = file.text.slice(0, Math.max(0, budget));
      budget -= content.length;
      files.push({ file_id: fileId, filename, mode: content ? "text" : "omitted", content, truncated: content.length < file.text.length });
      continue;
    }
    if (file.embedded === true && ragQuery && question && budget > 0) {
      try {
        // The RAG API scopes embeddings to the file's owner; access to the project is decided above.
        const hits = await ragQuery({ userId: fileOwner(fileId), fileId, query: question });
        const parts = [];
        for (const hit of hits) {
          const prefix = Number.isInteger(hit.page) && hit.page >= 0 ? `[pagina ${hit.page + 1}] ` : "";
          const piece = (prefix + hit.content).slice(0, Math.max(0, budget));
          if (!piece) break;
          parts.push(piece);
          budget -= piece.length;
        }
        files.push({ file_id: fileId, filename, mode: parts.length ? "excerpts" : "no_match", content: parts.join("\n…\n") });
      } catch {
        files.push({ file_id: fileId, filename, mode: "unavailable" });
      }
      continue;
    }
    files.push({ file_id: fileId, filename, mode: file.embedded === true ? (budget > 0 ? "no_query" : "omitted") : "unavailable" });
  }
  return {
    project: { id: String(project._id ?? projectId), name: typeof project.name === "string" ? project.name.slice(0, 100) : "",
      instructions, instructionsTruncated: instructions.length < rawInstructions.length },
    files,
    omittedFiles: Math.max(0, fileIds.length - selected.length),
  };
}

/** HS256 token in the shape LibreChat's generateShortLivedToken creates for the RAG API. */
function signRagToken(userId, secret, now = Date.now(), ttlSeconds = 300) {
  const header = b64(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const iat = Math.floor(now / 1000);
  const payload = b64(JSON.stringify({ id: String(userId), iat, exp: iat + ttlSeconds }));
  return `${header}.${payload}.${crypto.createHmac("sha256", secret).update(`${header}.${payload}`).digest("base64url")}`;
}

function createRagQuery({ ragApiUrl, jwtSecret, fetchImpl = globalThis.fetch, k = DEFAULTS.ragK, timeoutMs = DEFAULTS.ragTimeoutMs }) {
  if (!ragApiUrl || !jwtSecret || typeof fetchImpl !== "function") return null;
  const url = String(ragApiUrl).replace(/\/+$/, "") + "/query";
  return async ({ userId, fileId, query }) => {
    const response = await fetchImpl(url, {
      method: "POST",
      headers: { authorization: `Bearer ${signRagToken(userId, jwtSecret)}`, "content-type": "application/json" },
      body: JSON.stringify({ file_id: fileId, query, k }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error("RAG_QUERY_FAILED");
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error("RAG_QUERY_INVALID");
    return data
      .filter((row) => Array.isArray(row) && typeof row[0]?.page_content === "string")
      .map(([doc, distance]) => ({ content: doc.page_content, page: doc.metadata?.page, distance: Number(distance) }))
      .sort((a, b) => (Number.isFinite(a.distance) ? a.distance : Infinity) - (Number.isFinite(b.distance) ? b.distance : Infinity));
  };
}

function readJson(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on("data", (chunk) => { size += chunk.length; if (size > limit) { reject(new Error("TOO_LARGE")); req.destroy(); } else chunks.push(chunk); });
    req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch { reject(new Error("INVALID_JSON")); } });
    req.on("error", reject);
  });
}

function createServer({ token, secret, getStore, ragQuery, maxChars, maxFiles, logger = console, now = Date.now }) {
  const send = (res, status, body) => { res.statusCode = status; res.setHeader("content-type", "application/json"); res.setHeader("cache-control", "no-store"); res.end(JSON.stringify(body)); };
  return http.createServer(async (req, res) => {
    if (req.method !== "POST" || req.url !== "/project-context") return send(res, 404, { ok: false, error: "not_found" });
    const presented = String(req.headers.authorization || "");
    const authorized = Boolean(token) && same(presented, `Bearer ${token}`);
    if (!authorized) return send(res, 401, { ok: false, error: "unauthorized" });
    let body;
    try { body = await readJson(req, CEILINGS.body); } catch { return send(res, 400, { ok: false, error: "invalid_request" }); }
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        Object.keys(body).some((key) => !["grant", "userId", "query", "maxChars"].includes(key)) ||
        (body.query != null && typeof body.query !== "string")) return send(res, 400, { ok: false, error: "invalid_request" });
    const subject = verifyGrant(body.grant, secret, now());
    if (!subject || subject.userId !== body.userId) return send(res, 403, { ok: false, error: "invalid_grant" });
    try {
      const requested = boundedInt(body.maxChars, maxChars ?? DEFAULTS.maxChars, CEILINGS.maxChars);
      const result = await loadProjectContext({ store: getStore(), ragQuery, userId: subject.userId, projectId: subject.projectId,
        query: body.query, maxChars: Math.min(requested, maxChars ?? CEILINGS.maxChars), maxFiles, now: now() });
      return send(res, 200, { ok: true, ...result });
    } catch (error) {
      logger.error?.("[govchat-project-context] Project context lookup failed", { code: error?.code || error?.message?.slice(0, 40) });
      return send(res, 503, { ok: false, error: "unavailable" });
    }
  });
}

/** Adds (or strips) the grant header on a per-request clone of the bridge endpoint configuration. */
async function attachProjectGrant(req, { endpoints, store, getStore, secret, now = Date.now() }) {
  const endpoint = req.body?.endpoint || req.body?.endpointOption?.endpoint;
  if (!endpoints.includes(endpoint) || !req.user) return false;
  const custom = req.config?.endpoints?.custom;
  const configured = Array.isArray(custom) ? custom.find((item) => item?.name === endpoint) : null;
  if (!configured || configured.baseURL !== BRIDGE_BASE_URL) return false;
  const userId = String(req.user.id ?? req.user._id ?? "");
  const projectId = OBJECT_ID.test(userId)
    ? await resolveRequestProjectId({ body: req.body, userId, store: store ?? getStore() })
    : null;
  const headers = { ...configured.headers };
  for (const key of Object.keys(headers)) if (key.toLowerCase() === HEADER) delete headers[key];
  if (projectId) headers[HEADER_NAME] = createGrant({ userId, projectId, secret, now });
  // Clone the request config; never mutate the shared configuration cache.
  req.config = { ...req.config, endpoints: { ...req.config.endpoints, custom: custom.map((item) => item === configured ? { ...item, headers } : item) } };
  return Boolean(projectId);
}

function mongooseStore(mongoose) {
  const model = (name) => {
    const found = mongoose?.models?.[name];
    if (!found) { const error = new Error("PROJECTS_UNSUPPORTED"); error.code = "PROJECTS_UNSUPPORTED"; throw error; }
    return found;
  };
  return {
    findConversation: (userId, conversationId) => model("Conversation").findOne({ conversationId, user: userId }).select({ chatProjectId: 1 }).lean(),
    findProject: (userId, projectId) => model("ChatProject").findOne({ _id: projectId, user: userId })
      .select({ name: 1, instructions: 1, file_ids: 1, user: 1, tenantId: 1 }).lean(),
    // trashedAt exists from v0.9.0 (restorable deleted files); null also matches older records.
    findFiles: (userId, fileIds) => model("File").find({ file_id: { $in: fileIds }, user: userId, trashedAt: null })
      .select({ file_id: 1, filename: 1, text: 1, embedded: 1, context: 1, expiredAt: 1, tenantId: 1, user: 1, trashedAt: 1 }).lean(),
  };
}

/** True when this LibreChat release decides project access itself (shared projects, v0.9.0+). */
function supportsNativeAccess(api, methods) {
  return typeof api?.projectReaderFor === "function" && typeof api?.canUseProjects === "function" &&
    typeof methods?.getChatProjectGrant === "function" && typeof methods?.getProjectFiles === "function" &&
    typeof methods?.getRoleByName === "function";
}

/**
 * Store for LibreChat v0.9.0+, where a project can be shared with people and groups. Who may
 * open a project, and which files belong to it, is decided by LibreChat's own functions, so a
 * member gets the same instructions and files here as in a chat with a native model, and
 * loses them at the same moment. Nothing about sharing is re-implemented.
 */
function nativeAccessStore({ mongoose, api, methods }) {
  const base = mongooseStore(mongoose);
  const viewerFor = async (userId) => {
    const User = mongoose?.models?.User;
    if (!User) { const error = new Error("PROJECTS_UNSUPPORTED"); error.code = "PROJECTS_UNSUPPORTED"; throw error; }
    const user = await User.findById(userId).select({ role: 1, idOnTheSource: 1, tenantId: 1 }).lean();
    return user ? { id: String(userId), role: user.role ?? null, idOnTheSource: user.idOnTheSource ?? null, tenantId: user.tenantId ?? null } : null;
  };
  return {
    verifiesAccess: true,
    findConversation: base.findConversation,
    async findProject(userId, projectId) {
      const viewer = await viewerFor(userId);
      if (!viewer) return null;
      // A role without the Projects permission runs every turn outside any project.
      if (!(await api.canUseProjects(viewer, "USE", { getRoleByName: methods.getRoleByName }))) return null;
      return api.projectReaderFor(viewer, { getChatProjectGrant: methods.getChatProjectGrant })(viewer.id, projectId);
    },
    async findFiles(_userId, fileIds, project) {
      const adders = new Map((Array.isArray(project?.contributed) ? project.contributed : []).map((ref) => [ref.file_id, ref.user]));
      const files = fileIds.map((file_id) => ({ file_id, user: String(adders.get(file_id) ?? project.user) }));
      return methods.getProjectFiles({ files, tenantId: project.tenantId ?? undefined, includeContent: true });
    },
  };
}

module.exports = {
  HEADER, HEADER_NAME, BRIDGE_BASE_URL, OBJECT_ID, DEFAULTS, CEILINGS,
  createGrant, verifyGrant, resolveRequestProjectId, loadProjectContext, signRagToken, createRagQuery,
  createServer, attachProjectGrant, mongooseStore, nativeAccessStore, supportsNativeAccess,
};
