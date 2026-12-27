"use strict";
const { configuredToolAvailability } = require("./manual-tools");

// Delegate access-token verification/revocation/tenant handling to pinned LibreChat.
// Do not reuse the older refresh-token-only helper: it cannot establish current rights.
function createManualContext({ baseUrl, fetchImpl = fetch, minimal = false, readTools = () => null, readApps = () => null, readFeatures = () => ({}), hasLearningLinks = () => false, authorityUrl, authorityToken }) {
  async function request(path, authorization, cookie, userAgent) {
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}${path}`, { headers: { authorization, accept: "application/json", ...(cookie ? { cookie } : {}), ...(userAgent ? { "user-agent": userAgent } : {}) }, signal: AbortSignal.timeout(5000), redirect: "error" });
    if (!response.ok) throw new Error("Trusted LibreChat context unavailable");
    const body = await response.text(); if (body.length > 250000) throw new Error("Context too large");
    // The pinned /api/files/config sends an empty 200 body for undefined YAML
    // fileConfig. That means its known default, NOT a transport failure.
    return body.trim() ? JSON.parse(body) : null;
  }
  function general(toolConfig) {
    const capabilities = ["chat", "history"];
    // UI visibility cannot override disabled/unknown effective upload configuration.
    // The agent has no authenticated file configuration; keep these passages closed.
    // These are trusted, existing backend product configurations, not manual settings.
    try { for (const [key, enabled] of Object.entries((toolConfig === undefined ? readTools() : toolConfig)?.tools || {})) if (enabled === true && ["nos_news", "l1_news", "time", "holidays", "calculator", "chart", "diagram", "wetten", "pdok", "bekendmakingen", "omgevingsloket", "cbs_statline", "rechtspraak", "kvk", "ruimtelijke_plannen", "knmi", "erfgoed", "ted", "lokale_regelgeving", "overheidsorganisaties", "algoritmeregister", "rdw"].includes(key)) capabilities.push(key); } catch { /* safe subset */ }
    // Learning resources are public links the organisation chose; the topic shows only when there are any.
    try { if (hasLearningLinks() === true) capabilities.push("learning"); } catch { /* no links */ }
    return { capabilities, rights: [] };
  }
  const object = value => value && typeof value === "object" && !Array.isArray(value);
  const validIdentity = identity => object(identity) && typeof identity.id === "string" && identity.id.length > 0 && identity.id.length <= 200 &&
    typeof identity.role === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(identity.role) &&
    identity.disabled !== true && identity.banned !== true && identity.active !== false;
  async function agent(req) {
    const handle = req?.get?.("x-govchat-manual-handle"), requestId = req?.get?.("x-govchat-manual-request"), binding = req?.get?.("x-govchat-manual-binding");
    if (authorityUrl && authorityToken) {
      if (![handle, requestId, binding].every(value => typeof value === "string" && /^[A-Za-z0-9_-]{43}$/.test(value))) throw new Error("Verified manual request context required");
      const response = await fetchImpl(authorityUrl.replace(/\/$/, "") + "/resolve", { method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { authorization: "Bearer " + authorityToken, "content-type": "application/json" }, body: JSON.stringify({ handle, request: requestId, binding }) });
      if (!response.ok) throw new Error("Manual request context rejected");
      const text = await response.text(); if (text.length > 20000) throw new Error("Manual context oversized");
      const resolved = JSON.parse(text);
      if (resolved.ok !== true || !resolved.context || typeof resolved.context.userId !== "string" || !Array.isArray(resolved.context.capabilities) || !Array.isArray(resolved.context.rights)) throw new Error("Manual context invalid");
      // Resolve current authority rights on every invocation, never body/AI roles.
      const trusted = resolved.context;
      applyConfiguredApps(trusted);
      return { ...trusted, scope: "user" };
    }
    // Public product configuration proves visibility, NOT anyone's PROMPTS.USE.
    // Grant only the generic capability; all guidance comes from the compiler.
    const context = general();
    let state = "unknown";
    try {
      const config = await request("/api/config", "");
      if (object(config) && object(config.interface) && typeof config.interface.prompts === "boolean") state = config.interface.prompts ? "user-dependent" : "disabled";
      if (state === "user-dependent") context.capabilities.push("prompts");
    } catch { /* availability remains unknown; no cached privilege fallback */ }
    return { ...context, scope: "common", availability: { promptLibrary: { state } } };
  }
  function applyConfiguredApps(context, features = readFeatures(), apps = readApps()) {
    try { if (hasLearningLinks() === true) context.capabilities.push("learning"); } catch { /* no links */ }
    if (features.image === true) context.capabilities.push("image");
    if (features.openbesluitvorming === true) context.capabilities.push("openbesluitvorming");
    // TOPdesk guidance concerns configured use, not access to actual articles.
    // Retrieval continues to require the separate bridge authorization handle.
    if (features.topdesk === true) context.capabilities.push("topdesk");
    if (features.document_library === true && require("./manual-features").resolveFeatureState(readTools(), "document_library") === "available") context.capabilities.push("document_library");
    if (apps?.enabled === true && apps.apps?.some(app => app.id === "transcriptie" && app.enabled !== false)) context.capabilities.push("transcript");
    context.capabilities = [...new Set(context.capabilities)];
  }
  async function user(req) {
    const authorization = req.get("authorization");
    // Only native strategy selectors, never the refresh/session credential.
    // openid_user_id is a native-signed JWT, not a short raw user ID. Preserve
    // its dots and bounded full value so native OpenID reuse can select and
    // verify the right strategy; forwarding does not establish identity here.
    const cookie = String(req.get("cookie") || "").slice(0, 8192).split(";").map(value => value.trim()).filter(value =>
      /^token_provider=[A-Za-z0-9_-]{1,100}$/.test(value) || /^openid_user_id=[A-Za-z0-9_.-]{1,2048}$/.test(value)
    ).join("; ");
    // Native file/config is browser-gated. Forward only the original bounded
    // transport header; it never supplies identity, permissions or capabilities.
    const rawUserAgent = String(req.get("user-agent") || "");
    const userAgent = rawUserAgent.length <= 512 && !/[\r\n]/.test(rawUserAgent) ? rawUserAgent : "";
    if (!/^Bearer [^\s]{1,8192}$/i.test(authorization || "")) return null;
    let identity;
    try { identity = await request("/api/user", authorization, cookie, userAgent); } catch { return null; }
    if (!validIdentity(identity)) return null;
    let context = general();
    try {
      const [config, role, files] = await Promise.all([request("/api/config", authorization, cookie, userAgent), request(`/api/roles/${encodeURIComponent(identity.role)}`, authorization, cookie, userAgent), request("/api/files/config", authorization, cookie, userAgent)]);
      if (!object(config) || !object(role) || (role.name !== undefined && role.name !== identity.role)) throw new Error("Effective context missing");
      // Build separately: failures below must not retain partially granted rights.
      const features = readFeatures(), tools = readTools(), apps = readApps();
      const effective = general(tools);
      const ui = config.interface || {};
      if (!object(ui)) throw new Error("Invalid interface context");
      const permissions = role.permissions?.PROMPTS || role.PROMPTS || {};
      if (!object(permissions)) throw new Error("Invalid role context");
      // Newer native config omits the legacy prompts interface field and uses
      // verified PROMPTS.USE directly. Unknown/missing role rights grant nothing.
      const promptsEnabled = ui.prompts === true || (object(config.interface) && ui.prompts === undefined && permissions.USE === true);
      if (promptsEnabled) effective.capabilities.push("prompts");
      for (const key of ["temporaryChat", "sharedLinks", "webSearch", "fileSearch"]) if (!minimal && ui[key] === true) effective.capabilities.push(key);
      if (!minimal && ui.modelSelect === true) effective.capabilities.push("models");
      if (files !== null && (!object(files) || (files.disabled !== undefined && typeof files.disabled !== "boolean") || (files.endpoints !== undefined && !object(files.endpoints)))) throw new Error("Invalid file context");
      const endpoint = files?.endpoints?.["govchat-orchestrator"] ?? files?.endpoints?.custom ?? files?.endpoints?.default;
      if (endpoint !== undefined && (!object(endpoint) || (endpoint.disabled !== undefined && typeof endpoint.disabled !== "boolean"))) throw new Error("Invalid endpoint context");
      if (files?.disabled !== true && endpoint?.disabled !== true) effective.capabilities.push("upload", "files");
      for (const [key, right] of [["USE", "use"], ["CREATE", "create"], ["CREATE", "edit"], ["SHARE", "share"], ["SHARE_PUBLIC", "sharePublic"]]) if (promptsEnabled && permissions[key] === true) effective.rights.push(`prompts.${right}`);
      // Apps are visible only from existing trusted app config; no webhook tokens leave here.
      if (apps?.enabled === true) for (const app of apps.apps || []) if (app.enabled !== false) {
        const key = { beleidskompas: "beleidskompas", versimpelaar: "simplifier", vertaler: "translator", anonimiseren: "anonymizer", "alt-teksten": "altTexts", vergelijken: "compare", transcriptie: "transcript", "afbeelding-generator": "image" }[app.id];
        // A launcher entry is not sufficient evidence that an optional backend works.
        if (key && (key !== "transcript" || features.transcript === true) && (key !== "image" || features.image === true)) effective.capabilities.push(key);
      }
      applyConfiguredApps(effective, features, apps);
      effective.toolAvailability = configuredToolAvailability({ features, tools, apps });
      // Only explicit false rights from the successfully verified current role
      // establish denial. A missing role/permission is unknown, never denied.
      effective.deniedRights = [];
      for (const [key, right] of [["USE", "use"], ["CREATE", "create"], ["CREATE", "edit"], ["SHARE", "share"], ["SHARE_PUBLIC", "sharePublic"]]) if (permissions[key] === false) effective.deniedRights.push(`prompts.${right}`);
      context = effective;
    } catch { /* authenticated safe generally available subset only */ }
    // Detect deletion/revocation or an identity/role change during the context reads.
    // This is not an atomic authorization snapshot; LibreChat remains the authority.
    let current;
    try { current = await request("/api/user", authorization, cookie, userAgent); } catch { return null; }
    if (!validIdentity(current) || current.id !== identity.id || current.role !== identity.role || current.tenantId !== identity.tenantId) return null;
    return { ...context, capabilities: [...new Set(context.capabilities)], userId: identity.id };
  }
  return { user, general, agent };
}
module.exports = { createManualContext };
