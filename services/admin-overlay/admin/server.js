const express = require("express");
const cookieParser = require("cookie-parser");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const path = require("path");
const sharp = require("sharp");
const { environmentDefaults, normalizeConfig, mergeConfig, atomicWriteJSON } = require("./lib/orchestrator-config");
const { createPromptStore } = require("./lib/orchestrator-prompt");
const { registerPromptRoutes } = require("./lib/orchestrator-prompt-routes");
const { createNameStore } = require("./lib/orchestrator-name");
const { registerNameRoutes } = require("./lib/orchestrator-name-routes");
const { createAppAccess, createAppAccessStore, createTokenVerifier, strategyCookie } = require("./lib/app-access");
const { registerAppAccessGuards, registerAppAccessRoutes } = require("./lib/app-access-routes");
const { createLimitsStore, createLimitCounters, createUsageLimits } = require("./lib/usage-limits");
const { createMembers, createModelLimit, registerUsageLimitGuards, registerUsageLimitRoutes } = require("./lib/usage-limits-routes");
const { createModelStore, SLOTS } = require("./lib/orchestrator-models");
const { registerModelRoutes } = require("./lib/orchestrator-model-routes");
const { createAutoModelStore } = require("./lib/auto-model");
const { createDisabledWorkflowsStore, registerDisabledWorkflowRoutes } = require("./lib/disabled-workflows");
const {
  blockDisabledApi, createFunctionaliteitenStore, filterApps, loadManifests, registerFunctionaliteitenRoutes,
} = require("./lib/functionaliteiten");
const { createLitellmModelCatalog } = require("./lib/litellm-model-catalog");
const { createSpeechLanguageStore } = require("./lib/speech-language");
const { registerSpeechLanguageRoutes } = require("./lib/speech-language-routes");
const { createLinkPreviewStore } = require("./lib/link-preview");
const { registerLinkPreviewRoutes, createImageRenderer } = require("./lib/link-preview-routes");
const { createTourStore } = require("./lib/tour");
const { createLearningLinksStore, registerLearningLinksRoutes } = require("./lib/learning-links");
const { createCrawlerSuggestionsStore, registerCrawlerSuggestionsRoutes } = require("./lib/crawler-suggestions");
const { registerTourRoutes, registerTourProgressRoutes } = require("./lib/tour-routes");
const { createTourProgressStore } = require("./lib/tour-progress");
const rateLimit = require("express-rate-limit");
const { createUtilityHandler, safeTokenEqual } = require("./lib/utility-tools");
const { createOmgevingsloketService } = require("./lib/utility-omgevingsloket");
const { createCbsStatlineService } = require("./lib/cbs-statline-service");
const { createKoppelingServices, KOPPELING_TOOLS } = require("./lib/koppelingen-services");
const { createOfficeStore } = require("./lib/office-store");
const { registerOfficeParsers, registerOfficeRoutes } = require("./lib/office-routes");
const { createDatasetStore } = require("./lib/dataset-store");
const { registerDatasetParsers, registerDatasetRoutes } = require("./lib/dataset-routes");
const { createManualStore } = require("./lib/manual-store");
const { createManualContext } = require("./lib/manual-context");
const { registerManualRoutes } = require("./lib/manual-routes");
const { ADMIN_SESSION_TTL_MS, isAdminSessionValid } = require("./lib/admin-session");
const { createLiveUserCheck } = require("./lib/live-user");
const { createAdminAudit, sessionCode } = require("./lib/admin-audit");
const { createPrivacyQueue } = require("./lib/privacy-queue");
const { registerPrivacyRoutes } = require("./lib/privacy-routes");
const { createArchiefSettings } = require("./lib/archief-settings");
const { createVernietigingLog } = require("./lib/archief-vernietiging");
const { registerArchiefRoutes } = require("./lib/archief-routes");
const { createPrivacySources } = require("./lib/privacy-sources");
const { createAdminAccounts, canEdit, canView, pageArea, roleLabels, writeArea } = require("./lib/admin-accounts");
const { createOidcClient, oidcSettings } = require("./lib/admin-oidc");
const { createSetupOverview } = require("./lib/admin-setup");
const { adminPasswordUsable, escapeHtml, passwordMatches, sameOriginWrite, securityHeaders, seedJSON } = require("./lib/admin-security");
const { createVersimpelaarService } = require("./lib/versimpelaar-service");
const { registerVersimpelaarRoutes } = require("./lib/versimpelaar-routes");
const { sanitizeAppsConfig } = require("./lib/apps-config");
const { createTranscriptieService } = require("./lib/transcriptie-service");
const { registerTranscriptieRoutes, registerTranscriptieAdminRoutes } = require("./lib/transcriptie-routes");
const { createVertalerSettings } = require("./lib/vertaler-settings");
const { createVertalerService } = require("./lib/vertaler-service");
const { registerVertalerRoutes, registerVertalerAdminRoutes } = require("./lib/vertaler-routes");
const { createAnonimiserenSettings } = require("./lib/anonimiseren-settings");
const { withTile: withAnonimiserenTile } = require("./lib/anonimiseren-core");
const { withoutUnavailableApps } = require("./lib/app-availability");
const { createAnonimiserenService } = require("./lib/anonimiseren-service");
const { registerAnonimiserenRoutes, registerAnonimiserenAdminRoutes, registerChatMaskRoutes, chatMaskPublic, CHAT_MASK_FILE } = require("./lib/anonimiseren-routes");
const { createAltTekstenSettings } = require("./lib/alt-teksten-settings");
const { withTile: withAltTekstenTile } = require("./lib/alt-teksten-core");
const { createAltTekstenService } = require("./lib/alt-teksten-service");
const { registerAltTekstenRoutes, registerAltTekstenAdminRoutes } = require("./lib/alt-teksten-routes");
const { createDocumentOcrSettings, registerDocumentOcrAdminRoutes } = require("./lib/document-ocr");
const { backupCheck, createSystemStatus, registerSystemStatusRoutes } = require("./lib/system-status");
const { createModelFallbackSettings, registerModelFallbackRoutes } = require("./lib/model-fallbacks");
const { createAnnouncementSettings } = require("./lib/announcement-settings");
const { registerAnnouncementRoutes } = require("./lib/announcement-routes");
const { createFeedbackSuggestionPublisher } = require("./lib/feedback-suggestions");
const { registerIngestHistoryRoutes } = require("./lib/ingest-history");
const { registerVectorSyncRoutes } = require("./lib/vector-sync");
const { createSourceLinkStore, createSourceOriginalStore } = require("./lib/document-library-links");
const { registerDocumentLibraryRoutes, protectLegacyLibraryChange } = require("./lib/document-library-routes");
const { adminRedirectPath, canonicalizeAdminPage } = require("./lib/admin-navigation");
const { applyAdminShell, registerAdminAssetRoutes, NAV_GROUPS } = require("./lib/admin-shell");
const { readVersion, versionLabel } = require("./lib/version");
const { createMetrics, registerMetricsRoutes } = require("./lib/metrics");
const { syncAppsDefaults, markAppsCustomized, clearAppsCustomized, normalizeLanding } = require("./lib/apps-defaults");
const { createErrorReferences, prefixConsole } = require("./lib/error-references");
const { registerErrorReferenceRoutes } = require("./lib/error-reference-routes");
const { createInsightsSource } = require("./lib/insights-source");
const { createInsightsSettings } = require("./lib/insights-settings");
const { createFeedbackInsights } = require("./lib/feedback-insights");
const { registerFeedbackInsightsRoutes } = require("./lib/feedback-insights-routes");
const { createUsageInsights } = require("./lib/usage-insights");
const { registerUsageInsightsRoutes } = require("./lib/usage-insights-routes");
const { createUsageQuality } = require("./lib/usage-quality");
const { createLitellmSpend } = require("./lib/litellm-spend");
const { matcher: networkMatcher, plainAddress, isPrivateAddress, trustProxySetting } = require("./lib/client-address");
const { createSecuritySettings } = require("./lib/security-settings");
const { createGeoLookup } = require("./lib/geoip");
const { createSecurityGeo } = require("./lib/security-geo");
const { startVisitLog } = require("./lib/visit-log");
const { registerSecurityRoutes } = require("./lib/security-routes");
const { createAlertSettings } = require("./lib/alert-settings");
const { createAppUsage, dayKey } = require("./lib/app-usage");
const { createAlerts } = require("./lib/alerts");
const { createAlertRules } = require("./lib/alert-rules");
const { registerAlertRoutes } = require("./lib/alert-routes");
const { createDashboardSettings, createDashboardStore } = require("./lib/dashboard");
const { createToolCalls } = require("./lib/tool-calls");
const { registerDashboardRoutes } = require("./lib/dashboard-routes");
const { summarizeErrors } = require("./lib/error-kinds");
const { createSecretAges } = require("./lib/secret-ages");
const { computeSignals } = require("./lib/security-signals");
const { detectAttacks } = require("./lib/attack-patterns");
const { createSiem } = require("./lib/siem");
const { smtpSettings, sendMail } = require("./lib/smtp");
const { webhookSettings, sendWebhook } = require("./lib/alert-webhook");

const app = express();
app.disable("x-powered-by");
// Paden zijn hoofdlettergevoelig, net als in de proxy ervoor. Anders bereikt
// /api/Internal/... een route die de proxy alleen als /api/internal/ afsluit,
// en mist de controle op uitgezette functionaliteiten een pad als /api/Vertaler.
app.set("case sensitive routing", true);
// Healthcheck van Docker (docker-compose.yml): vóór alle middleware, zodat hij
// niet in de metrics, het logboek of de rolcontrole terechtkomt. Niet via de proxy.
app.get("/healthz", (req, res) => res.type("text/plain").send("ok\n"));
// Het echte adres van de bezoeker: alleen overnemen van de proxy's die in
// GOVCHAT_ADMIN_TRUSTED_PROXIES staan (docs/beveiliging.md). Leeg: niemand.
const TRUSTED_PROXIES = trustProxySetting(process.env);
app.set("trust proxy", TRUSTED_PROXIES.setting);
// Referentiecode per verzoek (X-Request-Id van de proxy): in elke logregel, en
// fouten komen in het register dat de helpdesk doorzoekt (Foutmeldingen).
prefixConsole(console);
// Metrics voor de eigen monitoring (standaard uit; docs/monitoring.md).
const metrics = createMetrics({ dataDir: process.env.DATA_DIR || "/data", version: () => readVersion()?.version || "" });
app.use(metrics.middleware);
const errorReferences = createErrorReferences({ dataDir: process.env.DATA_DIR || "/data", publishDir: process.env.PUBLISH_DIR || "/publish", onRecord: metrics.observeError });
app.use(errorReferences.middleware);
// Express 5 leaves req.body undefined when no parser ran. The routes expect an
// empty object then, as under Express 4, so a request without a body gets a 400
// from the validation instead of a 500 from a TypeError.
app.use((req, res, next) => { if (req.body === undefined) req.body = {}; next(); });
app.use(securityHeaders);
app.use(canonicalizeAdminPage);
// Wijzigingslogboek: legt elke wijziging met een beheerderssessie vast,
// vóór alle routes, zodat geen beheerroute erbuiten valt.
const adminAudit = createAdminAudit({ dataDir: process.env.DATA_DIR || "/data" });
const auditCookies = cookieParser();
app.use((req, res, next) => auditCookies(req, res, () => adminAudit.middleware({
  isAdmin: (r) => isAuthenticated(r),
  sessionOf: (r) => r.cookies?.session,
  actorOf: (r) => currentAdmin(r)?.name,
})(req, res, next)));
// Rollen: een beheerder ziet alleen de pagina's van zijn rol en wijzigt alleen
// wat bij zijn rol hoort. Ook dit staat vóór alle routes.
app.use((req, res, next) => auditCookies(req, res, () => enforceAdminRole(req, res, next)));
const PORT = process.env.PORT || 3002;
// No built-in password: without a usable ADMIN_PASSWORD nobody can log in.
const ADMIN_PASSWORD = String(process.env.ADMIN_PASSWORD || "");
const ADMIN_LOGIN_ENABLED = adminPasswordUsable(ADMIN_PASSWORD);
// Persoonlijke accounts via de identiteitsprovider (zie docs/beheerders-en-rollen.md).
const ADMIN_OIDC = oidcSettings(process.env);
for (const problem of ADMIN_OIDC.problems) console.warn(`[govchat-admin] Aanmelden via de identiteitsprovider staat uit: ${problem}`);
const adminOidc = ADMIN_OIDC.enabled ? createOidcClient(ADMIN_OIDC) : null;
const adminAccounts = createAdminAccounts({ dataDir: process.env.DATA_DIR || "/data", passwordUsable: ADMIN_LOGIN_ENABLED, oidcConfigured: ADMIN_OIDC.enabled });
const PASSWORD_ACCOUNT_NAME = "Gedeeld wachtwoord";
// Leeg betekent: geen CORS-header. Een andere herkomst mag de configuratie dan niet lezen.
const CORS_ORIGIN = String(process.env.CORS_ORIGIN || "").trim();
const PUBLIC_BASE_URL = String(process.env.PUBLIC_BASE_URL || "").trim();
const DATA_DIR = process.env.DATA_DIR || "/data";
// Beveiliging (docs/beveiliging.md): instellingen, plaatsdatabase en tellingen per plaats.
const securitySettings = createSecuritySettings({ dataDir: DATA_DIR });
const geoLookup = createGeoLookup({ file: String(process.env.GOVCHAT_GEOIP_DB ?? "/geoip/plaatsen.mmdb").trim() });
const securityGeo = createSecurityGeo({ dataDir: DATA_DIR, lookup: (ip) => geoLookup.lookup(ip) });
const LOGIN_LAYERS = { "aanmelding": "beheer_gelukt", "mislukte aanmelding": "beheer_mislukt", "toegang geweigerd": "beheer_mislukt" };
adminAudit.subscribe((entry) => {
  const layer = LOGIN_LAYERS[entry.event];
  if (!layer || !entry.ip || !securitySettings.values().mapEnabled) return;
  securityGeo.record(layer, entry.ip);
});
// Bezoekregels van nginx via syslog; alleen als GOVCHAT_VISIT_LOG_PORT is gezet.
let visitLog = null;
const VISIT_LOG_PORT = Number.parseInt(String(process.env.GOVCHAT_VISIT_LOG_PORT || ""), 10);
if (Number.isInteger(VISIT_LOG_PORT) && VISIT_LOG_PORT > 0 && VISIT_LOG_PORT < 65536) {
  const fromProxy = (address) => isPrivateAddress(address);
  visitLog = startVisitLog({ port: VISIT_LOG_PORT, allowed: fromProxy, record: (layer, address) => {
    if (securitySettings.values().mapEnabled) securityGeo.record(layer, address);
  } });
}
// Signalering (docs/signalering.md): meldingen per mail en webhook, SIEM en sleutelleeftijd.
const alertSettings = createAlertSettings({ dataDir: DATA_DIR });
const dashboardSettings = createDashboardSettings({ dataDir: DATA_DIR });
const dashboardStore = createDashboardStore({ dataDir: DATA_DIR, settings: dashboardSettings });
const SMTP = smtpSettings(process.env);
const ALERT_WEBHOOK = webhookSettings(process.env);
for (const problem of [...SMTP.problems, ALERT_WEBHOOK.problem].filter(Boolean)) console.warn(`[signalering] ${problem}`);
const siem = createSiem({ enabled: () => alertSettings.values().siemEnabled });
if (siem.status().problem) console.warn(`[signalering] ${siem.status().problem}`);
const secretAges = createSecretAges({ dataDir: DATA_DIR });
const alerts = createAlerts({
  dataDir: DATA_DIR, settings: alertSettings, siem,
  mail: { configured: () => SMTP.configured, problem: () => SMTP.problems[0] || "", send: (message) => sendMail(SMTP, message) },
  webhook: { configured: () => ALERT_WEBHOOK.configured, host: () => ALERT_WEBHOOK.host || "", problem: () => ALERT_WEBHOOK.problem || "", send: (item) => sendWebhook(ALERT_WEBHOOK, item) },
});
const alertRules = createAlertRules({ alerts, settings: alertSettings, audit: adminAudit, geoLookup });
adminAudit.subscribe((entry) => {
  siem.audit(entry);
  try { alertRules.onAudit(entry); } catch (error) { console.error(`[signalering] ${error.message}`); }
});
const alertSpend = createLitellmSpend();
let spendCache = { at: 0, value: null };
async function recentSpend() {
  if (!alertSpend.configured) return null;
  if (Date.now() - spendCache.at < 15 * 60_000) return spendCache.value;
  const day = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
  const value = await alertSpend.daily({ from: day(16), to: day(0) }).then((results) => ({ results }), (error) => ({ error: error.code === "REFUSED" ? `LiteLLM weigerde (status ${error.status})` : error.message }));
  spendCache = { at: Date.now(), value };
  return value;
}
// Inzicht → Gebruik levert budget, responstijd en apps; wordt verderop ingevuld.
const usageForSignals = { quality: null, apps: null, tools: null, limits: null };
// Mogelijke aanvallen in de laatste 24 uur, voor het signaal en de melding (lib/attack-patterns.js).
function recentAttacks(now = Date.now()) {
  const days = [];
  for (let i = 8; i >= 0; i--) days.push(dayKey(now - i * 86_400_000));
  return detectAttacks({
    audit: adminAudit.all(), errors: errorReferences.since(now - 9 * 86_400_000), failedPerHour: alertSettings.values().failedLoginsPerHour,
    chatFailures: securitySettings.values().mapEnabled ? securityGeo.daily("chat_mislukt", days) : [],
    locate: (ip) => geoLookup.lookup(ip), from: now - 86_400_000, to: now, now,
  });
}
async function currentSignals() {
  const values = alertSettings.values();
  return computeSignals({
    audit: adminAudit.all(),
    errors: errorReferences.since(Date.now() - 7 * 86_400_000),
    spend: values.costFactor ? await recentSpend() : null,
    secrets: secretAges.list({ maxAgeDays: values.secretMaxAgeDays, warnDays: values.secretWarnDays, expiry: values.secretExpiry }),
    backup: backupCheck(DATA_DIR, Date.now()),
    quality: usageForSignals.quality ? await usageForSignals.quality.overview().catch(() => null) : null,
    apps: usageForSignals.apps ? usageForSignals.apps.summary({ days: 7, minGroup: 1 }) : null,
    tools: usageForSignals.tools ? usageForSignals.tools.summary({ days: 7 }) : null,
    attacks: securitySettings.values().enabled ? recentAttacks() : null,
    limits: usageForSignals.limits ? usageForSignals.limits.overview() : null,
    settings: values,
  });
}
secretAges.refresh();
setTimeout(function checkSignals() {
  currentSignals().then((list) => alertRules.onSignals(list)).catch((error) => console.error(`[signalering] ${error.message}`))
    .finally(() => setTimeout(checkSignals, 5 * 60_000).unref());
}, 60_000).unref();
for (const signal of ["SIGTERM", "SIGINT"]) process.once(signal, () => { securityGeo.flush(); siem.close(); process.exit(0); });
const PUBLISH_DIR = process.env.PUBLISH_DIR || "/publish";
const APPS_DEFAULTS_FILE = path.join(__dirname, "defaults", "apps.json");
const SESSION_SECRET = crypto.randomBytes(32).toString("hex");
const IMAGE_JOBS_ENABLED = String(process.env.IMAGE_JOBS_ENABLED || "false").toLowerCase() === "true";
const IMAGE_JOBS_WEBHOOK_URL = String(
  process.env.IMAGE_JOBS_WEBHOOK_URL || "http://n8n:5678/webhook/image-generator",
).trim();
const IMAGE_JOBS_WEBHOOK_TOKEN = String(
  process.env.IMAGE_JOBS_WEBHOOK_TOKEN || "",
).trim();
const IMAGE_JOBS_CONCURRENCY = Math.max(
  1,
  Number.parseInt(String(process.env.IMAGE_JOBS_CONCURRENCY || "1"), 10) || 1,
);
const IMAGE_JOBS_TTL_HOURS = Math.max(
  1,
  Number.parseInt(String(process.env.IMAGE_JOBS_TTL_HOURS || "24"), 10) || 24,
);
const CRAWLER_N8N_WEBHOOK_URL = String(
  process.env.CRAWLER_N8N_WEBHOOK_URL || "http://n8n:5678/webhook/govcrawler-run",
).trim();
const CRAWLER_N8N_WEBHOOK_TOKEN = String(
  process.env.CRAWLER_N8N_WEBHOOK_TOKEN || "",
).trim();
const CRAWLER_INTERNAL_TOKEN = String(
  process.env.CRAWLER_INTERNAL_TOKEN || "",
).trim();
const CRAWLER_RUNS_LIMIT = Math.max(
  10,
  Number.parseInt(String(process.env.CRAWLER_RUNS_LIMIT || "200"), 10) || 200,
);
const ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS_DEFAULT = Math.max(
  50000,
  Number.parseInt(String(process.env.N8N_ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS || "450000"), 10) || 450000,
);
const ORCHESTRATOR_IMAGE_MAX_RESOLUTION_PX_DEFAULT = Math.max(
  512,
  Number.parseInt(String(process.env.N8N_ORCHESTRATOR_IMAGE_MAX_RESOLUTION_PX || "1568"), 10) || 1568,
);
const LIBRECHAT_INTERNAL_URL = String(process.env.LIBRECHAT_INTERNAL_URL || "http://librechat:3080").trim();
const MANUAL_HARD_DISABLED = String(process.env.GOVCHAT_MANUAL_HARD_DISABLED || "false");
if (!["true", "false"].includes(MANUAL_HARD_DISABLED)) throw new Error("GOVCHAT_MANUAL_HARD_DISABLED must be true or false");
const manualStore = createManualStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR,
  hardDisabled: MANUAL_HARD_DISABLED === "true", configFile: String(process.env.GOVCHAT_MANUAL_CONFIG_FILE || ""),
  appTitle: process.env.APP_TITLE || "" });
// Learning resources about AI: shown after the tour and as a topic in the manual when there are any.
const learningLinksStore = createLearningLinksStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
const manualContext = createManualContext({ baseUrl: LIBRECHAT_INTERNAL_URL, hasLearningLinks: () => learningLinksStore.hasLinks(),
  minimal: process.env.GOVCHAT_MINIMAL_UI === "true", readTools: () => readOrchestratorConfig(), readApps: () => readLauncherApps(),
  authorityUrl: process.env.GOVCHAT_MANUAL_USER_CONTEXT === "true" ? "http://librechat:3091" : undefined, authorityToken: CRAWLER_INTERNAL_TOKEN,
  readFeatures: () => require("./lib/manual-features").configuredFeatures({ filename: process.env.GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE || "/app/configured-orchestrator.json",
    policy: readOrchestratorConfig(),
    // Native image-tool opt-in is not the independent image-jobs endpoint flag.
    image: process.env.N8N_ENABLE_IMAGE_TOOL === "true" ? true : process.env.N8N_ENABLE_IMAGE_TOOL === "false" ? false : undefined,
    topdesk: process.env.N8N_ENABLE_TOPDESK_SEARCH === "true" ? true : process.env.N8N_ENABLE_TOPDESK_SEARCH === "false" ? false : undefined,
    // The transcription app has its own backend in this service.
    transcript: process.env.TRANSCRIPTIE_ENABLED !== "false" }) });
const BELEIDSKOMPAS_STATE_FILE = "beleidskompas-state.json";
const BELEIDSKOMPAS_LIVE_FILE = "beleidskompas-config.json";
const BELEIDSKOMPAS_FEEDBACK_FILE = "beleidskompas-feedback.json";
const BELEIDSKOMPAS_FEEDBACK_MAX = 500;
const BELEIDSKOMPAS_WORKFLOWS_DIR_NAME = "beleidskompas-workflows";
const BELEIDSKOMPAS_HOOFDAGENT_WEBHOOK_PATH_DEFAULT = "beleidskompas-hoofdagent";
const BELEIDSKOMPAS_N8N_BASE_URL = String(process.env.BELEIDSKOMPAS_N8N_BASE_URL || "http://n8n:5678").replace(/\/$/, "");
const TRANSCRIPT_AUTH_DEBUG = String(process.env.TRANSCRIPT_AUTH_DEBUG || "false").toLowerCase() === "true";
const LIBRECHAT_JWT_REFRESH_SECRET = String(process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || "").trim();

// Active sessions (in-memory, resets on restart)
const sessions = new Map();
const imageJobs = new Map();
const imageJobQueue = [];
let imageWorkersActive = 0;
function decodeBase64Url(input) {
  const raw = String(input || "").replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (raw.length % 4)) % 4;
  const padded = raw + "=".repeat(padLen);
  return Buffer.from(padded, "base64").toString("utf-8");
}

function verifyJwtHs256(token, secret) {
  try {
    if (!token || !secret) return null;
    const parts = String(token).split(".");
    if (parts.length !== 3) return null;
    const [headerB64, payloadB64, sigB64] = parts;
    const signingInput = `${headerB64}.${payloadB64}`;

    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(signingInput)
      .digest("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/g, "");

    const sigA = Buffer.from(String(sigB64 || ""));
    const sigB = Buffer.from(String(expectedSig || ""));
    if (sigA.length !== sigB.length || !crypto.timingSafeEqual(sigA, sigB)) return null;

    const header = JSON.parse(decodeBase64Url(headerB64));
    if (String(header?.alg || "").toUpperCase() !== "HS256") return null;

    const payload = JSON.parse(decodeBase64Url(payloadB64));
    const nowSec = Math.floor(Date.now() / 1000);
    if (!Number.isFinite(Number(payload?.exp)) || Number(payload.exp) <= nowSec) return null;
    if (Number.isFinite(Number(payload?.nbf)) && Number(payload.nbf) > nowSec) return null;
    return payload;
  } catch {
    return null;
  }
}

// Login via OpenID (Entra) with OPENID_REUSE_TOKENS=true: LibreChat then stores the
// identity provider's refresh token in `refreshToken`, which we cannot verify. The user
// is in `openid_user_id` instead: a JWT that LibreChat signs with JWT_REFRESH_SECRET and,
// from v0.8.8 on, binds to that refresh token with a SHA-256 hash. Same check as LibreChat.
function userIdFromOpenIdMarker(req, refreshToken) {
  if (req.cookies?.token_provider !== "openid") return "";
  const marker = verifyJwtHs256(String(req.cookies?.openid_user_id || "").trim(), LIBRECHAT_JWT_REFRESH_SECRET);
  if (!marker || typeof marker !== "object") return "";
  if (marker.refreshTokenHash !== undefined) {
    if (typeof marker.refreshTokenHash !== "string" || !refreshToken) return "";
    const actual = Buffer.from(crypto.createHash("sha256").update(refreshToken).digest("base64url"));
    const expected = Buffer.from(marker.refreshTokenHash);
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return "";
  }
  return String(marker.id || "").trim();
}

function userIdFromRefreshJwt(token) {
  if (!token) return "";
  const payload = verifyJwtHs256(token, LIBRECHAT_JWT_REFRESH_SECRET);
  if (!payload || typeof payload !== "object") return "";
  return String(payload.id || payload.userId || payload.sub || "").trim();
}

function resolveUserFromVerifiedRefreshToken(req) {
  const token = String(req.cookies?.refreshToken || "").trim();
  if (!LIBRECHAT_JWT_REFRESH_SECRET) return null;

  // Both checks verify a signature; neither result decides whether the other runs.
  const id = userIdFromOpenIdMarker(req, token) || userIdFromRefreshJwt(token);
  if (!id) return null;

  return {
    id,
    email: undefined,
    username: undefined,
    label: id,
    source: "refreshToken",
  };
}

// ── Functionaliteiten (docs/functionaliteiten.md) ──────────────────
// Eén schakelaar per functionaliteit: GOVCHAT_FUNCTIONALITEITEN in .env, een
// opgeslagen keuze in dit paneel gaat voor. Een uitgezette functionaliteit
// heeft geen app in het menu en haar API geeft 404; vóór alle app-routes.
const functionaliteitenStore = createFunctionaliteitenStore({
  dataDir: DATA_DIR,
  manifests: loadManifests(process.env.GOVCHAT_FUNCTIONALITEITEN_DIR || "/functionaliteiten"),
});
app.use(blockDisabledApi(functionaliteitenStore));

// ── Middleware ──────────────────────────────────────────────────────
registerDocumentLibraryRoutes(app, {
  isAuthenticated,
  getSession: req => isAuthenticated(req) ? sessions.get(req.cookies.session) : null,
  requireUser: requireLibreChatUser,
  token: String(process.env.API_PROXY_TOKEN || CRAWLER_INTERNAL_TOKEN).trim(),
  publicBaseUrl: PUBLIC_BASE_URL,
  sourceLinks: createSourceLinkStore({ dataDir: DATA_DIR }),
  sourceOriginals: createSourceOriginalStore({ dataDir: DATA_DIR }),
  getPolicy: () => readOrchestratorConfig().features.document_library,
  setPolicy: enabled => {
    const next = validateOrchestratorConfig({ features: { document_library: enabled } });
    atomicWriteJSON(DATA_DIR, "orchestrator-config.json", next);
    publishOrchestratorConfig();
  },
  readFeatures: () => require("./lib/manual-features").configuredFeatures({
    filename: process.env.GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE || "/app/configured-orchestrator.json",
    policy: readOrchestratorConfig(),
  }),
});
app.use("/api/internal/manual", express.json({ limit: "2kb", strict: true }));
app.use(["/api/manual", "/api/admin/manual"], express.json({ limit: "2200kb", strict: true }));
app.use(["/api/manual", "/api/admin/manual", "/api/internal/manual"], (err, req, res, next) => {
  if (!err) return next();
  res.set("Cache-Control", "private, no-store");
  return res.status(err.status === 413 ? 413 : 400).json({ ok: false, error: { code: err.status === 413 ? "INPUT_TOO_LARGE" : "INVALID_JSON", message: "Ongeldige of te grote handleidinginvoer" } });
});
// Access per group: before the routes of the apps, so a restricted app
// refuses a user without one of its groups before anything else happens.
const appAccessStore = createAppAccessStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
const verifyChatUser = createTokenVerifier({ baseUrl: LIBRECHAT_INTERNAL_URL });
const appAccess = createAppAccess({ store: appAccessStore, verify: verifyChatUser });
registerAppAccessGuards(app, { access: appAccess });
// Limieten per gebruiker en groep (docs/limieten.md): na de toegang per groep,
// vóór de apps zelf. Staat standaard uit; dan gaat elk verzoek ongemoeid door.
const limitsStore = createLimitsStore({ dataDir: DATA_DIR });
const limitCounters = createLimitCounters({ dataDir: DATA_DIR });
// De namen van de modellen komen uit de modelkeuze, die verderop wordt aangemaakt.
const limitModels = { store: null };
const limitModelList = () => { const config = limitModels.store.read(); return SLOTS.map(slot => ({ slot, label: config.models[slot].label, visible: Boolean(config.enabled && config.models[slot].visible) })); };
const usageLimits = createUsageLimits({ store: limitsStore, counters: limitCounters, modelLabels: () => Object.fromEntries(limitModelList().map(model => [model.slot, model.label])) });
const limitMembers = createMembers({ verify: verifyChatUser, claims: () => appAccessStore.read().claims });
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => limitCounters.flush());
usageForSignals.limits = usageLimits;
registerUsageLimitGuards(app, { limits: usageLimits, store: limitsStore, members: limitMembers, token: CRAWLER_INTERNAL_TOKEN, extractToken });
// Register before the legacy global body parser: uploads remain bounded binary
// requests, and authentication/CSRF checks happen before reading their bodies.
// Versimpelaar and Vertaler hold the user's own texts and documents: LibreChat
// confirms the access token, so a logout or ban counts within a minute.
const liveLibreChatUser = createLiveUserCheck({ resolveUser: (req) => resolveLibreChatUserByBearer(req) });
async function requireLiveLibreChatUser(req, res, next) {
  const user = await liveLibreChatUser(req);
  if (!user) return res.status(401).json({ ok: false, error: { code: "UNAUTHORIZED", message: "Niet ingelogd" } });
  req.librechatUser = user;
  next();
}
// Gebruik van de apps buiten de chat (docs/inzicht-gebruik.md): alleen tellingen per dag.
const appUsage = createAppUsage({ dataDir: DATA_DIR });
appUsage.prune();
setInterval(() => appUsage.prune(), 24 * 3_600_000).unref();
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => appUsage.flush());
// Aanroepen van de hulpmiddelen van de assistent die via dit paneel lopen
// (docs/inzicht-gebruik.md): alleen tellingen per dag, met foutcode en duur.
const toolCalls = createToolCalls({ dataDir: DATA_DIR });
toolCalls.prune();
setInterval(() => toolCalls.prune(), 24 * 3_600_000).unref();
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => toolCalls.flush());
const TOOL_ROUTES = [
  [/^\/api\/orchestrator\/tools\/([a-z0-9_]{1,40})$/, match => match[1]],
  [/^\/api\/office\/tools\/([a-z-]{1,40})$/, match => `office:${match[1]}`],
  [/^\/api\/datasets\/tool$/, () => "datasets"],
  [/^\/api\/internal\/manual$/, () => "handleiding"],
];
app.use((req, res, next) => {
  if (req.method !== "POST") return next();
  for (const [pattern, name] of TOOL_ROUTES) {
    const match = pattern.exec(req.path);
    if (match) return toolCalls.middleware(() => name(match))(req, res, next);
  }
  next();
});
// Office-documenten: elke aanroep van een hulpmiddel uit de chat telt als taak, met de duur van het verzoek.
app.use((req, res, next) => {
  if (req.method !== "POST" || !/^\/api\/office\/tools\/[a-z-]{1,40}$/.test(req.path)) return next();
  const started = Date.now();
  res.on("finish", () => {
    if (res.statusCode === 401 || res.statusCode === 503) return;
    const user = typeof req.body?.userId === "string" ? req.body.userId : "";
    appUsage.record({ app: "office", ok: res.statusCode < 400, durationMs: Date.now() - started, user });
  });
  next();
});
const versimpelaarService = createVersimpelaarService({ dataDir: DATA_DIR, onFailure: errorReferences.recordTaskFailure, onFinish: appUsage.record });
registerVersimpelaarRoutes(app, {
  service: versimpelaarService,
  requireUser: requireLiveLibreChatUser,
  publicBaseUrl: PUBLIC_BASE_URL,
});
// Vertaler app: same pattern as the Versimpelaar. Settings saved in the admin
// panel win over the environment and apply without a restart.
const vertalerSettings = createVertalerSettings({ dataDir: DATA_DIR });
const announcementSettings = createAnnouncementSettings({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
const vertalerService = createVertalerService({ dataDir: DATA_DIR, settings: vertalerSettings, onFailure: errorReferences.recordTaskFailure, onFinish: appUsage.record });
registerVertalerRoutes(app, {
  service: vertalerService,
  requireUser: requireLiveLibreChatUser,
  publicBaseUrl: PUBLIC_BASE_URL,
});
// Anonimiseren app: documents are redacted through the internal detection
// service. Off until an administrator enables it; settings saved in the admin
// panel win over the environment and apply without a restart.
const anonimiserenSettings = createAnonimiserenSettings({ dataDir: DATA_DIR });
// Alt-teksten app (docs/alt-teksten.md): off until an administrator enables it,
// like Anonimiseren; the admin panel wins over the environment.
const altTekstenSettings = createAltTekstenSettings({ dataDir: DATA_DIR });
// Tekstherkenning in documentuploads (docs/tekstherkenning.md). Een ongeldige
// omgevingswaarde stopt het starten, zoals bij de andere instellingen.
const documentOcrSettings = createDocumentOcrSettings({ dataDir: DATA_DIR, configDir: process.env.DOCUMENT_OCR_CONFIG_DIR || null });
try { documentOcrSettings.init(); } catch (error) { console.error(`[document-ocr] ${error.message}`); }
// Uitwijkmodel in LiteLLM (docs/uitwijkmodel.md). Het paneel publiceert zijn keuze
// voor de callback in de LiteLLM-container en leest terug wanneer er is uitgeweken.
const modelFallbackSettings = createModelFallbackSettings({ dataDir: DATA_DIR, configDir: process.env.GOVCHAT_UITWIJKMODEL_DIR || null });
try { modelFallbackSettings.init(); } catch (error) { console.error(`[uitwijkmodel] ${error.message}`); }
// Launcher tiles as users see them: the Anonimiseren and Alt-teksten tiles follow their app switch.
function readLauncherApps() {
  const withAnonimiseren = withAnonimiserenTile(readAppsConfig(), anonimiserenSettings.current().enabled === true);
  const withAltTeksten = withAltTekstenTile(withAnonimiseren, altTekstenSettings.current().enabled === true);
  // Een app die met zijn schakelaar uit staat, antwoordt 404: bied hem dan ook
  // nergens aan (appkiezer, startscherm, menu "Verder in").
  const apps = withoutUnavailableApps(withAltTeksten, {
    transcriptie: transcriptieService.config.enabled === true,
    versimpelaar: versimpelaarService.config.enabled === true,
    vertaler: vertalerSettings.current().enabled === true,
    afbeeldingen: IMAGE_JOBS_ENABLED,
  });
  // Apps van uitgezette functionaliteiten verdwijnen uit het menu. Bij een
  // onleesbare opgeslagen keuze tonen we ze niet: liever een knop te weinig.
  const state = functionaliteitenStore.current();
  return filterApps(apps, functionaliteitenStore.manifests, state ? state.aan : []);
}
const anonimiserenService = createAnonimiserenService({ dataDir: DATA_DIR, settings: anonimiserenSettings, onFailure: errorReferences.recordTaskFailure, onFinish: appUsage.record });
registerAnonimiserenRoutes(app, {
  service: anonimiserenService,
  requireUser: requireLiveLibreChatUser,
  publicBaseUrl: PUBLIC_BASE_URL,
});
// Persoonsgegevens verbergen in de chat: eigen schakelaar, dezelfde herkenning.
registerChatMaskRoutes(app, {
  settings: anonimiserenSettings,
  service: anonimiserenService,
  requireUser: requireLiveLibreChatUser,
  publicBaseUrl: PUBLIC_BASE_URL,
});
const altTekstenService = createAltTekstenService({ dataDir: DATA_DIR, settings: altTekstenSettings, onFailure: errorReferences.recordTaskFailure, onFinish: appUsage.record });
registerAltTekstenRoutes(app, {
  service: altTekstenService,
  requireUser: requireLiveLibreChatUser,
  publicBaseUrl: PUBLIC_BASE_URL,
});
// Transcription app: also before the global body parser, because uploads
// are streamed to disk and audio chunks are raw bodies.
const transcriptieService = createTranscriptieService({
  dataDir: DATA_DIR,
  enabled: process.env.TRANSCRIPTIE_ENABLED !== "false",
  litellmUrl: process.env.TRANSCRIPTIE_LITELLM_URL || process.env.LITELLM_URL || "http://litellm:4000",
  litellmKey: process.env.TRANSCRIPTIE_LITELLM_API_KEY || process.env.LITELLM_API_KEY || "",
  sttModel: process.env.TRANSCRIPTIE_STT_MODEL || "gpt-4o-transcribe",
  llmModel: process.env.TRANSCRIPTIE_LLM_MODEL || "govchat-default",
  sttConcurrency: process.env.TRANSCRIPTIE_STT_CONCURRENCY,
  llmConcurrency: process.env.TRANSCRIPTIE_LLM_CONCURRENCY,
  sttTimeoutMs: process.env.TRANSCRIPTIE_STT_TIMEOUT_MS,
  retentionDays: process.env.TRANSCRIPTIE_RETENTION_DAYS,
  retentionDaysMax: process.env.TRANSCRIPTIE_RETENTION_DAYS_MAX,
  maxUploadBytes: process.env.TRANSCRIPTIE_MAX_UPLOAD_BYTES,
  maxDurationMs: process.env.TRANSCRIPTIE_MAX_DURATION_MS,
  chunkMinMs: process.env.TRANSCRIPTIE_CHUNK_MIN_MS,
  chunkPauseMs: process.env.TRANSCRIPTIE_CHUNK_PAUSE_MS,
  appTitle: process.env.APP_TITLE,
  aiLabel: process.env.TRANSCRIPTIE_AI_LABEL,
  livePreview: process.env.TRANSCRIPTIE_LIVE_PREVIEW,
  documentsEnabled: process.env.TRANSCRIPTIE_DOCUMENTS_ENABLED !== "false",
  documentsMaxCount: process.env.TRANSCRIPTIE_DOCUMENTS_MAX_COUNT,
  documentsMaxBytes: process.env.TRANSCRIPTIE_DOCUMENTS_MAX_BYTES,
  documentsMaxChars: process.env.TRANSCRIPTIE_DOCUMENTS_MAX_CHARS,
  extractorUrl: process.env.TRANSCRIPTIE_EXTRACTOR_URL || process.env.VERSIMPELAAR_EXTRACTOR_URL || "http://govchat-upload-extractor:8000/text",
  jwtSecret: process.env.JWT_SECRET || "",
});
// Transcriptie: elke afgeronde opname telt als taak.
{
  const finish = transcriptieService.finish;
  transcriptieService.finish = (user, ...rest) => {
    const result = finish(user, ...rest);
    appUsage.record({ app: "transcriptie", ok: true, user: String(user?.id || user || "") });
    return result;
  };
}
transcriptieService.start();
// Transcripts are sensitive, so the transcription routes do not trust a
// locally verified refresh cookie (valid for days, also after logging out).
// Every request needs a LibreChat access token that LibreChat itself accepts
// (short-lived; LibreChat also refuses deleted or banned accounts).
// Archief en bewaartermijnen (docs/archief.md): ook nodig voor het archiefpakket van Transcriptie.
const archiefSettings = createArchiefSettings({ dataDir: DATA_DIR, archiveDir: process.env.GOVCHAT_ARCHIEF_DIR || "" });
archiefSettings.publish();
registerTranscriptieRoutes(app, { service: transcriptieService, resolveUser: resolveLibreChatUserByBearer, resolveProfile: resolveLibreChatUserByBearer, publicBaseUrl: PUBLIC_BASE_URL, archiveSettings: () => archiefSettings.archive() });
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, () => { transcriptieService.stop().finally(() => process.exit(0)); });
}
app.use("/api/orchestrator/name", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
}, express.json({ limit: "2kb", strict: false }));
app.use("/api/orchestrator/name", (err, req, res, next) => {
  if (!err) return next();
  res.status(err.status === 413 ? 413 : 400).json({ error: "Ongeldige of te grote JSON-invoer" });
});
app.use(["/api/orchestrator/prompt", "/api/internal/orchestrator/prompt"], (req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("Pragma", "no-cache");
  next();
}, express.json({ limit: "200kb", strict: false }));
app.use(["/api/orchestrator/prompt", "/api/internal/orchestrator/prompt"], (err, req, res, next) => {
  if (!err) return next();
  return res.status(err.status === 413 ? 413 : 400).json({ error: "Ongeldige of te grote JSON-invoer" });
});
app.use("/api/orchestrator/models", express.json({ limit: "8kb", strict: false }));
app.use("/api/link-preview", express.json({ limit: "4kb", strict: true }));
app.use("/api/orchestrator/models", (err, req, res, next) => {
  if (!err) return next();
  res.set("Cache-Control", "no-store");
  return res.status(err.status === 413 ? 413 : 400).json({ error: "Ongeldige of te grote JSON-invoer" });
});
app.use("/api/orchestrator/tools", express.json({ limit: "16kb", strict: false }));
app.use("/api/orchestrator/tools", (err, req, res, next) => {
  if (!err) return next();
  return res.status(err.status === 413 ? 413 : 400).json({
    ok: false,
    error: { code: err.status === 413 ? "INPUT_TOO_LARGE" : "INVALID_JSON", message: "Invalid or oversized JSON request body" },
  });
});
registerOfficeParsers(app, { token: CRAWLER_INTERNAL_TOKEN, extractToken, isAuthenticated });
registerDatasetParsers(app, { token: CRAWLER_INTERNAL_TOKEN, extractToken });
app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// CORS for the public, read-only configuration endpoints, and only for the one
// configured origin. Empty means no CORS header at all.
app.use("/api/config", (req, res, next) => {
  if (CORS_ORIGIN) {
    res.set("Access-Control-Allow-Origin", CORS_ORIGIN);
    res.set("Access-Control-Allow-Methods", "GET, OPTIONS");
    res.set("Access-Control-Allow-Headers", "Content-Type");
    if (CORS_ORIGIN !== "*") res.vary("Origin");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

// ── Data helpers ───────────────────────────────────────────────────
function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function initDefaults() {
  ensureDataDir();
  const jsonDefaults = ["apps.json", "crawler-config.json", "orchestrator-config.json"];
  for (const file of jsonDefaults) {
    const target = path.join(DATA_DIR, file);
    if (!fs.existsSync(target)) {
      const source = path.join(__dirname, "defaults", file);
      if (fs.existsSync(source)) {
        fs.copyFileSync(source, target);
        console.log(`[init] Copied default ${file} to ${DATA_DIR}`);
      }
    }
  }

  // apps.json follows the repository defaults (no stale webhook URL/token from
  // older volumes) until an administrator saves the Apps editor; from then on
  // the saved file is kept and only apps new in a release are appended.
  const appsSync = syncAppsDefaults({ dataDir: DATA_DIR, defaultsFile: APPS_DEFAULTS_FILE, env: process.env });
  console.log(`[init] apps.json: ${appsSync}`);

  const crawlerRunsPath = path.join(DATA_DIR, "crawler-runs.json");
  try {
    // "wx": create only when missing, in one step, so an existing file is never overwritten.
    fs.writeFileSync(crawlerRunsPath, JSON.stringify({ runs: [] }, null, 2), { encoding: "utf-8", flag: "wx" });
    console.log(`[init] Created crawler-runs.json in ${DATA_DIR}`);
  } catch (err) {
    if (err?.code !== "EEXIST") throw err;
  }

  const beleidskompasStatePath = path.join(DATA_DIR, BELEIDSKOMPAS_STATE_FILE);
  if (!fs.existsSync(beleidskompasStatePath)) {
    writePrivateJSON(BELEIDSKOMPAS_STATE_FILE, defaultBeleidskompasState());
    console.log(`[init] Created ${BELEIDSKOMPAS_STATE_FILE} in ${DATA_DIR}`);
  }

  const beleidskompasState = readBeleidskompasState();
  publishBeleidskompasLiveConfig(beleidskompasState.live || beleidskompasState.draft || defaultBeleidskompasFlow());
  syncBeleidskompasWorkflowFiles(beleidskompasState);
}

function readJSON(filename) {
  const filepath = path.join(DATA_DIR, filename);
  if (!fs.existsSync(filepath)) return null;
  return JSON.parse(fs.readFileSync(filepath, "utf-8"));
}

// The apps configuration is public; it is never returned or published unfiltered.
function readAppsConfig() {
  return sanitizeAppsConfig(readJSON("apps.json"));
}

function readPrivateJSON(filename) {
  const filepath = path.join(DATA_DIR, filename);
  if (!fs.existsSync(filepath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filepath, "utf-8"));
  } catch {
    return null;
  }
}

function writePrivateJSON(filename, data) {
  ensureDataDir();
  const filepath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2), "utf-8");
}

function writeJSON(filename, data) {
  ensureDataDir();
  const filepath = path.join(DATA_DIR, filename);
  fs.writeFileSync(filepath, JSON.stringify(data, null, 2), "utf-8");
  // Also publish to shared static volume for Open WebUI
  publishFile(filename, data);
}

function cloneJSON(input) {
  return JSON.parse(JSON.stringify(input));
}

function normalizeTags(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((v) => String(v || "").trim()).filter(Boolean))];
}

function slugifyPolicyText(value, fallback = "step") {
  const slug = String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-");
  // After the replacement above there is at most one hyphen at either end.
  const trimmed = slug.slice(slug.startsWith("-") ? 1 : 0, slug.endsWith("-") && slug.length > 1 ? -1 : undefined).slice(0, 48);
  return trimmed || fallback;
}

// Workflow-id's worden ook bestandsnamen in de map met gegenereerde workflows.
// Alleen letters, cijfers, - en _ (geen / of ..), anders de standaardwaarde.
const SAFE_WORKFLOW_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,99}$/;
function safeWorkflowId(value, fallback) {
  const id = String(value || "").trim();
  return SAFE_WORKFLOW_ID.test(id) ? id : fallback;
}

function buildStepWorkflowMeta(step, idx) {
  const stepSlug = slugifyPolicyText(step?.id || step?.title || `step-${idx + 1}`, `step-${idx + 1}`);
  const workflowId = safeWorkflowId(step?.workflow_id, `govchat-beleidskompas-step-${stepSlug}`);
  const webhookPath = String(step?.webhook_path || `beleidskompas-step-${stepSlug}`).trim();
  return {
    workflow_id: workflowId || `govchat-beleidskompas-step-${stepSlug}`,
    webhook_path: webhookPath || `beleidskompas-step-${stepSlug}`,
  };
}

function defaultStepRagSettings(step = {}) {
  return {
    algorithm: "hybrid",
    top_k: 3,
    min_score: 0.08,
    tag_filter_mode: "any",
    required_tags: normalizeTags(step?.doc_tags || []),
  };
}

function normalizeStepRagSettings(input, fallbackStep = {}) {
  const fallback = defaultStepRagSettings(fallbackStep);
  const src = input && typeof input === "object" ? input : {};
  const algorithmRaw = String(src.algorithm || fallback.algorithm || "hybrid").trim().toLowerCase();
  const algorithm = ["needle", "haystack", "hybrid"].includes(algorithmRaw) ? algorithmRaw : "hybrid";
  const topK = Math.max(1, Math.min(20, Number.parseInt(String(src.top_k ?? fallback.top_k ?? 3), 10) || 3));
  const minScore = Math.max(0, Math.min(1, Number.parseFloat(String(src.min_score ?? fallback.min_score ?? 0.08)) || 0));
  const modeRaw = String(src.tag_filter_mode || fallback.tag_filter_mode || "any").trim().toLowerCase();
  const tagFilterMode = modeRaw === "all" ? "all" : "any";
  const requiredTags = normalizeTags(src.required_tags || fallback.required_tags || []);
  return {
    algorithm,
    top_k: topK,
    min_score: minScore,
    tag_filter_mode: tagFilterMode,
    required_tags: requiredTags,
  };
}

function normalizeBeleidskompasDocuments(input) {
  const documentsRaw = Array.isArray(input) ? input : [];
  return documentsRaw.map((d) => ({
    id: String(d?.id || crypto.randomUUID()).trim() || crypto.randomUUID(),
    filename: String(d?.filename || "document").trim() || "document",
    mime_type: String(d?.mime_type || "application/octet-stream").trim() || "application/octet-stream",
    uploaded_at: String(d?.uploaded_at || new Date().toISOString()).trim(),
    size_bytes: Math.max(0, Number(d?.size_bytes || 0)),
    tags: normalizeTags(d?.tags || []),
    preview_text: String(d?.preview_text || "").trim(),
    content_base64: String(d?.content_base64 || "").trim(),
  }));
}

function tokenizePolicyText(value) {
  return String(value || "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length > 2);
}

function selectBeleidskompasRagDocs({ step, question = "", caseText = "", stepFields = {}, documents = [] }) {
  const rag = normalizeStepRagSettings(step?.rag || {}, step || {});
  const requiredTags = normalizeTags(rag.required_tags || []).map((t) => t.toLowerCase());
  const modeAll = String(rag.tag_filter_mode || "any").toLowerCase() === "all";

  const qBlob = [
    question,
    caseText,
    stepFields?.problem,
    stepFields?.causes,
    stepFields?.symptoms,
    stepFields?.perspectives,
    stepFields?.references,
  ]
    .filter(Boolean)
    .join(" ");
  const queryWords = [...new Set(tokenizePolicyText(qBlob))];

  const scored = normalizeBeleidskompasDocuments(documents)
    .map((doc) => {
      const tags = normalizeTags(doc.tags || []).map((t) => t.toLowerCase());
      if (requiredTags.length) {
        const tagMatch = modeAll ? requiredTags.every((t) => tags.includes(t)) : requiredTags.some((t) => tags.includes(t));
        if (!tagMatch) return null;
      }

      const text = String(doc.preview_text || "").trim();
      if (!text) return null;
      const words = tokenizePolicyText(text);
      if (!words.length) return null;

      const wordSet = new Set(words);
      const overlap = queryWords.filter((w) => wordSet.has(w)).length;
      const overlapRatio = queryWords.length ? overlap / queryWords.length : 0;
      const density = overlap / Math.max(24, words.length);
      const lowerText = text.toLowerCase();
      const needleHits = queryWords.reduce((acc, w) => (lowerText.includes(w) ? acc + 1 : acc), 0);
      const needleScore = queryWords.length ? needleHits / queryWords.length : 0;
      const haystackScore = overlapRatio * 0.7 + density * 0.3;

      let score = needleScore * 0.55 + haystackScore * 0.45;
      if (rag.algorithm === "needle") score = needleScore;
      if (rag.algorithm === "haystack") score = haystackScore;

      return {
        id: doc.id,
        filename: doc.filename,
        tags: normalizeTags(doc.tags || []),
        score,
        preview: text.slice(0, 420),
      };
    })
    .filter(Boolean)
    .filter((d) => d.score >= Number(rag.min_score || 0))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Number(rag.top_k || 3)));

  return {
    rag,
    docs: scored,
  };
}

function defaultBeleidskompasFlow() {
  return {
    title: "Beleidskompas",
    orchestrator_workflow_id: "govchat-beleidskompas-hoofdagent",
    orchestrator_webhook_path: BELEIDSKOMPAS_HOOFDAGENT_WEBHOOK_PATH_DEFAULT,
    disclaimer:
      "Deze toepassing is een ondersteunend hulpmiddel en vervangt geen menselijke besluitvorming.",
    specialist_team:
      "Bij hoge juridische/financiële impact: betrek concernjurist, financieel adviseur en programmaregisseur.",
    sources: [
      "SiS 4.0 Strategisch kader",
      "SiS 4.0 Uitvoeringskader",
      "Provinciale Instrumentenkoffer",
      "Coalitieakkoord en beleidskaders",
      "Overzicht wettelijke taken Provincie",
    ],
    steps: [
      {
        id: "stap1",
        workflow_id: "govchat-beleidskompas-step-stap1",
        webhook_path: "beleidskompas-step-stap1",
        title: "Publiek en provinciaal belang",
        description:
          "Bepaal probleem, publiek belang en provinciale legitimiteit op basis van wettelijke taken en beleidskaders.",
        prompt:
          "Toets publiek en provinciaal belang. Benoem doelgroep, maatschappelijke impact, legitimiteit en conflicterende belangen.",
        doc_tags: ["Beleid", "Governance"],
        rag: {
          algorithm: "needle",
          top_k: 3,
          min_score: 0.12,
          tag_filter_mode: "any",
          required_tags: ["Beleid", "Governance"],
        },
        substeps: [
          { id: "1.1", title: "Casus context", description: "Afbakening van de opgave en context." },
          { id: "1.2", title: "Toetsing publiek", description: "Is er aantoonbaar publiek belang?" },
          { id: "1.3", title: "Toetsing provinciaal", description: "Valt dit onder provinciaal belang/mandaat?" },
        ],
      },
      {
        id: "stap2",
        workflow_id: "govchat-beleidskompas-step-stap2",
        webhook_path: "beleidskompas-step-stap2",
        title: "Rolbepaling",
        description:
          "Kies passende provinciale rol(len): regulerend, regisserend, stimulerend of faciliterend.",
        prompt:
          "Onderbouw de provinciale rolkeuze met impact, uitvoerbaarheid, bestuurlijke haalbaarheid en risico’s.",
        doc_tags: ["Governance"],
        rag: {
          algorithm: "hybrid",
          top_k: 4,
          min_score: 0.09,
          tag_filter_mode: "any",
          required_tags: ["Governance"],
        },
        substeps: [
          { id: "2.1", title: "Rolopties", description: "Verken geschikte rollen." },
          { id: "2.2", title: "Afweging", description: "Weeg effectiviteit, risico en legitimiteit." },
        ],
      },
      {
        id: "stap3",
        workflow_id: "govchat-beleidskompas-step-stap3",
        webhook_path: "beleidskompas-step-stap3",
        title: "Instrumentkeuze",
        description:
          "Vergelijk beleids- en uitvoeringsinstrumenten, inclusief argumentatie, risicobeoordeling en alternatieven.",
        prompt:
          "Scoor instrumenten op effectiviteit, juridische robuustheid, financiën en uitvoerbaarheid. Geef voorkeursoptie met alternatieven.",
        doc_tags: ["Beleid", "Compliance"],
        rag: {
          algorithm: "haystack",
          top_k: 5,
          min_score: 0.06,
          tag_filter_mode: "any",
          required_tags: ["Beleid", "Compliance"],
        },
        substeps: [
          { id: "3.1", title: "Selectie", description: "Kies realistische instrumenten." },
          { id: "3.2", title: "Weging", description: "Onderbouw score en risico per optie." },
          { id: "3.3", title: "Voorkeur", description: "Motiveer voorkeursinstrument en alternatieven." },
        ],
      },
      {
        id: "stap4",
        workflow_id: "govchat-beleidskompas-step-stap4",
        webhook_path: "beleidskompas-step-stap4",
        title: "Governance-inrichting",
        description:
          "Adviseer inrichting voor sturing, toezicht, beheersing en verantwoording, inclusief KPI’s.",
        prompt:
          "Werk governance-advies uit conform SiS 4.0 hoofdstuk 10 en het uitvoeringskader. Neem ook alternatieven mee.",
        doc_tags: ["Governance", "Compliance"],
        rag: {
          algorithm: "hybrid",
          top_k: 4,
          min_score: 0.1,
          tag_filter_mode: "all",
          required_tags: ["Governance", "Compliance"],
        },
        substeps: [
          { id: "4.1", title: "Sturing", description: "Eigenaarschap, mandaat en besluitvorming." },
          { id: "4.2", title: "Toezicht", description: "Toetsing, escalatie en verantwoording." },
          { id: "4.3", title: "KPI’s", description: "Monitorings- en rapportageafspraken." },
        ],
      },
    ],
  };
}

function normalizeBeleidskompasFlow(input) {
  const fallback = defaultBeleidskompasFlow();
  const src = input && typeof input === "object" ? input : {};
  const stepsRaw = Array.isArray(src.steps) ? src.steps : fallback.steps;

  const steps = stepsRaw.map((step, idx) => {
    const fb = fallback.steps[Math.min(idx, fallback.steps.length - 1)] || fallback.steps[0];
    const substepsRaw = Array.isArray(step?.substeps) ? step.substeps : fb.substeps;
    const workflowMeta = buildStepWorkflowMeta(step, idx);
    return {
      id: String(step?.id || fb.id || `stap${idx + 1}`).trim() || `stap${idx + 1}`,
      workflow_id: workflowMeta.workflow_id,
      webhook_path: workflowMeta.webhook_path,
      title: String(step?.title || fb.title || `Stap ${idx + 1}`).trim() || `Stap ${idx + 1}`,
      description: String(step?.description || fb.description || "").trim(),
      prompt: String(step?.prompt || fb.prompt || "").trim(),
      doc_tags: normalizeTags(step?.doc_tags || fb.doc_tags),
      rag: normalizeStepRagSettings(step?.rag || fb.rag || {}, step || fb),
      substeps: substepsRaw.map((sub, subIdx) => ({
        id: String(sub?.id || `${idx + 1}.${subIdx + 1}`).trim() || `${idx + 1}.${subIdx + 1}`,
        title: String(sub?.title || `Substap ${subIdx + 1}`).trim() || `Substap ${subIdx + 1}`,
        description: String(sub?.description || "").trim(),
      })),
    };
  });

  return {
    title: String(src.title || fallback.title).trim() || fallback.title,
    orchestrator_workflow_id: safeWorkflowId(src.orchestrator_workflow_id, fallback.orchestrator_workflow_id || "govchat-beleidskompas-hoofdagent"),
    orchestrator_webhook_path:
      String(src.orchestrator_webhook_path || fallback.orchestrator_webhook_path || BELEIDSKOMPAS_HOOFDAGENT_WEBHOOK_PATH_DEFAULT).trim() ||
      BELEIDSKOMPAS_HOOFDAGENT_WEBHOOK_PATH_DEFAULT,
    disclaimer: String(src.disclaimer || fallback.disclaimer).trim() || fallback.disclaimer,
    specialist_team: String(src.specialist_team || fallback.specialist_team).trim() || fallback.specialist_team,
    sources: normalizeTags(src.sources || fallback.sources),
    steps,
  };
}

function defaultBeleidskompasState() {
  const baseFlow = defaultBeleidskompasFlow();
  const now = new Date().toISOString();
  return {
    draft: cloneJSON(baseFlow),
    live: cloneJSON(baseFlow),
    live_version_id: "v1",
    versions: [
      {
        id: "v1",
        published_at: now,
        published_by: "System",
        note: "Initiële versie",
        is_live: true,
        snapshot: cloneJSON(baseFlow),
      },
    ],
    documents: [],
    settings: {
      retention_days: 365,
      enforce_source_citation: true,
      require_human_validation: true,
      default_model: "govchat-default",
    },
  };
}

function normalizeBeleidskompasState(input) {
  const fallback = defaultBeleidskompasState();
  const src = input && typeof input === "object" ? input : {};
  const draft = normalizeBeleidskompasFlow(src.draft || src.flow || fallback.draft);
  const live = normalizeBeleidskompasFlow(src.live || fallback.live);
  const versionsRaw = Array.isArray(src.versions) ? src.versions : fallback.versions;
  const versions = versionsRaw.map((v, idx) => ({
    id: String(v?.id || `v${idx + 1}`).trim() || `v${idx + 1}`,
    published_at: String(v?.published_at || new Date().toISOString()).trim(),
    published_by: String(v?.published_by || "Onbekend").trim() || "Onbekend",
    note: String(v?.note || "").trim(),
    is_live: Boolean(v?.is_live),
    snapshot: normalizeBeleidskompasFlow(v?.snapshot || draft),
  }));

  const documents = normalizeBeleidskompasDocuments(src.documents || []);

  const settings = {
    ...fallback.settings,
    ...(src.settings && typeof src.settings === "object" ? src.settings : {}),
  };

  let liveVersionId = String(src.live_version_id || fallback.live_version_id || "").trim();
  if (!versions.some((v) => v.id === liveVersionId)) {
    liveVersionId = versions[0]?.id || "v1";
  }
  for (const v of versions) {
    v.is_live = v.id === liveVersionId;
  }

  return {
    draft,
    live,
    live_version_id: liveVersionId,
    versions,
    documents,
    settings,
  };
}

function readBeleidskompasState() {
  const raw = readPrivateJSON(BELEIDSKOMPAS_STATE_FILE);
  return normalizeBeleidskompasState(raw || defaultBeleidskompasState());
}

function writeBeleidskompasState(state) {
  const normalized = normalizeBeleidskompasState(state);
  writePrivateJSON(BELEIDSKOMPAS_STATE_FILE, normalized);
  return normalized;
}

// The published file is readable by every visitor of the chat. It therefore
// holds only what the Beleidskompas page shows (the step prompt is its info
// text). Tokens, workflow ids, webhook paths and retrieval settings stay private.
function publicBeleidskompasFlow(flow) {
  const normalized = normalizeBeleidskompasFlow(flow);
  return {
    title: normalized.title,
    disclaimer: normalized.disclaimer,
    specialist_team: normalized.specialist_team,
    sources: normalized.sources,
    steps: normalized.steps.map((step) => ({
      id: step.id,
      title: step.title,
      description: step.description,
      prompt: step.prompt,
      substeps: step.substeps,
    })),
  };
}

function publishBeleidskompasLiveConfig(flow) {
  writeJSON(BELEIDSKOMPAS_LIVE_FILE, publicBeleidskompasFlow(flow));
}

function ensureBeleidskompasWorkflowsDir() {
  ensureDataDir();
  const dir = path.join(DATA_DIR, BELEIDSKOMPAS_WORKFLOWS_DIR_NAME);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function buildBeleidskompasStepWorkflow(flow, step, idx, documentsInput = []) {
  const wf = buildStepWorkflowMeta(step, idx);
  const stepId = String(step?.id || `stap${idx + 1}`).trim() || `stap${idx + 1}`;
  const title = String(step?.title || `Stap ${idx + 1}`).trim() || `Stap ${idx + 1}`;
  const prompt = String(step?.prompt || "").trim();
  const sources = Array.isArray(flow?.sources) ? flow.sources : [];
  const rag = normalizeStepRagSettings(step?.rag || {}, step);
  const documents = normalizeBeleidskompasDocuments(documentsInput).map((d) => ({
    id: d.id,
    filename: d.filename,
    tags: normalizeTags(d.tags || []),
    text: String(d.preview_text || "").slice(0, 6000),
  }));
  return {
    id: wf.workflow_id,
    name: `Beleidskompas Specialist - ${title}`,
    active: true,
    nodes: [
      {
        parameters: {
          httpMethod: "POST",
          path: wf.webhook_path,
          responseMode: "responseNode",
          options: {},
        },
        id: "WebhookStep",
        name: "Webhook Step",
        type: "n8n-nodes-base.webhook",
        typeVersion: 2,
        webhookId: wf.workflow_id,
        position: [-620, 200],
      },
      {
        parameters: {
          jsCode:
            `const raw = $json || {};\n` +
            `const body = raw.body || {};\n` +
            `const headers = raw.headers || {};\n` +
            `const suppliedToken = String(headers['x-govchat-token'] || headers['X-Govchat-Token'] || '').trim();\n` +
            `const expectedToken = String($env.N8N_WEBHOOK_TOKEN || '').trim();\n` +
            `if (expectedToken && suppliedToken !== expectedToken) throw new Error('Unauthorized webhook token');\n` +
            `const question = String(body.question || '').trim();\n` +
            `const fields = body.step_fields && typeof body.step_fields === 'object' ? body.step_fields : {};\n` +
            `const context = String(body.case_text || '').trim();\n` +
            `const rag = ${JSON.stringify(rag)};\n` +
            `const docs = ${JSON.stringify(documents)};\n` +
            `const refs = ${JSON.stringify(sources)};\n` +
            `const toWords = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9\s]/g,' ').split(/\s+/).filter((w) => w.length > 2);\n` +
            `const uniq = (arr) => [...new Set(arr)];\n` +
            `const textBlob = [question, context, fields.problem, fields.causes, fields.symptoms, fields.perspectives, fields.references].filter(Boolean).join(' ');\n` +
            `const qWords = uniq(toWords(textBlob));\n` +
            `const requiredTags = Array.isArray(rag.required_tags) ? rag.required_tags.map((t) => String(t).toLowerCase()) : [];\n` +
            `const modeAll = String(rag.tag_filter_mode || 'any').toLowerCase() === 'all';\n` +
            `const matchesTags = (doc) => {\n` +
            `  if (!requiredTags.length) return true;\n` +
            `  const tags = Array.isArray(doc.tags) ? doc.tags.map((t) => String(t).toLowerCase()) : [];\n` +
            `  return modeAll ? requiredTags.every((t) => tags.includes(t)) : requiredTags.some((t) => tags.includes(t));\n` +
            `};\n` +
            `const scoreDoc = (doc) => {\n` +
            `  const text = String(doc.text || '');\n` +
            `  if (!text.trim()) return 0;\n` +
            `  const words = toWords(text);\n` +
            `  if (!words.length) return 0;\n` +
            `  const set = new Set(words);\n` +
            `  const overlap = qWords.filter((w) => set.has(w)).length;\n` +
            `  const overlapRatio = qWords.length ? overlap / qWords.length : 0;\n` +
            `  const density = overlap / Math.max(24, words.length);\n` +
            `  let needleHits = 0;\n` +
            `  const lowerText = String(text).toLowerCase();\n` +
            `  for (const w of qWords) { if (lowerText.includes(w)) needleHits += 1; }\n` +
            `  const needleScore = qWords.length ? needleHits / qWords.length : 0;\n` +
            `  const haystackScore = overlapRatio * 0.7 + density * 0.3;\n` +
            `  const algo = String(rag.algorithm || 'hybrid').toLowerCase();\n` +
            `  if (algo === 'needle') return needleScore;\n` +
            `  if (algo === 'haystack') return haystackScore;\n` +
            `  return needleScore * 0.55 + haystackScore * 0.45;\n` +
            `};\n` +
            `const ranked = docs\n` +
            `  .filter(matchesTags)\n` +
            `  .map((d) => ({ ...d, score: scoreDoc(d) }))\n` +
            `  .filter((d) => d.score >= Number(rag.min_score || 0))\n` +
            `  .sort((a, b) => b.score - a.score)\n` +
            `  .slice(0, Math.max(1, Number(rag.top_k || 3)));\n` +
            `const citations = ranked.map((d, i) => ({ rank: i + 1, id: d.id, filename: d.filename, score: Number(d.score.toFixed(4)), tags: d.tags, preview: String(d.text || '').slice(0, 900) }));\n` +
            `const lines = [];\n` +
            `lines.push('Stap: ${stepId} - ${title}');\n` +
            `if (context) lines.push('Casus: ' + context);\n` +
            `if (fields.problem) lines.push('Probleemdefinitie: ' + String(fields.problem));\n` +
            `if (fields.causes) lines.push('Oorzaken: ' + String(fields.causes));\n` +
            `if (fields.symptoms) lines.push('Symptomen: ' + String(fields.symptoms));\n` +
            `if (fields.perspectives) lines.push('Ontbrekend perspectief: ' + String(fields.perspectives));\n` +
            `if (fields.references) lines.push('Bronverwijzingen: ' + String(fields.references));\n` +
            `if (question) lines.push('Vraag: ' + question);\n` +
            `lines.push('Promptkader: ${prompt.replace(/`/g, "'")}');\n` +
            `if (ranked.length) {\n` +
            `  lines.push('Geraadpleegde bronnen (' + ranked.length + '): ' + ranked.map((d) => d.filename + ' [' + d.score.toFixed(3) + ']').join('; '));\n` +
            `} else {\n` +
            `  lines.push('Geraadpleegde bronnen: geen matches op huidige RAG-filter/score.');\n` +
            `}\n` +
            `lines.push('Bekende bronnen: ' + refs.join('; '));\n` +
            `return [{ json: { text: lines.join('\\n'), citations, retrieval_trace: { algorithm: rag.algorithm, top_k: rag.top_k, min_score: rag.min_score, tag_filter_mode: rag.tag_filter_mode, required_tags: rag.required_tags, matched_docs: ranked.length } } }];`,
        },
        id: "BuildStepAnswer",
        name: "Build Step Answer",
        type: "n8n-nodes-base.code",
        typeVersion: 2,
        position: [-360, 200],
      },
      {
        parameters: {
          respondWith: "json",
          responseBody:
            '={{ JSON.stringify({ ok: true, step_id: "' + stepId + '", answer: $json.text, citations: $json.citations || [], retrieval_trace: $json.retrieval_trace || null }) }}',
          options: {},
        },
        id: "RespondStep",
        name: "Respond Step",
        type: "n8n-nodes-base.respondToWebhook",
        typeVersion: 1,
        position: [-120, 200],
      },
    ],
    connections: {
      "Webhook Step": {
        main: [[{ node: "Build Step Answer", type: "main", index: 0 }]],
      },
      "Build Step Answer": {
        main: [[{ node: "Respond Step", type: "main", index: 0 }]],
      },
    },
    settings: { executionOrder: "v1" },
  };
}

function buildBeleidskompasHoofdagentWorkflow(flow) {
  const orchestratorWorkflowId =
    safeWorkflowId(flow?.orchestrator_workflow_id, "govchat-beleidskompas-hoofdagent");
  const orchestratorWebhookPath =
    String(flow?.orchestrator_webhook_path || BELEIDSKOMPAS_HOOFDAGENT_WEBHOOK_PATH_DEFAULT).trim() ||
    BELEIDSKOMPAS_HOOFDAGENT_WEBHOOK_PATH_DEFAULT;
  const steps = Array.isArray(flow?.steps) ? flow.steps : [];
  return {
    id: orchestratorWorkflowId,
    name: "Beleidskompas Hoofdagent",
    active: true,
    nodes: [
      {
        parameters: {
          httpMethod: "POST",
          path: orchestratorWebhookPath,
          responseMode: "responseNode",
          options: {},
        },
        id: "WebhookHoofdagent",
        name: "Webhook Hoofdagent",
        type: "n8n-nodes-base.webhook",
        typeVersion: 2,
        webhookId: orchestratorWorkflowId,
        position: [-740, 240],
      },
      {
        parameters: {
          jsCode:
            `const raw = $json || {};\n` +
            `const body = raw.body || {};\n` +
            `const headers = raw.headers || {};\n` +
            `const suppliedToken = String(headers['x-govchat-token'] || headers['X-Govchat-Token'] || '').trim();\n` +
            `const expectedToken = String($env.N8N_WEBHOOK_TOKEN || '').trim();\n` +
            `if (expectedToken && suppliedToken !== expectedToken) throw new Error('Unauthorized webhook token');\n` +
            `const steps = ${JSON.stringify(steps.map((s, idx) => {
              const m = buildStepWorkflowMeta(s, idx);
              return { id: s.id, title: s.title, webhook_path: m.webhook_path };
            }))};\n` +
            `const stepId = String(body.step_id || '').trim();\n` +
            `let step = steps.find((s) => String(s.id) === stepId);\n` +
            `if (!step) step = steps[0] || null;\n` +
            `if (!step) throw new Error('Geen stappen geconfigureerd');\n` +
            `return [{ json: { route: step, payload: body } }];`,
        },
        id: "RouteStep",
        name: "Route Step",
        type: "n8n-nodes-base.code",
        typeVersion: 2,
        position: [-500, 240],
      },
      {
        parameters: {
          method: "POST",
          url: `={{'${BELEIDSKOMPAS_N8N_BASE_URL}/webhook/' + $json.route.webhook_path}}`,
          sendHeaders: true,
          headerParameters: {
            parameters: [
              { name: "Content-Type", value: "application/json" },
              {
                name: "x-govchat-token",
                value: "={{ String($env.N8N_WEBHOOK_TOKEN || '') }}",
              },
            ],
          },
          sendBody: true,
          specifyBody: "json",
          jsonBody: "={{ JSON.stringify($json.payload || {}) }}",
          options: { timeout: 120000 },
        },
        id: "CallStepWorkflow",
        name: "Call Step Workflow",
        type: "n8n-nodes-base.httpRequest",
        typeVersion: 4.2,
        position: [-240, 240],
      },
      {
        parameters: {
          respondWith: "json",
          responseBody:
            '={{ JSON.stringify({ ok: true, route: $json.step_id || null, answer: $json.answer || $json.text || "", citations: $json.citations || [], retrieval_trace: $json.retrieval_trace || null }) }}',
          options: {},
        },
        id: "RespondHoofdagent",
        name: "Respond Hoofdagent",
        type: "n8n-nodes-base.respondToWebhook",
        typeVersion: 1,
        position: [20, 240],
      },
    ],
    connections: {
      "Webhook Hoofdagent": { main: [[{ node: "Route Step", type: "main", index: 0 }]] },
      "Route Step": { main: [[{ node: "Call Step Workflow", type: "main", index: 0 }]] },
      "Call Step Workflow": { main: [[{ node: "Respond Hoofdagent", type: "main", index: 0 }]] },
    },
    settings: { executionOrder: "v1" },
  };
}

function syncBeleidskompasWorkflowFiles(flowInput) {
  let flow = defaultBeleidskompasFlow();
  let documents = [];
  if (flowInput && typeof flowInput === "object" && (flowInput.draft || flowInput.live || flowInput.documents)) {
    const state = normalizeBeleidskompasState(flowInput);
    flow = normalizeBeleidskompasFlow(state.draft || state.live || defaultBeleidskompasFlow());
    documents = normalizeBeleidskompasDocuments(state.documents || []);
  } else {
    flow = normalizeBeleidskompasFlow(flowInput || defaultBeleidskompasFlow());
  }
  const dir = ensureBeleidskompasWorkflowsDir();
  const steps = Array.isArray(flow.steps) ? flow.steps : [];

  const stepFiles = steps.map((step, idx) => {
    const meta = buildStepWorkflowMeta(step, idx);
    const wf = buildBeleidskompasStepWorkflow(flow, step, idx, documents);
    const filename = `${meta.workflow_id}.json`;
    fs.writeFileSync(path.join(dir, filename), `${JSON.stringify([wf], null, 2)}\n`, "utf-8");
    return {
      step_id: String(step?.id || `stap${idx + 1}`),
      workflow_id: meta.workflow_id,
      webhook_path: meta.webhook_path,
      file: `${BELEIDSKOMPAS_WORKFLOWS_DIR_NAME}/${filename}`,
    };
  });

  const hoofd = buildBeleidskompasHoofdagentWorkflow(flow);
  const hoofdFile = `${String(hoofd.id || "govchat-beleidskompas-hoofdagent")}.json`;
  fs.writeFileSync(path.join(dir, hoofdFile), `${JSON.stringify([hoofd], null, 2)}\n`, "utf-8");

  const manifest = {
    generated_at: new Date().toISOString(),
    n8n_base_url: BELEIDSKOMPAS_N8N_BASE_URL,
    orchestrator: {
      workflow_id: String(flow.orchestrator_workflow_id || hoofd.id || "govchat-beleidskompas-hoofdagent"),
      webhook_path: String(flow.orchestrator_webhook_path || BELEIDSKOMPAS_HOOFDAGENT_WEBHOOK_PATH_DEFAULT),
      file: `${BELEIDSKOMPAS_WORKFLOWS_DIR_NAME}/${hoofdFile}`,
    },
    steps: stepFiles,
  };
  fs.writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(manifest, null, 2), "utf-8");
  return manifest;
}

function readBeleidskompasWorkflowManifest() {
  const dir = ensureBeleidskompasWorkflowsDir();
  const file = path.join(dir, "manifest.json");
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8"));
  } catch {
    return null;
  }
}

function publishFile(filename, data) {
  try {
    if (!fs.existsSync(PUBLISH_DIR)) {
      fs.mkdirSync(PUBLISH_DIR, { recursive: true });
    }
    const target = path.join(PUBLISH_DIR, filename);
    fs.writeFileSync(target, JSON.stringify(data, null, 2), "utf-8");
    console.log(`[publish] ${filename} → ${PUBLISH_DIR}`);
  } catch (err) {
    console.warn(`[publish] Failed to publish ${filename}: ${err.message}`);
  }
}

function publishOrchestratorConfig() {
  try {
    atomicWriteJSON(PUBLISH_DIR, "orchestrator-config.json", readOrchestratorConfig());
  } catch (error) {
    // Never leave an obsolete enabled policy after a failed update/startup.
    try { fs.rmSync(path.join(PUBLISH_DIR, "orchestrator-config.json"), { force: true }); }
    catch (cleanupError) { console.error(`[publish] Cannot invalidate orchestrator policy: ${cleanupError.message}`); }
    throw error;
  }
}

// Mededeling aan gebruikers (zie docs/mededelingen.md). Een fout mag het beheerpaneel niet tegenhouden;
// de store publiceert dan zelf een lege mededeling.
function publishAnnouncement() {
  try { announcementSettings.publish(); }
  catch (error) { console.error(`[announcement] Publicatie mislukt: ${error.message}`); }
}

// Schakelaar "Persoonsgegevens verbergen" in de chat (docs/persoonsgegevens-verbergen.md).
// Bevat alleen aan/uit en de standaardstand; zonder dit bestand toont de chat de schakelaar niet.
function publishChatMask() {
  try { atomicWriteJSON(PUBLISH_DIR, CHAT_MASK_FILE, chatMaskPublic(anonimiserenSettings.current())); }
  catch (error) { console.error(`[chat-mask] Publicatie mislukt: ${error.message}`); }
}

function publishAll() {
  // This shared policy must always be complete and replaced atomically, never copied raw.
  publishOrchestratorConfig();
  publishAnnouncement();
  publishChatMask();
  const apps = readLauncherApps();
  if (apps) publishFile("apps.json", apps);
  const bkState = readBeleidskompasState();
  try { manualStore.init(); } catch (error) { console.error(`[manual] Startup blocked: ${error.code || "MANUAL_UNAVAILABLE"}`); }
  publishBeleidskompasLiveConfig(bkState.live || bkState.draft || defaultBeleidskompasFlow());
}

function readCrawlerConfig() {
  const fallback = {
    enabled: false,
    timezone: "Europe/Amsterdam",
    crawl_interval_minutes: 1440,
    max_pages_per_run: 200,
    max_depth: 3,
    request_timeout_ms: 15000,
    user_agent: "GovChatCrawler/1.0 (+https://govchat.nl)",
    respect_robots_txt: true,
    include_file_types: ["text/html", "application/pdf"],
    embedding_enabled: true,
    embedding_model: String(process.env.CRAWLER_EMBEDDING_MODEL || "govchat-embedding").trim() || "govchat-embedding",
    embedding_max_chars: 8000,
    skip_embedding_for_unchanged: true,
    sources: [],
  };
  const stored = readJSON("crawler-config.json");
  if (!stored || typeof stored !== "object") return fallback;
  return {
    ...fallback,
    ...stored,
    sources: Array.isArray(stored.sources) ? stored.sources : [],
  };
}

function readOrchestratorConfig() {
  const stored = readJSON("orchestrator-config.json");
  return normalizeConfig(stored === null && !fs.existsSync(path.join(DATA_DIR, "orchestrator-config.json")) ? {} : stored, environmentDefaults());
}

function validateOrchestratorConfig(input) {
  return mergeConfig(input, readOrchestratorConfig(), environmentDefaults());
}

function decodeDataUrlImage(dataUrl) {
  const m = String(dataUrl || "").match(/^data:([^;,]+);base64,(.+)$/i);
  if (!m) {
    throw new Error("Ongeldige data-url voor afbeelding");
  }
  return {
    mime: String(m[1] || "").toLowerCase(),
    base64: String(m[2] || ""),
  };
}

function pickOutputFormat(mime) {
  const m = String(mime || "").toLowerCase();
  if (m.includes("png")) return { format: "png", mime: "image/png" };
  if (m.includes("webp")) return { format: "webp", mime: "image/webp" };
  if (m.includes("gif")) return { format: "png", mime: "image/png" };
  return { format: "jpeg", mime: "image/jpeg" };
}

// Returns the requested value when it is a positive integer below the limit, otherwise the limit.
function cappedPositiveInt(requested, limit) {
  const value = Number.parseInt(String(requested ?? ""), 10);
  return Number.isInteger(value) && value > 0 ? Math.min(value, limit) : limit;
}

async function normalizeImageDataUrl(dataUrl, options = {}) {
  const { mime, base64 } = decodeDataUrlImage(dataUrl);
  const inputBuffer = Buffer.from(base64, "base64");
  const maxResolutionPx = Math.max(512, Number.parseInt(String(options.max_resolution_px || "1568"), 10) || 1568);
  const maxChars = Math.max(50000, Number.parseInt(String(options.max_chars || "450000"), 10) || 450000);

  const inputMeta = await sharp(inputBuffer).metadata();
  const width = Number(inputMeta.width || 0);
  const height = Number(inputMeta.height || 0);
  const longestEdge = Math.max(width, height);
  const needsResize = longestEdge > maxResolutionPx;

  let pipeline = sharp(inputBuffer, { animated: false }).rotate();
  if (needsResize) {
    pipeline = pipeline.resize({
      width: maxResolutionPx,
      height: maxResolutionPx,
      fit: "inside",
      withoutEnlargement: true,
      kernel: "lanczos3",
    });
  }

  const picked = pickOutputFormat(mime);
  if (picked.format === "jpeg") {
    pipeline = pipeline.jpeg({ quality: 82, mozjpeg: true });
  } else if (picked.format === "png") {
    pipeline = pipeline.png({ compressionLevel: 9, palette: true });
  } else {
    pipeline = pipeline.webp({ quality: 82 });
  }

  let outputBuffer = await pipeline.toBuffer();
  let outMime = picked.mime;
  let outputDataUrl = `data:${outMime};base64,${outputBuffer.toString("base64")}`;

  // Second pass to enforce max char budget if still oversized.
  if (outputDataUrl.length > maxChars) {
    const fallbackBuffer = await sharp(outputBuffer)
      .resize({ width: Math.min(maxResolutionPx, 1024), height: Math.min(maxResolutionPx, 1024), fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 74, mozjpeg: true })
      .toBuffer();
    outputBuffer = fallbackBuffer;
    outMime = "image/jpeg";
    outputDataUrl = `data:${outMime};base64,${outputBuffer.toString("base64")}`;
  }

  const outMeta = await sharp(outputBuffer).metadata();
  return {
    image_data_url: outputDataUrl,
    changed: outputDataUrl !== String(dataUrl || ""),
    input: {
      mime,
      width,
      height,
      chars: String(dataUrl || "").length,
    },
    output: {
      mime: outMime,
      width: Number(outMeta.width || 0),
      height: Number(outMeta.height || 0),
      chars: outputDataUrl.length,
    },
  };
}

function validateCrawlerConfig(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Crawler-configuratie ontbreekt of is ongeldig");
  }

  const cfg = {
    enabled: Boolean(input.enabled),
    timezone: String(input.timezone || "Europe/Amsterdam").trim() || "Europe/Amsterdam",
    crawl_interval_minutes: Math.max(
      15,
      Number.parseInt(String(input.crawl_interval_minutes || "1440"), 10) || 1440,
    ),
    max_pages_per_run: Math.max(
      10,
      Number.parseInt(String(input.max_pages_per_run || "200"), 10) || 200,
    ),
    max_depth: Math.max(1, Number.parseInt(String(input.max_depth || "3"), 10) || 3),
    request_timeout_ms: Math.max(
      3000,
      Number.parseInt(String(input.request_timeout_ms || "15000"), 10) || 15000,
    ),
    user_agent:
      String(input.user_agent || "GovChatCrawler/1.0 (+https://govchat.nl)").trim() ||
      "GovChatCrawler/1.0 (+https://govchat.nl)",
    respect_robots_txt: input.respect_robots_txt !== false,
    include_file_types: Array.isArray(input.include_file_types)
      ? input.include_file_types.map((v) => String(v || "").trim()).filter(Boolean)
      : ["text/html", "application/pdf"],
    embedding_enabled: input.embedding_enabled !== false,
    embedding_model: String(input.embedding_model || "govchat-embedding").trim() || "govchat-embedding",
    embedding_max_chars: Math.max(
      1000,
      Number.parseInt(String(input.embedding_max_chars || "8000"), 10) || 8000,
    ),
    skip_embedding_for_unchanged: input.skip_embedding_for_unchanged !== false,
    sources: [],
  };

  const rawSources = Array.isArray(input.sources) ? input.sources : [];
  for (let i = 0; i < rawSources.length; i += 1) {
    const s = rawSources[i] || {};
    const id = String(s.id || `source-${i + 1}`).trim();
    const name = String(s.name || id).trim();
    const startUrl = String(s.start_url || "").trim();
    if (!startUrl) {
      throw new Error(`Bron ${i + 1} mist start_url`);
    }
    let urlObj;
    try {
      urlObj = new URL(startUrl);
    } catch {
      throw new Error(`Bron ${i + 1} heeft ongeldige start_url`);
    }
    if (!["http:", "https:"].includes(urlObj.protocol)) {
      throw new Error(`Bron ${i + 1} gebruikt geen http/https URL`);
    }

    cfg.sources.push({
      id,
      name,
      enabled: s.enabled !== false,
      start_url: startUrl,
      sitemap_urls: Array.isArray(s.sitemap_urls)
        ? s.sitemap_urls.map((v) => String(v || "").trim()).filter(Boolean)
        : [],
      allowed_domains: Array.isArray(s.allowed_domains)
        ? s.allowed_domains.map((v) => String(v || "").trim().toLowerCase()).filter(Boolean)
        : [urlObj.hostname.toLowerCase()],
      allowed_path_prefixes: Array.isArray(s.allowed_path_prefixes)
        ? s.allowed_path_prefixes.map((v) => String(v || "").trim()).filter(Boolean)
        : ["/"],
      include_subdomains: s.include_subdomains !== false,
      max_pages: Math.max(1, Number.parseInt(String(s.max_pages || "75"), 10) || 75),
      max_depth: Math.max(1, Number.parseInt(String(s.max_depth || cfg.max_depth), 10) || cfg.max_depth),
      interval_minutes: Math.max(
        15,
        Number.parseInt(String(s.interval_minutes || cfg.crawl_interval_minutes), 10) ||
          cfg.crawl_interval_minutes,
      ),
    });
  }

  return cfg;
}

function readCrawlerRuns() {
  const data = readJSON("crawler-runs.json");
  if (!data || typeof data !== "object") return [];
  return Array.isArray(data.runs) ? data.runs : [];
}

function toTimestamp(value) {
  const ts = Date.parse(String(value || "").trim());
  return Number.isNaN(ts) ? 0 : ts;
}

function normalizeWebsitePart(value, fallback = "unknown") {
  const out = String(value || "").trim().toLowerCase();
  return out || fallback;
}

function hostFromUrl(value) {
  try {
    return new URL(String(value || "").trim()).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function deriveWebsiteFromIndexedPage(page) {
  const url = String(page?.url || "").trim();
  const host = hostFromUrl(url);
  const domain = normalizeWebsitePart(page?.domain || host || "unknown-domain", "unknown-domain");
  const subwebsite = normalizeWebsitePart(page?.subwebsite || host || domain, domain);
  const sourceId = String(page?.source_id || page?.source_name || subwebsite || domain)
    .trim()
    .toLowerCase();
  const sourceName = String(page?.source_name || page?.source_id || subwebsite || domain).trim();
  const websiteId = `${domain}::${subwebsite}::${sourceId}`;
  return {
    website_id: websiteId,
    domain,
    subwebsite,
    source_id: sourceId,
    source_name: sourceName,
    url,
    path: String(page?.path || "").trim() || "/",
  };
}

function recalculateTokenUsageFromPages(indexedPages) {
  const tokenUsage = {
    total_input_tokens_est: 0,
    total_prompt_tokens: 0,
    total_tokens: 0,
    by_domain: {},
    by_subwebsite: {},
  };

  for (const page of Array.isArray(indexedPages) ? indexedPages : []) {
    const { domain, subwebsite } = deriveWebsiteFromIndexedPage(page);
    const inputTokensEst = Number(page?.input_tokens_est || 0);
    const promptTokens = Number(page?.prompt_tokens || 0);
    const totalTokens = Number(page?.total_tokens || inputTokensEst || 0);

    tokenUsage.total_input_tokens_est += inputTokensEst;
    tokenUsage.total_prompt_tokens += promptTokens;
    tokenUsage.total_tokens += totalTokens;

    if (!tokenUsage.by_domain[domain]) {
      tokenUsage.by_domain[domain] = { pages: 0, total_tokens: 0, prompt_tokens: 0, input_tokens_est: 0 };
    }
    tokenUsage.by_domain[domain].pages += 1;
    tokenUsage.by_domain[domain].total_tokens += totalTokens;
    tokenUsage.by_domain[domain].prompt_tokens += promptTokens;
    tokenUsage.by_domain[domain].input_tokens_est += inputTokensEst;

    if (!tokenUsage.by_subwebsite[subwebsite]) {
      tokenUsage.by_subwebsite[subwebsite] = {
        pages: 0,
        total_tokens: 0,
        prompt_tokens: 0,
        input_tokens_est: 0,
      };
    }
    tokenUsage.by_subwebsite[subwebsite].pages += 1;
    tokenUsage.by_subwebsite[subwebsite].total_tokens += totalTokens;
    tokenUsage.by_subwebsite[subwebsite].prompt_tokens += promptTokens;
    tokenUsage.by_subwebsite[subwebsite].input_tokens_est += inputTokensEst;
  }

  return tokenUsage;
}

function buildCrawlerWebsiteOverview() {
  const runs = readCrawlerRuns();
  const websiteMap = new Map();

  for (const run of runs) {
    const runId = String(run?.run_id || "").trim();
    const runStatus = String(run?.status || "unknown").trim().toLowerCase() || "unknown";
    const runFinishedAt = String(run?.finished_at || run?.started_at || "").trim();
    const runPages = Array.isArray(run?.indexed_pages) ? run.indexed_pages : [];

    for (const page of runPages) {
      const meta = deriveWebsiteFromIndexedPage(page);
      const indexedAt = String(page?.indexed_at || runFinishedAt || "").trim();
      const indexedAtTs = toTimestamp(indexedAt);
      const totalTokens = Number(page?.total_tokens || page?.input_tokens_est || 0);
      const contentType = String(page?.content_type || "unknown").trim() || "unknown";

      let website = websiteMap.get(meta.website_id);
      if (!website) {
        website = {
          website_id: meta.website_id,
          domain: meta.domain,
          subwebsite: meta.subwebsite,
          source_id: meta.source_id,
          source_name: meta.source_name,
          folder_path: `${meta.domain}/${meta.subwebsite}`,
          first_indexed_at: indexedAt || null,
          last_indexed_at: indexedAt || null,
          last_run_id: runId || null,
          last_run_status: runStatus,
          total_pages_indexed: 0,
          unique_url_count: 0,
          total_tokens: 0,
          content_types: {},
          pages: [],
          run_ids: new Set(),
          unique_urls: new Set(),
          _first_indexed_ts: indexedAtTs,
          _last_indexed_ts: indexedAtTs,
        };
        websiteMap.set(meta.website_id, website);
      }

      website.total_pages_indexed += 1;
      website.total_tokens += totalTokens;
      website.content_types[contentType] = Number(website.content_types[contentType] || 0) + 1;
      if (runId) website.run_ids.add(runId);
      if (meta.url) website.unique_urls.add(meta.url);

      if (indexedAtTs >= website._last_indexed_ts) {
        website._last_indexed_ts = indexedAtTs;
        website.last_indexed_at = indexedAt || website.last_indexed_at;
        website.last_run_id = runId || website.last_run_id;
        website.last_run_status = runStatus;
      }
      if (website._first_indexed_ts === 0 || (indexedAtTs > 0 && indexedAtTs <= website._first_indexed_ts)) {
        website._first_indexed_ts = indexedAtTs;
        website.first_indexed_at = indexedAt || website.first_indexed_at;
      }

      website.pages.push({
        url: meta.url || null,
        path: meta.path,
        indexed_at: indexedAt || null,
        content_type: contentType,
        total_tokens: totalTokens,
        embedding_status: String(page?.embedding_status || "-") || "-",
        run_id: runId || null,
      });
    }
  }

  const websites = [...websiteMap.values()]
    .map((website) => {
      const pages = website.pages.sort((a, b) => toTimestamp(b.indexed_at) - toTimestamp(a.indexed_at));
      const recentPages = pages.slice(0, 8);
      return {
        website_id: website.website_id,
        domain: website.domain,
        subwebsite: website.subwebsite,
        source_id: website.source_id,
        source_name: website.source_name,
        folder_path: website.folder_path,
        first_indexed_at: website.first_indexed_at,
        last_indexed_at: website.last_indexed_at,
        last_run_id: website.last_run_id,
        last_run_status: website.last_run_status,
        total_pages_indexed: website.total_pages_indexed,
        unique_url_count: website.unique_urls.size,
        runs_indexed: website.run_ids.size,
        total_tokens: website.total_tokens,
        content_types: website.content_types,
        recent_pages: recentPages,
        pages,
      };
    })
    .sort((a, b) => toTimestamp(b.last_indexed_at) - toTimestamp(a.last_indexed_at));

  const domainMap = new Map();
  for (const website of websites) {
    if (!domainMap.has(website.domain)) {
      domainMap.set(website.domain, {
        key: website.domain,
        name: website.domain,
        total_websites: 0,
        total_pages_indexed: 0,
        last_indexed_at: website.last_indexed_at,
        subfoldersMap: new Map(),
      });
    }
    const domainEntry = domainMap.get(website.domain);
    domainEntry.total_websites += 1;
    domainEntry.total_pages_indexed += Number(website.total_pages_indexed || 0);
    if (toTimestamp(website.last_indexed_at) > toTimestamp(domainEntry.last_indexed_at)) {
      domainEntry.last_indexed_at = website.last_indexed_at;
    }

    const subKey = website.subwebsite;
    if (!domainEntry.subfoldersMap.has(subKey)) {
      domainEntry.subfoldersMap.set(subKey, {
        key: `${website.domain}/${subKey}`,
        name: subKey,
        total_websites: 0,
        total_pages_indexed: 0,
        last_indexed_at: website.last_indexed_at,
        websites: [],
      });
    }
    const subEntry = domainEntry.subfoldersMap.get(subKey);
    subEntry.total_websites += 1;
    subEntry.total_pages_indexed += Number(website.total_pages_indexed || 0);
    if (toTimestamp(website.last_indexed_at) > toTimestamp(subEntry.last_indexed_at)) {
      subEntry.last_indexed_at = website.last_indexed_at;
    }
    subEntry.websites.push({
      website_id: website.website_id,
      source_name: website.source_name,
      source_id: website.source_id,
      total_pages_indexed: website.total_pages_indexed,
      unique_url_count: website.unique_url_count,
      runs_indexed: website.runs_indexed,
      total_tokens: website.total_tokens,
      last_indexed_at: website.last_indexed_at,
      last_run_status: website.last_run_status,
      first_indexed_at: website.first_indexed_at,
    });
  }

  const folders = [...domainMap.values()]
    .map((domainEntry) => ({
      key: domainEntry.key,
      name: domainEntry.name,
      total_websites: domainEntry.total_websites,
      total_pages_indexed: domainEntry.total_pages_indexed,
      last_indexed_at: domainEntry.last_indexed_at,
      subfolders: [...domainEntry.subfoldersMap.values()]
        .map((subEntry) => ({
          key: subEntry.key,
          name: subEntry.name,
          total_websites: subEntry.total_websites,
          total_pages_indexed: subEntry.total_pages_indexed,
          last_indexed_at: subEntry.last_indexed_at,
          websites: subEntry.websites.sort((a, b) => toTimestamp(b.last_indexed_at) - toTimestamp(a.last_indexed_at)),
        }))
        .sort((a, b) => toTimestamp(b.last_indexed_at) - toTimestamp(a.last_indexed_at)),
    }))
    .sort((a, b) => toTimestamp(b.last_indexed_at) - toTimestamp(a.last_indexed_at));

  const totalPagesIndexed = websites.reduce((sum, w) => sum + Number(w.total_pages_indexed || 0), 0);
  const totalTokens = websites.reduce((sum, w) => sum + Number(w.total_tokens || 0), 0);
  const subwebsiteCount = folders.reduce((sum, domainEntry) => sum + (domainEntry.subfolders?.length || 0), 0);

  return {
    generated_at: new Date().toISOString(),
    totals: {
      websites_count: websites.length,
      domains_count: folders.length,
      subwebsites_count: subwebsiteCount,
      pages_indexed: totalPagesIndexed,
      total_tokens: totalTokens,
    },
    folders,
    websites,
  };
}

function removeWebsiteFromCrawlerRuns(websiteId) {
  const targetId = String(websiteId || "").trim();
  if (!targetId) {
    return { removed_pages: 0, affected_runs: 0, changed: false };
  }

  const runs = readCrawlerRuns();
  let removedPages = 0;
  let affectedRuns = 0;
  let changed = false;

  const updatedRuns = runs.map((run) => {
    const pages = Array.isArray(run?.indexed_pages) ? run.indexed_pages : [];
    if (!pages.length) return run;

    const filteredPages = pages.filter((page) => deriveWebsiteFromIndexedPage(page).website_id !== targetId);
    const removedForRun = pages.length - filteredPages.length;
    if (removedForRun <= 0) return run;

    removedPages += removedForRun;
    affectedRuns += 1;
    changed = true;

    return {
      ...run,
      indexed_pages: filteredPages,
      token_usage: recalculateTokenUsageFromPages(filteredPages),
      summary: {
        ...(run?.summary && typeof run.summary === "object" ? run.summary : {}),
        indexed_items: filteredPages.length,
      },
    };
  });

  if (changed) {
    writeCrawlerRuns(updatedRuns);
  }

  return {
    removed_pages: removedPages,
    affected_runs: affectedRuns,
    changed,
  };
}

function getCrawlerRun(runId) {
  const id = String(runId || "").trim();
  if (!id) return null;
  return readCrawlerRuns().find((r) => String(r?.run_id || "") === id) || null;
}

function writeCrawlerRuns(runs) {
  const sorted = [...runs]
    .sort((a, b) => Date.parse(b.finished_at || b.created_at || 0) - Date.parse(a.finished_at || a.created_at || 0))
    .slice(0, CRAWLER_RUNS_LIMIT);
  writeJSON("crawler-runs.json", { runs: sorted });
}

function upsertCrawlerRun(runPartial) {
  const runs = readCrawlerRuns();
  const runId = String(runPartial?.run_id || runPartial?.id || "").trim() || crypto.randomUUID();
  const now = new Date().toISOString();
  const existingIndex = runs.findIndex((r) => String(r?.run_id || "") === runId);

  const next = {
    run_id: runId,
    created_at: String(runPartial?.created_at || runPartial?.started_at || now),
    status: String(runPartial?.status || "finished").trim() || "finished",
    trigger: String(runPartial?.trigger || "manual").trim() || "manual",
    started_at: String(runPartial?.started_at || now),
    finished_at: String(runPartial?.finished_at || now),
    summary: runPartial?.summary && typeof runPartial.summary === "object" ? runPartial.summary : {},
    indexed_pages: Array.isArray(runPartial?.indexed_pages) ? runPartial.indexed_pages : [],
    token_usage: runPartial?.token_usage && typeof runPartial.token_usage === "object"
      ? runPartial.token_usage
      : {},
    error: runPartial?.error ? String(runPartial.error) : null,
  };

  if (existingIndex >= 0) {
    runs[existingIndex] = {
      ...runs[existingIndex],
      ...next,
      summary: {
        ...(runs[existingIndex]?.summary || {}),
        ...(next.summary || {}),
      },
      token_usage: {
        ...(runs[existingIndex]?.token_usage || {}),
        ...(next.token_usage || {}),
      },
    };
  } else {
    runs.push(next);
  }

  writeCrawlerRuns(runs);
  return next;
}

function requestCrawlerRunCancel(runId, requestedBy = "admin-ui") {
  const existing = getCrawlerRun(runId);
  if (!existing) {
    return { ok: false, notFound: true, run: null };
  }

  const terminal = new Set(["finished", "failed", "cancelled", "skipped"]);
  const status = String(existing.status || "").trim().toLowerCase();
  if (terminal.has(status)) {
    return { ok: false, terminal: true, run: existing };
  }

  const now = new Date().toISOString();
  const next = upsertCrawlerRun({
    run_id: existing.run_id,
    status: "cancel_requested",
    trigger: existing.trigger || "manual",
    started_at: existing.started_at || now,
    finished_at: existing.finished_at || now,
    summary: {
      ...(existing.summary || {}),
      cancel_requested_at: now,
      cancel_requested_by: requestedBy,
    },
    indexed_pages: existing.indexed_pages || [],
    token_usage: existing.token_usage || {},
    error: existing.error || null,
  });

  return { ok: true, run: next };
}

function imageJobsDir() {
  return path.join(DATA_DIR, "image-jobs");
}

function ensureImageJobsDir() {
  const dir = imageJobsDir();
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function imageJobFilepath(jobId) {
  return path.join(imageJobsDir(), `${jobId}.json`);
}

function saveImageJob(job) {
  ensureImageJobsDir();
  fs.writeFileSync(imageJobFilepath(job.id), JSON.stringify(job, null, 2), "utf-8");
}

function extractToken(req) {
  const auth = String(req.headers.authorization || "").trim();
  if (auth.toLowerCase().startsWith("bearer ")) {
    return auth.slice(7).trim();
  }
  return String(req.headers["x-govchat-token"] || "").trim();
}

// Asks LibreChat who owns the bearer token; no cookies, no refresh.
// LibreChat's /api/user refuses deleted accounts but does not look at bans,
// so a cheap route behind LibreChat's checkBan is asked as well (bans only
// apply when BAN_VIOLATIONS is on).
async function resolveLibreChatUserByBearer(req) {
  const auth = String(req.headers?.authorization || "").trim();
  // Entra ID access tokens with many group claims are longer than 4 KB.
  if (!/^Bearer [A-Za-z0-9._~+/=-]{20,8192}$/.test(auth)) return null;
  // After an OpenID login the token is Entra's own; LibreChat only accepts it
  // together with the cookie that names the provider (token_provider=openid).
  const cookie = strategyCookie(req);
  const ask = (endpoint) => fetch(`${LIBRECHAT_INTERNAL_URL}${endpoint}`, {
    headers: { accept: "application/json", authorization: auth, ...(cookie ? { cookie } : {}), "x-requested-with": "govchat-overlay-admin" },
    redirect: "error", signal: AbortSignal.timeout(5000),
  });
  try {
    const [res, banCheck] = await Promise.all([ask("/api/user"), ask("/api/permissions/promptGroup/roles")]);
    if (!res.ok || !banCheck.ok) return null;
    const u = await res.json().catch(() => null);
    const id = String(u?.id || u?._id || "").trim();
    if (!id) return null;
    const email = String(u.email || "").trim(), name = String(u.name || u.username || "").trim();
    return { id, email: email || undefined, username: name || undefined, name, label: email || name || id, source: "librechat" };
  } catch {
    return null;
  }
}

async function resolveLibreChatUserFromRequest(req, { profile = false } = {}) {
  // profile: also when the cookie alone identifies the user, ask LibreChat
  // for the profile (name, email), e.g. to show who shared something.
  const trustedUser = profile ? null : resolveUserFromVerifiedRefreshToken(req);
  if (trustedUser) return trustedUser;

  const debugAttempts = [];
  const inboundHeadersSnapshot = TRANSCRIPT_AUTH_DEBUG
    ? {
        host: String(req.headers?.host || ""),
        origin: String(req.headers?.origin || ""),
        referer: String(req.headers?.referer || ""),
        "user-agent": String(req.headers?.["user-agent"] || ""),
        "x-forwarded-for": String(req.headers?.["x-forwarded-for"] || ""),
        "x-forwarded-proto": String(req.headers?.["x-forwarded-proto"] || ""),
        "x-real-ip": String(req.headers?.["x-real-ip"] || ""),
      }
    : null;
  const pushDebug = (entry) => {
    if (!TRANSCRIPT_AUTH_DEBUG) return;
    debugAttempts.push(entry);
  };
  const flushDebug = (reason = "") => {
    if (!TRANSCRIPT_AUTH_DEBUG) return;
    try {
      console.warn(
        `[transcript-auth] resolve failed (${reason})`,
        JSON.stringify(
          {
            path: String(req.originalUrl || req.url || ""),
            hasCookieHeader: Boolean(String(req.headers?.cookie || "").trim()),
            hasAuthorizationHeader: Boolean(String(req.headers?.authorization || "").trim()),
            inboundHeaders: inboundHeadersSnapshot,
            inboundCookieNames,
            tokenCookieHits,
            bearerVariantsCount: bearerSet.size,
            attempts: debugAttempts,
          },
          null,
          2,
        ),
      );
    } catch {
      // ignore logging errors
    }
  };

  const authHeaderRaw = String(req.headers?.authorization || "").trim();
  let cookieHeader = String(req.headers?.cookie || "").trim();
  if (!cookieHeader && !authHeaderRaw) return null;

  const parseCookieMap = (rawCookie = "") => {
    // No prototype, so a cookie named __proto__ or constructor cannot overwrite anything.
    const out = Object.create(null);
    String(rawCookie || "")
      .split(";")
      .map((p) => p.trim())
      .filter(Boolean)
      .forEach((part) => {
        const idx = part.indexOf("=");
        if (idx <= 0) return;
        const key = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (!key) return;
        try {
          out[key] = decodeURIComponent(val);
        } catch {
          out[key] = val;
        }
      });
    return out;
  };

  const cookieMap = parseCookieMap(cookieHeader);
  const inboundCookieNames = Object.keys(cookieMap);
  const rebuildCookieHeader = () => {
    cookieHeader = Object.entries(cookieMap)
      .map(([k, v]) => `${k}=${String(v)}`)
      .join("; ");
  };

  const applySetCookieHeaders = (headersLike) => {
    if (!headersLike) return;
    let setCookies = [];
    if (typeof headersLike.getSetCookie === "function") {
      setCookies = headersLike.getSetCookie();
    } else {
      const raw = headersLike.get?.("set-cookie");
      if (raw) {
        setCookies = String(raw)
          .split(/,(?=[^;,=\s]+=[^;,]+)/g)
          .map((v) => v.trim())
          .filter(Boolean);
      }
    }
    if (!Array.isArray(setCookies) || !setCookies.length) return;
    for (const line of setCookies) {
      const kv = String(line || "")
        .split(";")[0]
        .trim();
      const idx = kv.indexOf("=");
      if (idx <= 0) continue;
      const key = kv.slice(0, idx).trim();
      const val = kv.slice(idx + 1).trim();
      if (!key) continue;
      cookieMap[key] = val;
    }
    rebuildCookieHeader();
  };
  const candidateTokenKeys = [
    "token",
    "accessToken",
    "access_token",
    "jwt",
    "jwtToken",
    "authToken",
    "authorization",
  ];

  const bearerSet = new Set();
  if (authHeaderRaw) {
    const direct = authHeaderRaw.toLowerCase().startsWith("bearer ")
      ? authHeaderRaw.slice(7).trim()
      : authHeaderRaw;
    if (direct) bearerSet.add(`Bearer ${direct}`);
  }
  for (const key of candidateTokenKeys) {
    const val = String(cookieMap[key] || "").trim();
    if (!val) continue;
    if (val.toLowerCase().startsWith("bearer ")) {
      const token = val.slice(7).trim();
      if (token) bearerSet.add(`Bearer ${token}`);
      continue;
    }
    if (val.includes(".")) {
      bearerSet.add(`Bearer ${val}`);
    }
  }
  const tokenCookieHits = candidateTokenKeys.filter((k) => String(cookieMap[k] || "").trim());

  const extractUser = (payload) => {
    if (!payload || typeof payload !== "object") return null;
    const candidateUsers = [
      payload.user,
      payload.data?.user,
      payload.data,
      payload.profile,
      payload,
    ];
    for (const user of candidateUsers) {
      if (!user || typeof user !== "object") continue;
      const id = String(user.id || user._id || user.userId || user.sub || "").trim();
      const email = String(user.email || "").trim();
      const username = String(user.username || user.name || "").trim();
      const key = id || email || username;
      if (!key) continue;
      return {
        id: key,
        email: email || undefined,
        username: username || undefined,
        label: email || username || key,
      };
    }
    return null;
  };

  const extractAccessToken = (payload) => {
    if (!payload || typeof payload !== "object") return "";
    const token = String(
      payload.token ||
        payload.accessToken ||
        payload.access_token ||
        payload.jwt ||
        payload.authToken ||
        payload.data?.token ||
        payload.data?.accessToken ||
        payload.data?.access_token ||
        payload.data?.jwt ||
        "",
    ).trim();
    return token;
  };

  const requestWithAuthVariants = async ({ endpoint, method = "GET", body = undefined }) => {
    const authVariants = ["", ...bearerSet];
    for (const authHeader of authVariants) {
      try {
        const headers = {
          accept: "application/json",
          "user-agent": String(req.headers?.["user-agent"] || "govchat-overlay-admin/1.0"),
          "x-forwarded-for": String(req.headers?.["x-forwarded-for"] || ""),
          "x-forwarded-proto": String(req.headers?.["x-forwarded-proto"] || ""),
          "x-real-ip": String(req.headers?.["x-real-ip"] || ""),
          "x-requested-with": "govchat-overlay-admin",
        };
        if (cookieHeader) headers.cookie = cookieHeader;
        if (authHeader) headers.authorization = authHeader;
        if (body !== undefined) headers["content-type"] = "application/json";

        // Met een tijdslimiet: een verzoek zonder geldige aanmelding mag hier niet blijven hangen.
        const res = await fetch(`${LIBRECHAT_INTERNAL_URL}${endpoint}`, {
          method,
          headers,
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(5000),
        });
        pushDebug({
          endpoint,
          method,
          status: Number(res.status || 0),
          usedAuthHeader: Boolean(authHeader),
          hadCookieHeader: Boolean(cookieHeader),
          outboundHeaderKeys: Object.keys(headers),
        });
        applySetCookieHeaders(res.headers);
        if (!res.ok) continue;
        const payload = await res.json().catch(() => null);
        if (!payload) {
          pushDebug({ endpoint, method, status: Number(res.status || 0), note: "empty-json" });
        }
        if (!payload || typeof payload !== "object") continue;

        const token = extractAccessToken(payload);
        if (token) bearerSet.add(`Bearer ${token}`);

        const user = extractUser(payload);
        if (user) return user;
      } catch {
        // try next variant/endpoint
      }
    }
    return null;
  };

  const candidates = ["/api/user", "/api/auth/me", "/api/me"];

  for (const endpoint of candidates) {
    const user = await requestWithAuthVariants({ endpoint, method: "GET" });
    if (user) return user;
  }

  // Fallback for deployments where user resolution requires refresh-token exchange first.
  await requestWithAuthVariants({ endpoint: "/api/auth/refresh", method: "POST", body: {} });
  for (const endpoint of candidates) {
    const user = await requestWithAuthVariants({ endpoint, method: "GET" });
    if (user) return user;
  }

  flushDebug("no-user-from-endpoints");
  return null;
}

async function requireLibreChatUser(req, res, next) {
  const user = await resolveLibreChatUserFromRequest(req);
  if (!user) {
    return res.status(401).json({ error: "Niet ingelogd of gebruiker niet resolvebaar" });
  }
  req.librechatUser = user;
  next();
}

function requireImageJobsAuth(req, res, next) {
  if (!IMAGE_JOBS_ENABLED) {
    return res.status(404).json({ error: "Image jobs endpoint staat uit" });
  }

  const user = resolveUserFromVerifiedRefreshToken(req);
  if (!user || !/^[A-Za-z0-9_-]{8,64}$/.test(user.id)) {
    return res.status(401).json({ error: "Niet ingelogd" });
  }

  const requestOrigin = String(req.get("origin") || "").trim();
  if (req.method !== "GET" || requestOrigin) {
    let expectedOrigin = "";
    try {
      expectedOrigin = new URL(PUBLIC_BASE_URL).origin;
    } catch {
      return res.status(503).json({ error: "Server misconfiguratie: PUBLIC_BASE_URL is ongeldig" });
    }
    if (!requestOrigin || requestOrigin !== expectedOrigin) {
      return res.status(403).json({ error: "Cross-origin verzoek geweigerd" });
    }
  }

  const fetchSite = String(req.get("sec-fetch-site") || "").trim().toLowerCase();
  if (fetchSite && fetchSite !== "same-origin") {
    return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
  }

  req.librechatUser = user;
  return next();
}

function requireCrawlerInternalAuth(req, res, next) {
  if (!CRAWLER_INTERNAL_TOKEN) {
    return res.status(503).json({ error: "Server misconfiguratie: CRAWLER_INTERNAL_TOKEN ontbreekt" });
  }

  if (!safeTokenEqual(extractToken(req), CRAWLER_INTERNAL_TOKEN)) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  return next();
}

async function triggerCrawlerRun({ trigger = "manual", requestedBy = "admin-ui" } = {}) {
  if (!CRAWLER_N8N_WEBHOOK_TOKEN) {
    throw new Error("CRAWLER_N8N_WEBHOOK_TOKEN ontbreekt");
  }

  const runId = crypto.randomUUID();
  const startedAt = new Date().toISOString();
  upsertCrawlerRun({
    run_id: runId,
    status: "running",
    trigger,
    started_at: startedAt,
    finished_at: startedAt,
    summary: {
      requested_at: startedAt,
      requested_by: requestedBy,
    },
  });

  const response = await fetch(CRAWLER_N8N_WEBHOOK_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-govchat-token": CRAWLER_N8N_WEBHOOK_TOKEN,
    },
    body: JSON.stringify({
      run_id: runId,
      trigger,
      requested_by: requestedBy,
      requested_at: new Date().toISOString(),
    }),
    signal: AbortSignal.timeout(30000),
  });

  let payload = null;
  const raw = await response.text();
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    payload = { raw };
  }

  if (!response.ok) {
    const msg = String(payload?.error || payload?.message || raw || "").trim();
    upsertCrawlerRun({
      run_id: runId,
      status: "failed",
      trigger,
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      error: msg || `Crawler webhook gaf HTTP ${response.status}`,
    });
    throw new Error(msg || `Crawler webhook gaf HTTP ${response.status}`);
  }

  return {
    run_id: String(payload?.run_id || runId).trim() || runId,
    response: payload,
  };
}

function statusMessage(status) {
  if (status === "queued") return "Je afbeelding staat in de wachtrij.";
  if (status === "running") return "Je afbeelding wordt nu gegenereerd.";
  if (status === "succeeded") return "Je afbeelding is klaar.";
  if (status === "failed") return "Afbeelding genereren is mislukt.";
  return "Onbekende status.";
}

function toPublicImageJob(job) {
  return {
    job_id: job.id,
    status: job.status,
    message: statusMessage(job.status),
    created_at: job.created_at,
    updated_at: job.updated_at,
    started_at: job.started_at || null,
    completed_at: job.completed_at || null,
    prompt: job.prompt,
    size: job.size,
    quality: job.quality,
    image_url: job.image_url || null,
    markdown: job.markdown || null,
    result_text: job.result_text || null,
    error: job.error || null,
    poll_after_ms: job.status === "queued" || job.status === "running" ? 1200 : 0,
  };
}

function updateImageJob(job, partial) {
  const updated = {
    ...job,
    ...partial,
    updated_at: new Date().toISOString(),
  };
  imageJobs.set(updated.id, updated);
  saveImageJob(updated);
  return updated;
}

function loadPersistedImageJobs() {
  if (!IMAGE_JOBS_ENABLED) return;

  ensureImageJobsDir();
  const entries = fs
    .readdirSync(imageJobsDir(), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"));

  for (const entry of entries) {
    const raw = fs.readFileSync(path.join(imageJobsDir(), entry.name), "utf-8");
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.id || !parsed.status) continue;

    if (parsed.status === "running") {
      parsed.status = "queued";
      parsed.updated_at = new Date().toISOString();
      parsed.error = null;
    }

    imageJobs.set(parsed.id, parsed);
    if (parsed.status === "queued") {
      imageJobQueue.push(parsed.id);
    }
  }
}

function cleanupImageJobs() {
  if (!IMAGE_JOBS_ENABLED) return;

  const now = Date.now();
  const ttlMs = IMAGE_JOBS_TTL_HOURS * 60 * 60 * 1000;
  const terminal = new Set(["succeeded", "failed"]);

  for (const [jobId, job] of imageJobs.entries()) {
    if (!terminal.has(job.status)) continue;
    const updatedAt = Date.parse(job.updated_at || "");
    if (Number.isNaN(updatedAt)) continue;
    if (now - updatedAt < ttlMs) continue;

    imageJobs.delete(jobId);
    const fp = imageJobFilepath(jobId);
    if (fs.existsSync(fp)) {
      fs.unlinkSync(fp);
    }
  }
}

async function runImageJob(jobId) {
  const existing = imageJobs.get(jobId);
  if (!existing) return;

  if (!IMAGE_JOBS_WEBHOOK_TOKEN) {
    updateImageJob(existing, {
      status: "failed",
      completed_at: new Date().toISOString(),
      error: "Afbeelding-generatie is tijdelijk niet beschikbaar.",
    });
    return;
  }

  const running = updateImageJob(existing, {
    status: "running",
    started_at: new Date().toISOString(),
    error: null,
  });

  try {
    const res = await fetch(IMAGE_JOBS_WEBHOOK_URL, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-govchat-token": IMAGE_JOBS_WEBHOOK_TOKEN,
      },
      body: JSON.stringify({
        prompt: running.prompt,
        size: running.size,
        quality: running.quality,
        user_id: running.user_id,
      }),
      signal: AbortSignal.timeout(240000),
    });

    const raw = await res.text();
    let payload = null;
    try {
      payload = raw ? JSON.parse(raw) : {};
    } catch {
      payload = { response: raw };
    }

    if (!res.ok) {
      updateImageJob(running, {
        status: "failed",
        completed_at: new Date().toISOString(),
        error: "Afbeelding-generatie is mislukt; probeer het later opnieuw.",
      });
      return;
    }

    const imageUrl = String(payload?.image_url || "").trim();
    const expectedImagePrefix = `/images/${running.user_id}/`;
    const imageName = imageUrl.startsWith(expectedImagePrefix)
      ? imageUrl.slice(expectedImagePrefix.length)
      : "";
    if (!/^generated-\d+-[0-9a-f-]{36}\.(png|jpg)$/.test(imageName)) {
      updateImageJob(running, {
        status: "failed",
        completed_at: new Date().toISOString(),
        error: "Afbeelding-generatie is mislukt; probeer het later opnieuw.",
      });
      return;
    }
    const markdown = `![gegenereerde afbeelding](${imageUrl})`;
    const responseText = markdown;

    updateImageJob(running, {
      status: "succeeded",
      completed_at: new Date().toISOString(),
      image_url: imageUrl,
      markdown,
      result_text: responseText,
      error: null,
    });
  } catch (err) {
    updateImageJob(running, {
      status: "failed",
      completed_at: new Date().toISOString(),
      error: "Afbeelding-generatie is tijdelijk niet beschikbaar.",
    });
  }
}

function pumpImageJobs() {
  if (!IMAGE_JOBS_ENABLED) return;

  while (imageWorkersActive < IMAGE_JOBS_CONCURRENCY && imageJobQueue.length > 0) {
    const nextJobId = imageJobQueue.shift();
    if (!nextJobId) continue;

    const nextJob = imageJobs.get(nextJobId);
    if (!nextJob || nextJob.status !== "queued") continue;

    imageWorkersActive += 1;

    runImageJob(nextJobId)
      .catch((err) => {
        console.warn(`[image-jobs] Worker fout: ${err?.message || err}`);
      })
      .finally(() => {
        imageWorkersActive = Math.max(0, imageWorkersActive - 1);
        setImmediate(pumpImageJobs);
      });
  }
}

function createImageJob({ prompt, size, quality, userId }) {
  const now = new Date().toISOString();
  const job = {
    id: crypto.randomUUID(),
    status: "queued",
    created_at: now,
    updated_at: now,
    started_at: null,
    completed_at: null,
    prompt,
    size,
    quality,
    user_id: userId,
    image_url: null,
    markdown: null,
    result_text: null,
    error: null,
  };

  imageJobs.set(job.id, job);
  imageJobQueue.push(job.id);
  saveImageJob(job);
  setImmediate(pumpImageJobs);
  return job;
}

// ── Auth helpers ───────────────────────────────────────────────────
function createSession({ via = "wachtwoord", name = PASSWORD_ACCOUNT_NAME, roles = ["beheer"], groups = [], subject = "", ip = "" } = {}) {
  const id = crypto.randomBytes(24).toString("hex");
  const now = Date.now();
  sessions.set(id, { created: now, lastSeen: now, ip: plainAddress(ip), via, name, roles, groups, subject });
  return id;
}

// Netwerken van waaruit het paneel bereikbaar is (pagina Beveiliging of GOVCHAT_ADMIN_ALLOWED_NETWORKS).
let allowedNetworkCache = { key: null, check: null };
function fromAllowedNetwork(req) {
  const list = securitySettings.values().allowedNetworks;
  if (!list.length) return true;
  const key = list.join(",");
  if (allowedNetworkCache.key !== key) allowedNetworkCache = { key, check: networkMatcher(list) };
  return allowedNetworkCache.check(req.ip);
}

function isAuthenticated(req) {
  const sid = req.cookies?.session;
  if (!isAdminSessionValid(sessions, sid)) return false;
  if (!fromAllowedNetwork(req)) return false;
  const session = sessions.get(sid);
  session.lastSeen = Date.now();
  if (req.ip) session.ip = plainAddress(req.ip);
  return true;
}

// Actieve sessies voor de pagina Beveiliging. De sessiecode is dezelfde als in het logboek.
const adminSessions = {
  codeOf: (req) => (req.cookies?.session && sessions.has(req.cookies.session) ? sessionCode(req.cookies.session) : ""),
  list() {
    const out = [];
    for (const [id, session] of sessions) {
      if (!isAdminSessionValid(sessions, id)) continue;
      out.push({ code: sessionCode(id), name: session.name, via: session.via, roles: roleLabels(session.roles || []),
        created: new Date(session.created).toISOString(), lastSeen: new Date(session.lastSeen || session.created).toISOString(),
        expires: new Date(session.created + ADMIN_SESSION_TTL_MS).toISOString(), ip: session.ip || "" });
    }
    return out.sort((a, b) => b.lastSeen.localeCompare(a.lastSeen));
  },
  end(code, req) {
    for (const [id, session] of sessions) {
      if (sessionCode(id) !== code) continue;
      const own = id === req.cookies?.session;
      const actor = currentAdmin(req)?.name || "";
      sessions.delete(id);
      adminAudit.record({ event: "sessie beëindigd", method: "DELETE", route: "/api/admin/security/sessies", status: 200, session: sessionCode(req.cookies?.session), actor, ip: req.ip, detail: `sessie ${code} van ${session.name}` });
      return { own };
    }
    return null;
  },
};

// De sessie van de aangemelde beheerder, of null.
function currentAdmin(req) {
  return isAuthenticated(req) ? sessions.get(req.cookies.session) : null;
}

const ADMIN_PAGE_NAMES = new Set([...NAV_GROUPS.flatMap(group => group.items.map(item => item.page)), "help-editor-assets"]);

function enforceAdminRole(req, res, next) {
  const admin = currentAdmin(req);
  if (!admin) return next();
  const roles = admin.roles || [];
  if (["GET", "HEAD"].includes(req.method)) {
    // Alleen pagina's: lezen via de API bepaalt de pagina zelf.
    const first = String(req.path || "").split("/").filter(Boolean)[0] || "";
    if (!ADMIN_PAGE_NAMES.has(first)) return next();
    if (canView(roles, pageArea(req.path))) return next();
    res.status(403);
    return sendView(res, "geen-toegang.html", { roles: escapeHtml(roleLabels(roles).join(", ") || "geen rol") });
  }
  const area = writeArea(req.path);
  if (!area || canEdit(roles, area)) return next();
  res.set("Cache-Control", "no-store");
  const message = "Je rol geeft geen rechten om dit te wijzigen.";
  return res.status(403).json({ ok: false, error: { message, code: "ROL" }, message });
}

function requireAuth(req, res, next) {
  if (!isAuthenticated(req)) return res.redirect(adminRedirectPath(req.path, "/login"));
  // The session cookie alone must not be enough for a change: another site
  // (also one on a sibling host name) cannot use the administrator's browser.
  if (!["GET", "HEAD"].includes(req.method) && !sameOriginWrite(req)) {
    return res.status(403).json({ error: "Cross-site verzoek geweigerd" });
  }
  next();
}

// ── View helper ────────────────────────────────────────────────────
function sendView(res, name, vars = {}) {
  const filepath = path.join(__dirname, "views", name);
  const admin = res.req ? currentAdmin(res.req) : null;
  const page = name.replace(/\.html$/, "");
  const shell = { version: versionLabel(readVersion()) };
  if (admin) {
    shell.visible = (item) => canView(admin.roles, pageArea(item));
    shell.account = { name: admin.name, roles: roleLabels(admin.roles) };
    shell.readOnly = name !== "geen-toegang.html" && !canEdit(admin.roles, pageArea(page)) && pageArea(page) !== "algemeen";
    shell.editable = ["algemeen", "teksten", "apps", "beheer"].filter(area => canEdit(admin.roles, area));
  }
  let html = applyAdminShell(fs.readFileSync(filepath, "utf-8"), name, shell);
  for (const [key, value] of Object.entries(vars)) {
    // A function, so "$&" and friends in a value are never read as a pattern.
    html = html.replaceAll(`{{${key}}}`, () => value);
  }
  res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
  res.set("Pragma", "no-cache");
  res.set("Expires", "0");
  res.set("Surrogate-Control", "no-store");
  res.type("html").send(html);
}

// ── Public API endpoints (no auth) ────────────────────────────────
const nameStore = createNameStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
registerNameRoutes(app, {
  store: nameStore,
  isAuthenticated,
});
registerAppAccessRoutes(app, { store: appAccessStore, access: appAccess, isAuthenticated, requireAdminPage: requireAuth, sendView,
  readApps: () => readAppsConfig() });
registerUsageLimitRoutes(app, { store: limitsStore, limits: usageLimits, isAuthenticated, requireAdminPage: requireAuth, sendView,
  groupNames: () => appAccessStore.read().groups, models: limitModelList });
registerSpeechLanguageRoutes(app, {
  store: createSpeechLanguageStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR }),
  isAuthenticated,
});
{
  // Link previews: description, colour and image for shared links (WhatsApp, Teams, ...).
  const renderer = createImageRenderer({ librechatURL: LIBRECHAT_INTERNAL_URL });
  registerLinkPreviewRoutes(app, {
    store: createLinkPreviewStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR, renderImage: settings => renderer.render(settings) }),
    renderer, isAuthenticated,
  });
}
const tourStore = createTourStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
registerTourRoutes(app, {
  store: tourStore,
  isAuthenticated, requireAdmin: requireAuth, sendView,
});
registerLearningLinksRoutes(app, { store: learningLinksStore, isAuthenticated });
const tourProgressStore = createTourProgressStore({ dataDir: DATA_DIR });
registerTourProgressRoutes(app, {
  store: tourProgressStore,
  requireUser: requireLibreChatUser,
});
// Datasets: tabellen die een tool per gebruiker tijdelijk bewaart, zodat een grafiek of werkmap ze kan lezen.
const datasetStore = createDatasetStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
registerDatasetRoutes(app, { store: datasetStore, token: CRAWLER_INTERNAL_TOKEN, extractToken, isAuthenticated });
const officeStore = createOfficeStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
registerOfficeRoutes(app, {
  store: officeStore,
  datasets: datasetStore,
  token: CRAWLER_INTERNAL_TOKEN,
  extractToken,
  isAuthenticated,
  requireAdminPage: requireAuth,
  sendView,
  resolveUser: resolveUserFromVerifiedRefreshToken,
  timeZone: () => { try { return readOrchestratorConfig().default_timezone; } catch { return "Europe/Amsterdam"; } },
});
const promptStore = createPromptStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
registerPromptRoutes(app, {
  store: promptStore,
  isAuthenticated,
  token: CRAWLER_INTERNAL_TOKEN,
  extractToken,
  appHints: () => {
    const anonimiseren = anonimiserenSettings.current(), vertaler = vertalerSettings.current(), altTeksten = altTekstenSettings.current();
    return {
      altTeksten: altTeksten.enabled === true && altTeksten.orchestratorHint === true,
      anonimiseren: anonimiseren.enabled === true && anonimiseren.orchestratorHint === true,
      vertaler: vertaler.enabled === true && vertaler.orchestratorHint === true,
    };
  },
});
app.use("/api/n8n/disabled-workflows", express.json({ limit: "8kb", strict: true }));
app.use("/api/functionaliteiten", express.json({ limit: "8kb", strict: true }));
registerFunctionaliteitenRoutes(app, {
  store: functionaliteitenStore,
  isAuthenticated,
  token: CRAWLER_INTERNAL_TOKEN,
  extractToken,
  rateLimit,
  requireAdminPage: requireAuth,
  sendView,
  // Het app-menu volgt de schakelaar meteen; workflows bij de volgende herlaad.
  onChange: () => { const apps = readLauncherApps(); if (apps) publishFile("apps.json", apps); },
});
registerDisabledWorkflowRoutes(app, {
  store: createDisabledWorkflowsStore({ dataDir: DATA_DIR }),
  isAuthenticated,
  token: CRAWLER_INTERNAL_TOKEN,
  extractToken,
});
// Keuze Auto in de modelkiezer (docs/orchestrator-model-choice.md); tellingen bewaren bij afsluiten.
const autoModelStore = createAutoModelStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
for (const signal of ["SIGTERM", "SIGINT"]) process.prependOnceListener(signal, () => autoModelStore.flush());
limitModels.store = createModelStore({ dataDir: DATA_DIR, publishDir: PUBLISH_DIR });
registerModelRoutes(app, {
  store: limitModels.store,
  auto: autoModelStore,
  limit: createModelLimit({ limits: usageLimits, members: limitMembers }),
  isAuthenticated,
  token: CRAWLER_INTERNAL_TOKEN,
  extractToken,
  catalog: createLitellmModelCatalog({ url: process.env.LITELLM_URL || "http://litellm:4000", key: process.env.LITELLM_API_KEY }),
});

registerManualRoutes(app, { store: manualStore, context: manualContext, isAuthenticated,
  token: CRAWLER_INTERNAL_TOKEN, publicBaseUrl: PUBLIC_BASE_URL });
// Removed insecure public legacy content endpoint. Frontend must use authenticated /api/manual.
app.get("/api/config/help-content", (req, res) => res.status(410).json({ error: "Gebruik de geauthenticeerde handleiding-API" }));

app.get("/api/config/apps", (req, res) => {
  const data = readLauncherApps();
  if (!data) return res.status(404).json({ error: "Not found" });
  res.json(data);
});

app.get("/api/config/orchestrator", (req, res) => {
  res.json(readOrchestratorConfig());
});

app.post("/api/config/orchestrator/normalize-image", async (req, res) => {
  try {
    const imageDataUrl = String(req.body?.image_data_url || "").trim();
    if (!imageDataUrl.startsWith("data:")) {
      return res.status(400).json({ error: "Veld image_data_url met geldige data-url is verplicht" });
    }

    const cfg = readOrchestratorConfig();
    const normalized = await normalizeImageDataUrl(imageDataUrl, {
      // A caller may ask for less than the configured limits, never for more.
      max_resolution_px: cappedPositiveInt(req.body?.max_resolution_px, cfg.image_max_resolution_px),
      max_chars: cappedPositiveInt(req.body?.max_chars, cfg.image_data_url_max_chars),
    });

    return res.json({ ok: true, ...normalized });
  } catch (err) {
    return res.status(400).json({ error: err?.message || String(err) });
  }
});

app.get("/api/crawler/internal/config", requireCrawlerInternalAuth, (req, res) => {
  res.json(readCrawlerConfig());
});

app.get("/api/crawler/internal/runs", requireCrawlerInternalAuth, (req, res) => {
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "50"), 10) || 50);
  const runs = readCrawlerRuns().slice(0, limit);
  res.json({ runs });
});

app.get("/api/crawler/internal/runs/:runId/cancelled", requireCrawlerInternalAuth, (req, res) => {
  const runId = String(req.params.runId || "").trim();
  const run = getCrawlerRun(runId);
  if (!run) {
    return res.status(404).json({ error: "Run niet gevonden", cancel_requested: false });
  }
  const status = String(run.status || "").trim().toLowerCase();
  const cancelRequested = status === "cancel_requested" || status === "cancelled";
  return res.json({
    run_id: runId,
    status,
    cancel_requested: cancelRequested,
  });
});

app.post("/api/crawler/internal/runs", requireCrawlerInternalAuth, (req, res) => {
  try {
    let payload = req.body;
    if (typeof payload === "string") {
      try {
        payload = JSON.parse(payload);
      } catch {
        payload = { error: payload };
      }
    }
    const run = upsertCrawlerRun(payload || {});
    return res.json({ ok: true, run });
  } catch (err) {
    return res.status(400).json({ error: err.message || String(err) });
  }
});

app.get("/api/internal/image-auth", (req, res) => {
  res.set("Cache-Control", "no-store");
  const owner = String(req.get("x-image-owner") || "").trim();
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(owner)) return res.sendStatus(401);

  const user = resolveUserFromVerifiedRefreshToken(req);
  if (!user || user.id !== owner) return res.sendStatus(401);
  return res.sendStatus(204);
});

app.post("/api/image-jobs", requireImageJobsAuth, (req, res) => {
  const prompt = String(req.body?.prompt || "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .trim();
  const size = String(req.body?.size || "1024x1024").trim().toLowerCase();
  const quality = String(req.body?.quality || "standard").trim().toLowerCase();

  if (!prompt) {
    return res.status(400).json({ error: "Veld \"prompt\" is verplicht" });
  }

  if (prompt.length > 2000) {
    return res.status(400).json({ error: "Prompt is te lang (maximaal 2000 tekens)" });
  }

  const allowedSizes = new Set(["1024x1024", "1536x1024", "1024x1536", "1792x1024", "1024x1792"]);
  const allowedQualities = new Set(["standard", "auto", "low", "medium", "high", "hd"]);
  if (!allowedSizes.has(size) || !allowedQualities.has(quality)) {
    return res.status(400).json({ error: "Ongeldig formaat of kwaliteitsniveau" });
  }

  // Limiet op afbeeldingen (docs/limieten.md): hier alleen kijken; de workflow telt de afbeelding.
  const imageLimit = usageLimits.peek(limitMembers.byId(req.librechatUser.id), "images");
  if (!imageLimit.allowed) return res.status(429).json({ error: imageLimit.message, code: imageLimit.code });

  const activeUserJobs = [...imageJobs.values()].filter(
    (job) => job.user_id === req.librechatUser.id && ["queued", "running"].includes(job.status),
  ).length;
  if (activeUserJobs >= 2) {
    return res.status(429).json({ error: "Je hebt al twee afbeeldingsopdrachten in uitvoering" });
  }

  const job = createImageJob({ prompt, size, quality, userId: req.librechatUser.id });
  return res.status(202).json({
    ...toPublicImageJob(job),
    status_url: `/govchat-api/image-jobs/${job.id}`,
    result_url: `/govchat-api/image-jobs/${job.id}`,
  });
});

app.get("/api/image-jobs/:jobId", requireImageJobsAuth, (req, res) => {
  const jobId = String(req.params.jobId || "").trim();
  const job = imageJobs.get(jobId);
  if (!job) {
    return res.status(404).json({ error: "Job niet gevonden" });
  }

  if (job.user_id !== req.librechatUser.id) {
    return res.status(404).json({ error: "Job niet gevonden" });
  }

  return res.json(toPublicImageJob(job));
});

// ── Login ──────────────────────────────────────────────────────────
registerAdminAssetRoutes(app, { directory: path.join(__dirname, "views", "admin-assets") });
function loginView(res, error = "") {
  const passwordLogin = adminAccounts.effective().passwordLogin;
  const oidc = adminOidc
    ? `<a class="btn btn-primary login-sso" href="auth/login">${escapeHtml(ADMIN_OIDC.buttonLabel)}</a>`
    : "";
  const none = !oidc && !passwordLogin
    ? '<p class="error">Aanmelden staat uit: stel eerst een eigen wachtwoord in met GOVCHAT_ADMIN_PASSWORD, of aanmelden via de identiteitsprovider, en herstart het beheerpaneel.</p>'
    : "";
  sendView(res, "login.html", {
    oidc,
    orHidden: oidc && passwordLogin ? "" : " hidden",
    formHidden: passwordLogin ? "" : " hidden",
    autofocus: oidc ? "" : " autofocus",
    passwordButton: oidc ? "btn-secondary" : "btn-primary",
    error: error + none,
  });
}

// Startpagina na aanmelden: het dashboard als dat is ingesteld en de beheerder volledig beheer heeft.
function startPage(admin) {
  try { return dashboardSettings.values().home && (admin?.roles || []).includes("beheer") ? "/mijn-dashboard" : "/dashboard"; }
  catch { return "/dashboard"; }
}

app.get("/login", (req, res) => {
  if (isAuthenticated(req)) return res.redirect(adminRedirectPath(req.path, startPage(currentAdmin(req))));
  const failed = { verlopen: "De aanmelding is verlopen of niet in deze browser begonnen. Probeer het opnieuw.",
    geen_rol: "Je account heeft geen rol in GovChat Admin. Vraag een beheerder je toe te voegen aan een beheerdersgroep.",
    mislukt: "Aanmelden via de identiteitsprovider is mislukt. Probeer het opnieuw of neem contact op met de beheerder." }[String(req.query.fout || "")];
  loginView(res, failed ? `<p class="error">${failed}</p>` : "");
});

// All administrators can share one address behind the proxy, so this limit
// counts failed attempts for the whole panel: it slows guessing, not typing.
const loginLimit = rateLimit({
  windowMs: 15 * 60_000, limit: 20, skipSuccessfulRequests: true,
  standardHeaders: "draft-7", legacyHeaders: false, validate: { xForwardedForHeader: false },
  handler: (req, res) => {
    res.status(429);
    loginView(res, '<p class="error">Te veel mislukte pogingen. Probeer het over een kwartier opnieuw.</p>');
  },
});

function requestIsHttps(req) {
  // TLS usually ends at the proxy in front of the panel.
  return req.secure || String(req.get("x-forwarded-proto") || "").split(",")[0].trim() === "https";
}

function setSessionCookie(req, res, sid) {
  res.cookie("session", sid, { httpOnly: true, sameSite: "strict", secure: requestIsHttps(req), maxAge: ADMIN_SESSION_TTL_MS });
}

// Aanmelden van buiten de toegestane netwerken: weigeren en vastleggen.
function refuseOutsideNetwork(req, res) {
  if (fromAllowedNetwork(req)) return false;
  adminAudit.record({ event: "toegang geweigerd", method: req.method, route: req.path, status: 403, ip: req.ip });
  res.status(403);
  loginView(res, '<p class="error">Het beheerpaneel is niet bereikbaar vanaf dit netwerk.</p>');
  return true;
}

app.post("/login", loginLimit, (req, res) => {
  if (refuseOutsideNetwork(req, res)) return;
  if (!adminAccounts.effective().passwordLogin) {
    res.status(ADMIN_LOGIN_ENABLED ? 403 : 503);
    return loginView(res, ADMIN_LOGIN_ENABLED
      ? '<p class="error">Aanmelden met het gedeelde wachtwoord staat uit. Meld aan met je organisatieaccount.</p>'
      : "");
  }
  if (passwordMatches(req.body?.password, ADMIN_PASSWORD)) {
    const sid = createSession({ ip: req.ip });
    adminAudit.record({ event: "aanmelding", method: "POST", route: "/login", status: 302, session: sessionCode(sid), actor: PASSWORD_ACCOUNT_NAME, ip: req.ip });
    setSessionCookie(req, res, sid);
    return res.redirect(adminRedirectPath(req.path, startPage(sessions.get(sid))));
  }
  res.status(401);
  adminAudit.record({ event: "mislukte aanmelding", method: "POST", route: "/login", status: 401, ip: req.ip });
  loginView(res, '<p class="error">Onjuist wachtwoord. Probeer het opnieuw.</p>');
});

// ── Aanmelden via de identiteitsprovider (OpenID Connect) ─────────
const OIDC_STATE_COOKIE = "admin_oidc_state";
const oidcLimit = rateLimit({
  windowMs: 15 * 60_000, limit: 60,
  standardHeaders: "draft-7", legacyHeaders: false, validate: { xForwardedForHeader: false },
  handler: (req, res) => { res.status(429); loginView(res, '<p class="error">Te veel aanmeldpogingen. Probeer het over een kwartier opnieuw.</p>'); },
});

app.get("/auth/login", oidcLimit, async (req, res) => {
  if (!adminOidc) return res.redirect(adminRedirectPath(req.path, "/login"));
  if (refuseOutsideNetwork(req, res)) return;
  try {
    const { url, state } = await adminOidc.start();
    // Lax: de identiteitsprovider stuurt de browser met een gewone link terug.
    res.cookie(OIDC_STATE_COOKIE, state, { httpOnly: true, sameSite: "lax", secure: requestIsHttps(req), maxAge: 10 * 60_000 });
    res.set("Cache-Control", "no-store");
    return res.redirect(url);
  } catch (error) {
    console.error(`[govchat-admin] Aanmelden via de identiteitsprovider: ${error.message}`);
    return res.redirect(adminRedirectPath(req.path, "/login") + "?fout=mislukt");
  }
});

app.get("/auth/callback", oidcLimit, async (req, res) => {
  if (!adminOidc) return res.redirect(adminRedirectPath(req.path, "/login"));
  if (refuseOutsideNetwork(req, res)) return;
  const cookieState = req.cookies?.[OIDC_STATE_COOKIE];
  res.clearCookie(OIDC_STATE_COOKIE);
  res.set("Cache-Control", "no-store");
  if (req.query.error) {
    adminAudit.record({ event: "mislukte aanmelding", method: "GET", route: "/auth/callback", status: 401, ip: req.ip });
    return res.redirect(adminRedirectPath(req.path, "/login") + "?fout=mislukt");
  }
  let person;
  try {
    person = await adminOidc.finish({ state: req.query.state, code: req.query.code, cookieState });
  } catch (error) {
    console.warn(`[govchat-admin] Aanmelden via de identiteitsprovider geweigerd: ${error.message}`);
    adminAudit.record({ event: "mislukte aanmelding", method: "GET", route: "/auth/callback", status: error.status === 400 ? 400 : 401, ip: req.ip });
    return res.redirect(adminRedirectPath(req.path, "/login") + (error.status === 400 ? "?fout=verlopen" : "?fout=mislukt"));
  }
  if (person.overage) console.warn("[govchat-admin] Het token bevat te veel groepen; gebruik app-rollen (zie docs/beheerders-en-rollen.md).");
  const roles = adminAccounts.rolesForGroups(person.groups);
  if (!roles.length) {
    adminAudit.record({ event: "mislukte aanmelding", method: "GET", route: "/auth/callback", status: 403, actor: person.name, ip: req.ip });
    return res.redirect(adminRedirectPath(req.path, "/login") + "?fout=geen_rol");
  }
  // Alleen de groepen die een rol geven blijven in de sessie bewaard.
  const mapping = adminAccounts.effective().groups;
  const relevant = person.groups.filter(group => Object.values(mapping).some(list => list.includes(group)));
  const sid = createSession({ via: "oidc", name: person.name, roles, groups: relevant, subject: person.subject, ip: req.ip });
  adminAudit.record({ event: "aanmelding", method: "GET", route: "/auth/callback", status: 200, session: sessionCode(sid), actor: person.name, ip: req.ip });
  setSessionCookie(req, res, sid);
  // De sessiecookie is SameSite=Strict. Na een omleiding vanaf de
  // identiteitsprovider stuurt de browser hem pas mee bij een navigatie vanaf
  // deze eigen pagina; daarom geen 302 maar een korte doorstuurpagina.
  const start = `..${startPage(sessions.get(sid))}`;
  res.type("html").send(`<!DOCTYPE html><html lang="nl"><head><meta charset="UTF-8"><meta http-equiv="refresh" content="0;url=${start}"><title>Aangemeld - GovChat Admin</title></head><body><p><a href="${start}">Verder naar GovChat Admin</a></p></body></html>`);
});

app.get("/logout", (req, res) => {
  if (isAuthenticated(req)) {
    adminAudit.record({ event: "afmelding", method: "GET", route: "/logout", status: 302, session: sessionCode(req.cookies.session), actor: currentAdmin(req)?.name, ip: req.ip });
  }
  const sid = req.cookies?.session;
  if (sid) sessions.delete(sid);
  res.clearCookie("session");
  res.redirect(adminRedirectPath(req.path, "/login"));
});

// ── Admin pages (auth required) ────────────────────────────────────
app.get("/audit", requireAuth, (req, res) => sendView(res, "audit.html", {}));
app.get("/beheerders", requireAuth, (req, res) => sendView(res, "beheerders.html", {}));
app.use("/api/admin/accounts", express.json({ limit: "64kb", strict: true }));
app.get("/api/admin/accounts", (req, res) => {
  const admin = currentAdmin(req);
  res.set("Cache-Control", "no-store");
  if (!admin) return res.status(401).json({ ok: false, error: { message: "Beheerderssessie vereist" } });
  res.json({ ok: true, ...adminAccounts.describe(),
    oidc: { enabled: ADMIN_OIDC.enabled, issuer: ADMIN_OIDC.issuer, redirectUri: ADMIN_OIDC.redirectUri, groupsClaim: ADMIN_OIDC.groupsClaim, problems: ADMIN_OIDC.problems },
    me: { name: admin.name, via: admin.via, roles: admin.roles, roleLabels: roleLabels(admin.roles), canEdit: canEdit(admin.roles, "beheer") } });
});
app.put("/api/admin/accounts", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  try { res.json({ ok: true, ...adminAccounts.save(req.body, currentAdmin(req)) }); }
  catch (error) {
    if (error.status === 400) return res.status(400).json({ ok: false, error: { message: error.message } });
    console.error(`[govchat-admin] Beheerders en rollen opslaan mislukt: ${error.message}`);
    res.status(503).json({ ok: false, error: { message: "De instellingen konden niet worden opgeslagen" } });
  }
});
app.get("/api/admin/audit", (req, res) => {
  if (!isAuthenticated(req)) return res.status(401).json({ error: "Niet ingelogd" });
  res.set("Cache-Control", "no-store");
  res.json({ entries: adminAudit.list(req.query.limit) });
});
registerIngestHistoryRoutes(app, { requireAuth, sendView });
// Vectordatabases synchroniseren (docs/vectordatabases-synchroniseren.md).
app.use("/api/vector-sync", express.json({ limit: "4kb", strict: true }));
registerVectorSyncRoutes(app, { requireAuth, sendView });
app.get("/", (req, res) => {
  if (isAuthenticated(req)) return res.redirect(adminRedirectPath(req.path, startPage(currentAdmin(req))));
  res.redirect(adminRedirectPath(req.path, "/login"));
});

// ── Inrichtingsoverzicht ─────────────────────────────────────────
// Elke controle leest dezelfde bron als de pagina waar je het instelt.
const setupOverview = createSetupOverview({
  dataDir: DATA_DIR,
  checks: {
    naam: () => nameStore.read().source !== "default",
    masterprompt: () => promptStore.read().source !== "default",
    contact: () => { const org = manualStore.liveOrganization(); return Boolean(org.name && org.helpdeskEmail); },
    transparantie: () => { const org = manualStore.liveOrganization(); return Boolean(org.privacyEmail && org.policyUrl); },
    rondleiding: () => tourStore.readContent().source !== "default",
    // Opgeslagen in de app-editor, of het startscherm ingesteld met GOVCHAT_START_*.
    apps: () => fs.existsSync(path.join(DATA_DIR, "apps-customized.json"))
      || Object.keys(process.env).some(key => key.startsWith("GOVCHAT_START_") && String(process.env[key]).trim() !== ""),
    toegang: () => appAccessStore.read().source !== "default",
    beheerders: () => ADMIN_OIDC.enabled,
  },
});

const SETUP_STATES = { ingesteld: "Ingesteld", standaard: "Nog standaard", bewust: "Bewust standaard gelaten", onbekend: "Niet te bepalen" };

function setupBlock(admin) {
  const roles = admin ? admin.roles : ["beheer"];
  const overview = setupOverview.describe({ visible: (page) => canView(roles, pageArea(page)) });
  if (!overview.items.length) return "";
  const mayAccept = canEdit(roles, "beheer");
  const rows = overview.items.map(item => {
    const action = item.state === "standaard" && mayAccept
      ? `<button type="button" class="btn btn-secondary setup-accept" data-key="${item.key}" data-accept="true">Bewust zo laten</button>`
      : item.state === "bewust" && mayAccept && item.source === "admin"
        ? `<button type="button" class="btn btn-secondary setup-accept" data-key="${item.key}" data-accept="false">Toch weer aandacht geven</button>`
        : "";
    const who = item.state === "bewust" && item.acceptedBy ? ` <span class="muted">(${escapeHtml(item.acceptedBy)})</span>` : item.state === "bewust" && item.source === "environment" ? ` <span class="muted">(${overview.env})</span>` : "";
    return `<li class="setup-item setup-${item.state}"><span class="setup-state">${SETUP_STATES[item.state]}</span><div class="setup-text"><a href="${item.page}">${escapeHtml(item.label)}</a>${who}<p class="muted">${escapeHtml(item.hint)}</p></div>${action}</li>`;
  }).join("");
  const summary = overview.open
    ? `Nog ${overview.open} van de ${overview.total} onderdelen staan op de GovChat-standaard. Loop ze na voordat je organisatie live gaat.`
    : "Alles is ingesteld of bewust op de standaard gelaten.";
  return `<section class="overview-section setup" aria-labelledby="setup-title"><h2 id="setup-title">Inrichting</h2><div class="card"><p class="setup-summary">${summary}</p><ul class="setup-list">${rows}</ul><p class="muted setup-error" id="setupError" role="status" aria-live="polite"></p></div></section>`;
}

app.use("/api/admin/setup", express.json({ limit: "2kb", strict: true }));
app.get("/api/admin/setup", (req, res) => {
  const admin = currentAdmin(req);
  res.set("Cache-Control", "no-store");
  if (!admin) return res.status(401).json({ ok: false, error: { message: "Beheerderssessie vereist" } });
  res.json({ ok: true, ...setupOverview.describe({ visible: (page) => canView(admin.roles, pageArea(page)) }) });
});
app.put("/api/admin/setup/:key", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    setupOverview.setAccepted(String(req.params.key), req.body?.accepted ?? null, currentAdmin(req)?.name);
    res.json({ ok: true, ...setupOverview.describe() });
  } catch (error) {
    if (error.status === 400) return res.status(400).json({ ok: false, error: { message: error.message } });
    console.error(`[govchat-admin] Inrichting opslaan mislukt: ${error.message}`);
    res.status(503).json({ ok: false, error: { message: "De keuze kon niet worden opgeslagen" } });
  }
});

// Korte regel voor de tegel Beveiliging: mislukte aanmeldingen van het laatste etmaal.
function securityTileSummary() {
  const since = Date.now() - 24 * 3_600_000;
  const failed = adminAudit.all().filter(entry => (entry.event === "mislukte aanmelding" || entry.event === "toegang geweigerd") && Date.parse(entry.at) >= since).length;
  return failed ? `${failed} mislukte ${failed === 1 ? "aanmelding" : "aanmeldingen"} in 24 uur` : "Geen mislukte aanmeldingen in 24 uur";
}

function adminLoginSummary() {
  const passwordLogin = adminAccounts.effective().passwordLogin;
  if (ADMIN_OIDC.enabled) return passwordLogin ? "Eigen accounts, wachtwoord staat nog aan" : "Eigen accounts via de identiteitsprovider";
  return "Alleen het gedeelde wachtwoord";
}

app.get("/dashboard", requireAuth, (req, res) => {
  const helpData = readJSON("help-content.json");
  const appsData = readJSON("apps.json");
  const crawlerConfig = readCrawlerConfig();
  const orchestratorConfig = readOrchestratorConfig();
  const beleidskompasState = readBeleidskompasState();
  const helpSections = helpData?.sections?.length || 0;
  const appCount = appsData?.apps?.length || 0;
  const beleidskompasStepCount = Array.isArray(beleidskompasState?.live?.steps)
    ? beleidskompasState.live.steps.length
    : 0;
  const beleidskompasVersionCount = Array.isArray(beleidskompasState?.versions)
    ? beleidskompasState.versions.length
    : 0;
  const beleidskompasDocCount = Array.isArray(beleidskompasState?.documents)
    ? beleidskompasState.documents.length
    : 0;
  sendView(res, "dashboard.html", {
    helpSections: String(helpSections),
    appCount: String(appCount),
    crawlerSources: String(crawlerConfig?.sources?.filter((s) => s?.enabled !== false).length || 0),
    crawlerEnabled: crawlerConfig?.enabled ? "Actief" : "Uitgeschakeld",
    orchestratorImageCap: String(orchestratorConfig?.image_data_url_max_chars || ORCHESTRATOR_IMAGE_DATA_URL_MAX_CHARS_DEFAULT),
    helpTitle: escapeHtml(helpData?.title || "(niet ingesteld)"),
    appsTitle: escapeHtml(appsData?.title || "(niet ingesteld)"),
    appAccessSummary: (() => {
      try { const n = appAccessStore.read().restricted.length; return n ? `${n} ${n === 1 ? "app" : "apps"} afgeschermd` : "Alle apps voor iedereen"; }
      catch { return "Instellingen ongeldig"; }
    })(),
    adminLoginSummary: escapeHtml(adminLoginSummary()),
    securitySummary: escapeHtml(securityTileSummary()),
    setupBlock: setupBlock(currentAdmin(req)),
    beleidskompasVersionCount: String(beleidskompasVersionCount),
    beleidskompasStepCount: String(beleidskompasStepCount),
    beleidskompasDocCount: String(beleidskompasDocCount),
  });
});

app.get("/document-library", requireAuth, (req, res) => {
  if (req.path.endsWith("/")) return res.redirect("../document-library");
  res.set("Vary", "Cookie");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
  sendView(res, "document-library.html");
});

app.get("/crawler-editor", requireAuth, (req, res) => {
  sendView(res, "crawler-editor.html", {
    jsonData: seedJSON(readCrawlerConfig()),
    orchestratorData: seedJSON(readOrchestratorConfig()),
  });
});

app.get("/orchestrator-editor", requireAuth, (req, res) => {
  sendView(res, "orchestrator-editor.html", {
    orchestratorData: seedJSON(readOrchestratorConfig()),
  });
});

app.get("/help-editor", requireAuth, (req, res) => {
  res.set("Vary", "Cookie");
  res.set("X-Content-Type-Options", "nosniff");
  res.set("Content-Security-Policy", "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-src 'self' about:; img-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
  sendView(res, "help-editor.html");
});

// Only these editor assets are served; never expose views, defaults or private state.
app.get("/help-editor-assets/:asset", requireAuth, (req, res) => {
  if (!["editor.js", "editor.css"].includes(req.params.asset)) return res.sendStatus(404);
  res.set("Cache-Control", "private, no-store");
  res.set("Vary", "Cookie");
  res.set("X-Content-Type-Options", "nosniff");
  res.sendFile(path.join(__dirname, "views", "help-editor-assets", req.params.asset));
});

app.get("/apps-editor", requireAuth, (req, res) => {
  const data = readAppsConfig() || { title: "App Launcher", apps: [] };
  sendView(res, "apps-editor.html", {
    jsonData: seedJSON(data),
  });
});

registerTranscriptieAdminRoutes(app, { service: transcriptieService, requireAdmin: requireAuth, sendView });
registerVertalerAdminRoutes(app, { settings: vertalerSettings, service: vertalerService, requireAdmin: requireAuth, isAuthenticated, sendView,
  // De tegel volgt de schakelaar "Vertaler is beschikbaar" meteen.
  onChange: () => { const apps = readLauncherApps(); if (apps) publishFile("apps.json", apps); } });
registerDocumentOcrAdminRoutes(app, { settings: documentOcrSettings, isAuthenticated });
registerModelFallbackRoutes(app, { settings: modelFallbackSettings, isAuthenticated,
  catalog: createLitellmModelCatalog({ url: process.env.LITELLM_URL || "http://litellm:4000", key: process.env.LITELLM_API_KEY }) });
registerAnonimiserenAdminRoutes(app, { settings: anonimiserenSettings, service: anonimiserenService, requireAdmin: requireAuth, isAuthenticated, sendView,
  // The launcher reads the published apps.json: the tile follows the app switch at once.
  // The chat reads chat-mask.json for the switch "Persoonsgegevens verbergen".
  onChange: () => { const apps = readLauncherApps(); if (apps) publishFile("apps.json", apps); publishChatMask(); } });
registerAltTekstenAdminRoutes(app, { settings: altTekstenSettings, service: altTekstenService, requireAdmin: requireAuth, isAuthenticated, sendView,
  onChange: () => { const apps = readLauncherApps(); if (apps) publishFile("apps.json", apps); } });
// AVG-verzoeken: inzage en verwijdering van alle gegevens van één gebruiker.
// Zie docs/avg-verzoeken.md; welke plekken meetellen staat in lib/privacy-sources.js.
const imageJobsPrivacy = {
  privacyCount: userId => [...imageJobs.values()].filter(job => job.user_id === userId).length,
  privacyExport: userId => [...imageJobs.values()].filter(job => job.user_id === userId).map(job => ({ name: `${job.id}.json`, data: JSON.stringify(job, null, 2) })),
  privacyRemove: userId => {
    let removed = 0;
    for (const [jobId, job] of imageJobs.entries()) {
      if (job.user_id !== userId) continue;
      imageJobs.delete(jobId);
      const queued = imageJobQueue.indexOf(jobId);
      if (queued >= 0) imageJobQueue.splice(queued, 1);
      fs.rmSync(imageJobFilepath(jobId), { force: true });
      removed++;
    }
    return removed;
  },
};
registerPrivacyRoutes(app, {
  queue: createPrivacyQueue({ dir: process.env.GOVCHAT_PRIVACY_DIR || "" }),
  sources: createPrivacySources({
    versimpelaar: versimpelaarService,
    vertaler: vertalerService,
    anonimiseren: anonimiserenService,
    altTeksten: altTekstenService,
    transcriptie: transcriptieService,
    office: officeStore,
    datasets: datasetStore,
    rondleiding: tourProgressStore,
    afbeeldingen: imageJobsPrivacy,
  }),
  isAuthenticated,
  requireAdminPage: requireAuth,
  sendView,
  audit: entry => adminAudit.record({ method: "POST", route: "/avg-verzoeken", ...entry }),
  sessionOf: req => sessionCode(req.cookies?.session),
  actorOf: req => currentAdmin(req)?.name || "",
  mayUse: req => canEdit(currentAdmin(req)?.roles || [], "beheer"),
});
registerArchiefRoutes(app, {
  settings: archiefSettings,
  log: createVernietigingLog({ dir: process.env.GOVCHAT_ARCHIEF_DIR || "" }),
  isAuthenticated,
  requireAdminPage: requireAuth,
  sendView,
  requireUser: requireLiveLibreChatUser,
  // Het gesprek komt van LibreChat met het token van de medewerker: LibreChat bepaalt of het van hem of haar is.
  fetchLibreChat: (req, endpoint) => {
    const cookie = strategyCookie(req);
    return fetch(`${LIBRECHAT_INTERNAL_URL}${endpoint}`, {
      headers: { accept: "application/json", authorization: String(req.headers.authorization || ""), ...(cookie ? { cookie } : {}), "x-requested-with": "govchat-overlay-admin" },
      redirect: "error", signal: AbortSignal.timeout(15000),
    });
  },
  audit: (entry, req) => adminAudit.record({ method: "GET", route: "/archief", status: 200, session: sessionCode(req.cookies?.session), actor: currentAdmin(req)?.name || "", ip: req.ip, ...entry }),
  interval: () => {
    const value = Number(process.env.GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES || 60);
    return Number.isSafeInteger(value) && value > 0 ? value : 60;
  },
});
registerMetricsRoutes(app, { metrics, isAuthenticated });
registerSystemStatusRoutes(app, { status: createSystemStatus({ dataDir: DATA_DIR, version: readVersion, extraItems: () => [modelFallbackSettings.statusItem()] }), requireAdmin: requireAuth, isAuthenticated, sendView });
registerAnnouncementRoutes(app, { settings: announcementSettings, requireAdmin: requireAuth, isAuthenticated, sendView });
// Inzicht: tellingen uit de gesprekkendatabase, zonder gespreksinhoud (docs/inzicht-waardering.md).
const insightsSource = createInsightsSource();
const insightsSettings = createInsightsSettings({ dataDir: DATA_DIR });
// Feedbacksuggesties in de chat (docs/feedbacksuggesties.md): aan of uit staat bij Waardering.
const feedbackSuggestions = createFeedbackSuggestionPublisher({ settings: insightsSettings, publishDir: PUBLISH_DIR });
function publishFeedbackSuggestions() {
  try { feedbackSuggestions.publish(); }
  catch (error) { console.error(`[feedbacksuggesties] Publicatie mislukt: ${error.message}`); }
}
publishFeedbackSuggestions();
// Ook na een import van instellingen of een wijziging buiten deze pagina om.
setInterval(publishFeedbackSuggestions, 60 * 1000).unref();
registerFeedbackInsightsRoutes(app, {
  insights: createFeedbackInsights({ source: insightsSource, settings: insightsSettings, audit: adminAudit }),
  settings: insightsSettings, configured: insightsSource.configured, requireAdmin: requireAuth, isAuthenticated, sendView,
  onSettingsChange: publishFeedbackSuggestions,
});
// Gebruik en kosten per maand (docs/inzicht-gebruik.md); kosten met een aparte leessleutel voor LiteLLM.
const usageSpend = createLitellmSpend();
const usageInsights = createUsageInsights({ source: insightsSource, spend: usageSpend, settings: insightsSettings });
const usageQuality = createUsageQuality({ source: insightsSource, settings: insightsSettings, usage: usageInsights });
usageForSignals.quality = usageQuality;
usageForSignals.apps = appUsage;
usageForSignals.tools = toolCalls;
registerUsageInsightsRoutes(app, {
  insights: usageInsights, quality: usageQuality, appUsage, toolCalls,
  settings: insightsSettings, configured: insightsSource.configured, costsConfigured: usageSpend.configured,
  requireAdmin: requireAuth, isAuthenticated, sendView,
});
// Beveiliging: aanmeldingen, kaart, controle van instellingen en sessies (docs/beveiliging.md).
registerSecurityRoutes(app, {
  settings: securitySettings, audit: adminAudit, geo: securityGeo, geoLookup,
  visitLog: () => (visitLog ? visitLog.stats() : null), sessions: adminSessions,
  snapshot: Object.assign((req) => ({
    env: process.env,
    passwordLogin: adminAccounts.effective().passwordLogin,
    passwordLength: ADMIN_PASSWORD.length,
    oidc: ADMIN_OIDC.enabled,
    publicBaseUrl: PUBLIC_BASE_URL,
    requestHttps: requestIsHttps(req),
    trustedProxies: TRUSTED_PROXIES.configured,
    requestFromPrivate: isPrivateAddress(req.socket?.remoteAddress),
    forwardedHeaderSeen: Boolean(req.get("x-forwarded-for")),
    metricsEnabled: Boolean(metrics.values().enabled),
    backup: backupCheck(DATA_DIR, Date.now()),
    sessionTtlHours: Math.round(ADMIN_SESSION_TTL_MS / 3_600_000),
  }), { environmentOnly: () => ({
    trustedProxies: TRUSTED_PROXIES.configured,
    geoDatabase: geoLookup.status(),
    visitLogPort: visitLog ? VISIT_LOG_PORT : null,
  }) }),
  isAuthenticated, requireAdmin: requireAuth, sendView,
  errors: (since) => errorReferences.since(since), failedPerHour: () => alertSettings.values().failedLoginsPerHour,
});
// Signalering: signalen, sleutels, meldingen en SIEM (docs/signalering.md).
registerAlertRoutes(app, {
  settings: alertSettings, alerts, signals: currentSignals, secrets: secretAges,
  environmentOnly: () => ({
    smtp: { configured: SMTP.configured, host: SMTP.host, port: SMTP.port, secure: SMTP.secure, from: SMTP.from, user: Boolean(SMTP.user), problem: SMTP.problems[0] || "" },
    webhook: { configured: ALERT_WEBHOOK.configured, host: ALERT_WEBHOOK.host || "", secure: Boolean(ALERT_WEBHOOK.secure), problem: ALERT_WEBHOOK.problem || "" },
    siem: siem.status(),
    costKey: alertSpend.configured,
  }),
  actorOf: (req) => currentAdmin(req)?.name || "",
  isAuthenticated, requireAdmin: requireAuth, sendView,
});
registerDashboardRoutes(app, {
  store: dashboardStore, settings: dashboardSettings,
  // Tijdlijn boven het dashboard: per dag alleen totalen (fouten, aanroepen van hulpmiddelen, taken in apps).
  timeline: (dayKeys) => {
    const usage = insightsSettings.values();
    const errors = summarizeErrors(errorReferences.since(Date.parse(`${dayKeys[0]}T00:00:00Z`) - 86_400_000), { dayKeys });
    const tools = usage.usageEnabled ? toolCalls.summary({ dayKeys }) : null;
    const apps = usage.usageEnabled ? appUsage.summary({ dayKeys, minGroup: usage.minGroup }) : null;
    const perDay = (list, pick) => dayKeys.map((_, i) => list.reduce((sum, item) => sum + pick(item, i), 0));
    return {
      days: dayKeys, errors: errors.perDay, retentionDays: errorReferences.values().retentionDays, usageEnabled: Boolean(usage.usageEnabled),
      calls: tools ? perDay(tools.tools, (t, i) => t.series[i].ok + t.series[i].fail) : null,
      failedCalls: tools ? perDay(tools.tools, (t, i) => t.series[i].fail) : null,
      tasks: apps ? perDay(apps.apps.filter(a => a.series), (a, i) => a.series[i]) : null,
    };
  },
  adminOf: (req) => currentAdmin(req),
  actorOf: (req) => currentAdmin(req)?.name || "",
  isAuthenticated, requireAdmin: requireAuth, sendView,
});
registerErrorReferenceRoutes(app, { references: errorReferences, requireAdmin: requireAuth, isAuthenticated, requireUser: requireLiveLibreChatUser, sendView });

app.get("/beleidskompas-editor", requireAuth, (req, res) => {
  sendView(res, "beleidskompas-editor.html", {
    jsonData: seedJSON(readBeleidskompasState()),
  });
});

// ── Admin API endpoints (auth required) ────────────────────────────
app.post("/api/config/help-content", requireAuth, (req, res) => {
  res.status(410).json({ error: "Gebruik concept, preview en expliciete publicatie via /api/admin/manual" });
});

app.post("/api/config/apps", requireAuth, (req, res) => {
  try {
    const stored = normalizeLanding(sanitizeAppsConfig(req.body));
    writeJSON("apps.json", stored);
    markAppsCustomized({ dataDir: DATA_DIR, defaultsFile: APPS_DEFAULTS_FILE, stored });
    res.json({ ok: true, data: stored });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Back to the apps that ship with the release; later starts follow the
// defaults again until the editor is saved once more.
app.post("/api/config/apps/reset", requireAuth, (req, res) => {
  try {
    clearAppsCustomized({ dataDir: DATA_DIR });
    if (syncAppsDefaults({ dataDir: DATA_DIR, defaultsFile: APPS_DEFAULTS_FILE, env: process.env }) !== "defaults") {
      return res.status(500).json({ error: "De standaard-apps ontbreken in deze installatie." });
    }
    const data = readLauncherApps();
    publishFile("apps.json", data);
    res.json({ ok: true, data });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get("/api/beleidskompas/state", requireAuth, (req, res) => {
  const state = readBeleidskompasState();
  const workflow_manifest = readBeleidskompasWorkflowManifest();
  return res.json({ ok: true, state, workflow_manifest });
});

// ── Beleidskompas user feedback ──────────────────────────────────
//
// Deliberately anonymous: only the rating, an optional comment and the step
// the feedback is about. No user, e-mail or conversation id, so the feedback
// cannot be traced back to a person or a case.
function readBeleidskompasFeedback() {
  const stored = readPrivateJSON(BELEIDSKOMPAS_FEEDBACK_FILE);
  const items = stored && Array.isArray(stored.items) ? stored.items : [];
  return items;
}

// Feedback comes from a signed-in user on the Beleidskompas page. The user id is
// only used to limit how often one person can send; it is never stored.
const BELEIDSKOMPAS_FEEDBACK_PER_HOUR = 30;
const beleidskompasFeedbackSenders = new Map();
function requireBeleidskompasFeedbackUser(req, res, next) {
  const user = resolveUserFromVerifiedRefreshToken(req);
  if (!user || !/^[A-Za-z0-9_-]{1,128}$/.test(user.id)) {
    return res.status(401).json({ error: "Niet ingelogd" });
  }
  if (!sameOriginWrite(req)) {
    return res.status(403).json({ error: "Cross-origin verzoek geweigerd" });
  }
  const now = Date.now();
  for (const [id, times] of beleidskompasFeedbackSenders) {
    if (!times.some((time) => now - time < 3600000)) beleidskompasFeedbackSenders.delete(id);
  }
  const recent = (beleidskompasFeedbackSenders.get(user.id) || []).filter((time) => now - time < 3600000);
  if (recent.length >= BELEIDSKOMPAS_FEEDBACK_PER_HOUR) {
    return res.status(429).json({ error: "Te veel reacties in korte tijd. Probeer het later opnieuw." });
  }
  recent.push(now);
  beleidskompasFeedbackSenders.set(user.id, recent);
  return next();
}

app.post("/api/beleidskompas-feedback", requireBeleidskompasFeedbackUser, (req, res) => {
  const rating = String(req.body?.rating || "").trim().toLowerCase();
  if (rating !== "up" && rating !== "down") {
    return res.status(400).json({ error: 'Veld "rating" moet "up" of "down" zijn' });
  }
  const comment = String(req.body?.comment || "").trim().slice(0, 2000);
  const stepId = String(req.body?.step_id || "").trim().slice(0, 64);

  const items = readBeleidskompasFeedback();
  items.push({
    id: crypto.randomUUID(),
    rating,
    comment,
    step_id: stepId,
    created_at: new Date().toISOString(),
  });
  writePrivateJSON(BELEIDSKOMPAS_FEEDBACK_FILE, {
    items: items.slice(-BELEIDSKOMPAS_FEEDBACK_MAX),
  });
  return res.status(201).json({ ok: true });
});

app.get("/api/beleidskompas-feedback", requireAuth, (req, res) => {
  const items = readBeleidskompasFeedback();
  const up = items.filter((i) => i.rating === "up").length;
  return res.json({
    items: items.slice().reverse(),
    totals: { total: items.length, up, down: items.length - up },
  });
});

app.get("/api/beleidskompas/export", requireAuth, (req, res) => {
  const state = readBeleidskompasState();
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  return res.status(200).send(JSON.stringify(state, null, 2));
});

app.post("/api/beleidskompas/import", requireAuth, (req, res) => {
  try {
    const incoming = req.body && typeof req.body === "object" ? req.body : {};
    const current = readBeleidskompasState();
    const next = {
      ...current,
      ...(incoming.state && typeof incoming.state === "object" ? incoming.state : incoming),
    };
    const saved = writeBeleidskompasState(next);
    const workflow_manifest = syncBeleidskompasWorkflowFiles(saved);
    return res.json({ ok: true, state: saved, workflow_manifest });
  } catch (err) {
    return res.status(400).json({ error: String(err?.message || err) });
  }
});

app.post("/api/beleidskompas/draft", requireAuth, (req, res) => {
  try {
    const state = readBeleidskompasState();
    const flow = normalizeBeleidskompasFlow(req.body?.flow || req.body || state.draft);
    state.draft = flow;
    const saved = writeBeleidskompasState(state);
    const workflow_manifest = syncBeleidskompasWorkflowFiles(saved);
    return res.json({ ok: true, draft: saved.draft, workflow_manifest });
  } catch (err) {
    return res.status(400).json({ error: String(err?.message || err) });
  }
});

app.post("/api/beleidskompas/settings", requireAuth, (req, res) => {
  try {
    const state = readBeleidskompasState();
    const incoming = req.body && typeof req.body === "object" ? req.body : {};
    const nextSettings = {
      ...state.settings,
      ...incoming,
      retention_days: Math.max(1, Number.parseInt(String(incoming.retention_days ?? state.settings?.retention_days ?? 365), 10) || 365),
      enforce_source_citation: Boolean(
        Object.prototype.hasOwnProperty.call(incoming, "enforce_source_citation")
          ? incoming.enforce_source_citation
          : state.settings?.enforce_source_citation,
      ),
      require_human_validation: Boolean(
        Object.prototype.hasOwnProperty.call(incoming, "require_human_validation")
          ? incoming.require_human_validation
          : state.settings?.require_human_validation,
      ),
      default_model: String(incoming.default_model ?? state.settings?.default_model ?? "govchat-default").trim() || "govchat-default",
    };
    state.settings = nextSettings;
    const saved = writeBeleidskompasState(state);
    return res.json({ ok: true, settings: saved.settings });
  } catch (err) {
    return res.status(400).json({ error: String(err?.message || err) });
  }
});

app.post("/api/beleidskompas/publish", requireAuth, (req, res) => {
  try {
    const state = readBeleidskompasState();
    const flow = normalizeBeleidskompasFlow(req.body?.flow || state.draft || state.live);
    const note = String(req.body?.note || "").trim();
    const versionId = `v${Date.now()}`;
    const who = "System Administrator";
    const publishedAt = new Date().toISOString();

    for (const v of state.versions) v.is_live = false;
    const version = {
      id: versionId,
      published_at: publishedAt,
      published_by: who,
      note,
      is_live: true,
      snapshot: cloneJSON(flow),
    };
    state.versions.unshift(version);
    state.live_version_id = versionId;
    state.live = cloneJSON(flow);
    state.draft = cloneJSON(flow);

    const saved = writeBeleidskompasState(state);
    publishBeleidskompasLiveConfig(saved.live);
    const workflow_manifest = syncBeleidskompasWorkflowFiles(saved);
    return res.json({ ok: true, version, live: saved.live, workflow_manifest });
  } catch (err) {
    return res.status(400).json({ error: String(err?.message || err) });
  }
});

app.post("/api/beleidskompas/rollback/:versionId", requireAuth, (req, res) => {
  const versionId = String(req.params.versionId || "").trim();
  if (!versionId) return res.status(400).json({ error: "versionId ontbreekt" });

  const state = readBeleidskompasState();
  const target = state.versions.find((v) => String(v.id || "") === versionId);
  if (!target) return res.status(404).json({ error: "Versie niet gevonden" });

  state.live_version_id = versionId;
  state.live = normalizeBeleidskompasFlow(target.snapshot);
  state.draft = normalizeBeleidskompasFlow(target.snapshot);
  for (const v of state.versions) v.is_live = v.id === versionId;

  const saved = writeBeleidskompasState(state);
  publishBeleidskompasLiveConfig(saved.live);
  const workflow_manifest = syncBeleidskompasWorkflowFiles(saved);
  return res.json({ ok: true, live: saved.live, version_id: versionId, workflow_manifest });
});

app.get("/api/beleidskompas/workflows/status", requireAuth, (req, res) => {
  const state = readBeleidskompasState();
  const source = String(req.query?.source || "draft").trim().toLowerCase();
  const flow =
    source === "live"
      ? normalizeBeleidskompasFlow(state.live || state.draft || defaultBeleidskompasFlow())
      : normalizeBeleidskompasFlow(state.draft || state.live || defaultBeleidskompasFlow());
  const manifest = readBeleidskompasWorkflowManifest();
  const expectedStepCount = Array.isArray(flow.steps) ? flow.steps.length : 0;
  const mappedStepCount = Array.isArray(manifest?.steps) ? manifest.steps.length : 0;
  const stepMismatch = expectedStepCount !== mappedStepCount;

  return res.json({
    ok: true,
    n8n_base_url: BELEIDSKOMPAS_N8N_BASE_URL,
    step_count_expected: expectedStepCount,
    step_count_mapped: mappedStepCount,
    step_mismatch: stepMismatch,
    manifest: manifest || null,
  });
});

app.post("/api/beleidskompas/workflows/sync", requireAuth, (req, res) => {
  try {
    const state = readBeleidskompasState();
    const useLive = String(req.body?.source || "").trim().toLowerCase() === "live";
    const flow = useLive
      ? normalizeBeleidskompasFlow(state.live || defaultBeleidskompasFlow())
      : normalizeBeleidskompasFlow(state.draft || state.live || defaultBeleidskompasFlow());
    const manifest = syncBeleidskompasWorkflowFiles({ ...state, draft: flow });
    return res.json({ ok: true, source: useLive ? "live" : "draft", manifest });
  } catch (err) {
    return res.status(500).json({ error: String(err?.message || err) });
  }
});

app.get("/api/beleidskompas/documents", requireAuth, (req, res) => {
  const state = readBeleidskompasState();
  const docs = state.documents.map((d) => ({
    ...d,
    content_base64: undefined,
  }));
  return res.json({ ok: true, documents: docs });
});

app.post("/api/beleidskompas/documents", requireAuth, (req, res) => {
  try {
    const filename = String(req.body?.filename || "").trim();
    const mimeType = String(req.body?.mime_type || "application/octet-stream").trim();
    const contentBase64 = String(req.body?.content_base64 || "").trim();
    const tags = normalizeTags(req.body?.tags || []);
    if (!filename) return res.status(400).json({ error: "filename ontbreekt" });

    const bytes = contentBase64 ? Buffer.from(contentBase64, "base64") : Buffer.from("");
    let previewText = "Preview niet beschikbaar voor dit documenttype.";
    if (mimeType.startsWith("text/") || filename.toLowerCase().endsWith(".md") || filename.toLowerCase().endsWith(".txt")) {
      previewText = bytes.toString("utf-8").slice(0, 4000);
    }

    const state = readBeleidskompasState();
    const doc = {
      id: crypto.randomUUID(),
      filename,
      mime_type: mimeType,
      uploaded_at: new Date().toISOString(),
      size_bytes: bytes.length,
      tags,
      preview_text: previewText,
      content_base64: contentBase64,
    };
    state.documents.unshift(doc);
    const saved = writeBeleidskompasState(state);
    const workflow_manifest = syncBeleidskompasWorkflowFiles(saved);

    return res.status(201).json({ ok: true, document: { ...doc, content_base64: undefined }, workflow_manifest });
  } catch (err) {
    return res.status(400).json({ error: String(err?.message || err) });
  }
});

app.patch("/api/beleidskompas/documents/:docId", requireAuth, (req, res) => {
  const docId = String(req.params.docId || "").trim();
  if (!docId) return res.status(400).json({ error: "docId ontbreekt" });

  const state = readBeleidskompasState();
  const idx = state.documents.findIndex((d) => String(d.id || "") === docId);
  if (idx < 0) return res.status(404).json({ error: "Document niet gevonden" });

  const current = state.documents[idx];
  current.tags = normalizeTags(req.body?.tags || current.tags || []);
  current.filename = String(req.body?.filename || current.filename || "document").trim() || "document";
  state.documents[idx] = current;
  const saved = writeBeleidskompasState(state);
  const workflow_manifest = syncBeleidskompasWorkflowFiles(saved);
  return res.json({ ok: true, document: { ...current, content_base64: undefined }, workflow_manifest });
});

app.get("/api/beleidskompas/documents/:docId/preview", requireAuth, (req, res) => {
  const docId = String(req.params.docId || "").trim();
  if (!docId) return res.status(400).json({ error: "docId ontbreekt" });

  const state = readBeleidskompasState();
  const doc = state.documents.find((d) => String(d.id || "") === docId);
  if (!doc) return res.status(404).json({ error: "Document niet gevonden" });
  return res.json({ ok: true, preview_text: String(doc.preview_text || "") });
});

app.get("/api/beleidskompas/documents/:docId/download", requireAuth, (req, res) => {
  const docId = String(req.params.docId || "").trim();
  if (!docId) return res.status(400).json({ error: "docId ontbreekt" });

  const state = readBeleidskompasState();
  const doc = state.documents.find((d) => String(d.id || "") === docId);
  if (!doc) return res.status(404).json({ error: "Document niet gevonden" });

  const b64 = String(doc.content_base64 || "").trim();
  if (!b64) return res.status(404).json({ error: "Geen inhoud beschikbaar" });

  const bytes = Buffer.from(b64, "base64");
  res.setHeader("Content-Type", String(doc.mime_type || "application/octet-stream"));
  res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(String(doc.filename || "document"))}"`);
  return res.status(200).send(bytes);
});

app.delete("/api/beleidskompas/documents/:docId", requireAuth, (req, res) => {
  const docId = String(req.params.docId || "").trim();
  if (!docId) return res.status(400).json({ error: "docId ontbreekt" });

  const state = readBeleidskompasState();
  const before = state.documents.length;
  state.documents = state.documents.filter((d) => String(d.id || "") !== docId);
  if (state.documents.length === before) return res.status(404).json({ error: "Document niet gevonden" });
  const saved = writeBeleidskompasState(state);
  const workflow_manifest = syncBeleidskompasWorkflowFiles(saved);
  return res.json({ ok: true, removed: docId, workflow_manifest });
});

app.post("/api/beleidskompas/rag/query", requireAuth, (req, res) => {
  try {
    const state = readBeleidskompasState();
    const flow = normalizeBeleidskompasFlow(state.draft || state.live || defaultBeleidskompasFlow());
    const stepId = String(req.body?.step_id || "").trim();
    let step = Array.isArray(flow.steps) ? flow.steps.find((s) => String(s?.id || "") === stepId) : null;
    if (!step) step = Array.isArray(flow.steps) ? flow.steps[0] : null;
    if (!step) return res.status(400).json({ error: "Geen stappen geconfigureerd" });

    const result = selectBeleidskompasRagDocs({
      step,
      question: String(req.body?.question || ""),
      caseText: String(req.body?.case_text || ""),
      stepFields: req.body?.step_fields && typeof req.body.step_fields === "object" ? req.body.step_fields : {},
      documents: state.documents || [],
    });

    return res.json({
      ok: true,
      step_id: String(step.id || stepId),
      rag: result.rag,
      citations: result.docs.map((d, i) => ({
        rank: i + 1,
        id: d.id,
        filename: d.filename,
        score: Number(d.score.toFixed(4)),
        tags: d.tags,
        preview: d.preview,
      })),
      trace: {
        algorithm: result.rag.algorithm,
        top_k: result.rag.top_k,
        min_score: result.rag.min_score,
        tag_filter_mode: result.rag.tag_filter_mode,
        required_tags: result.rag.required_tags,
        matched_docs: result.docs.length,
      },
    });
  } catch (err) {
    return res.status(400).json({ error: String(err?.message || err) });
  }
});

registerCrawlerSuggestionsRoutes(app, { store: createCrawlerSuggestionsStore({ dataDir: DATA_DIR }), isAuthenticated });

app.get("/api/crawler/config", requireAuth, (req, res) => {
  res.json(readCrawlerConfig());
});

app.post("/api/crawler/config", requireAuth, (req, res) => {
  try {
    const next = validateCrawlerConfig(req.body || {});
    writeJSON("crawler-config.json", next);
    return res.json({ ok: true, config: next });
  } catch (err) {
    return res.status(400).json({ error: err.message || String(err) });
  }
});

app.get("/api/orchestrator/config", requireAuth, (req, res) => {
  res.json(readOrchestratorConfig());
});

// Omgevingsloket (DSO): de API-sleutel komt alleen uit de omgeving en verlaat deze service niet.
const omgevingsloket = createOmgevingsloketService();
// Beheerroutes: is er een sleutel ingesteld, en werkt de verbinding met de bron.
app.get("/api/orchestrator/omgevingsloket/status", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, status: omgevingsloket.status() });
});
app.post("/api/orchestrator/omgevingsloket/test", requireAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  // requireAuth weigert schrijfacties vanaf een andere site, dus die kan geen verzoek aan de bron laten doen.
  const check = await omgevingsloket.test();
  return res.json({ ok: true, check, status: omgevingsloket.status() });
});
// CBS StatLine: metadata lokaal, cijfers altijd live. De sync draait alleen als de tool aan staat.
const cbsStatline = createCbsStatlineService({
  dataDir: DATA_DIR,
  readSettings: () => readOrchestratorConfig().cbs_statline,
  isEnabled: () => { try { return readOrchestratorConfig().tools.cbs_statline === true; } catch { return false; } },
  log: (message) => console.warn(message),
});
cbsStatline.startScheduler({ timezone: () => readOrchestratorConfig().default_timezone });
// Beheerroutes: status van de tabellenlijst en de zoekindex, en een handmatige sync.
app.get("/api/orchestrator/cbs-statline/status", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, status: cbsStatline.status() });
});
app.post("/api/orchestrator/cbs-statline/sync", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  // requireAuth weigert schrijfacties van een andere site al.
  // De sync kan minuten duren (embeddings); het paneel vraagt de voortgang op via status.
  cbsStatline.sync().catch(() => {});
  return res.status(202).json({ ok: true, status: cbsStatline.status() });
});

// Externe koppelingen (Rechtspraak, KVK, Ruimtelijke plannen, KNMI, Erfgoed, TED). Sleutels komen alleen uit
// de omgeving; de beheerroutes tonen alleen of er een sleutel is en of de verbinding werkt.
const koppelingen = createKoppelingServices();
app.get("/api/orchestrator/koppelingen/status", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, status: Object.fromEntries(KOPPELING_TOOLS.map((name) => [name, koppelingen[name].status()])) });
});
app.post("/api/orchestrator/koppelingen/:bron/test", requireAuth, async (req, res) => {
  res.set("Cache-Control", "no-store");
  const name = req.params.bron;
  if (!KOPPELING_TOOLS.includes(name)) return res.status(404).json({ ok: false, error: "Onbekende koppeling" });
  // requireAuth weigert schrijfacties vanaf een andere site, dus die kan geen verzoek aan de bron laten doen.
  const check = await koppelingen[name].test();
  return res.json({ ok: true, check, status: koppelingen[name].status() });
});

app.post("/api/orchestrator/tools/:tool", createUtilityHandler({
  readConfig: readOrchestratorConfig,
  token: CRAWLER_INTERNAL_TOKEN,
  extractToken,
  omgevingsloket,
  cbsStatline,
  koppelingen,
}));

app.post("/api/orchestrator/config", requireAuth, (req, res) => {
  try {
    const current = readOrchestratorConfig();
    const next = validateOrchestratorConfig(req.body);
    // The legacy writer must not bypass the library policy mutation boundary.
    // Unrelated and unchanged feature saves retain their existing contract.
    protectLegacyLibraryChange(req, current, next, sessions.get(req.cookies.session), PUBLIC_BASE_URL);
    atomicWriteJSON(DATA_DIR, "orchestrator-config.json", next);
    try { publishOrchestratorConfig(); }
    catch { return res.status(503).json({ ok: false, error: "Orchestrator-policy kon niet worden gepubliceerd" }); }
    return res.json({ ok: true, config: next });
  } catch (err) {
    if (err instanceof require("./lib/document-library").LibraryError) return res.status(err.status).json({ ok: false, error: { code: err.code } });
    return res.status(400).json({ error: err.message || String(err) });
  }
});

app.get("/api/crawler/runs", requireAuth, (req, res) => {
  const limit = Math.max(1, Number.parseInt(String(req.query.limit || "50"), 10) || 50);
  const runs = readCrawlerRuns().slice(0, limit);
  res.json({ runs });
});

app.get("/api/crawler/websites", requireAuth, (req, res) => {
  const overview = buildCrawlerWebsiteOverview();
  const includePages = String(req.query.include_pages || "").trim().toLowerCase() === "true";
  if (!includePages) {
    overview.websites = overview.websites.map((website) => {
      const { pages, ...rest } = website;
      return rest;
    });
  }
  return res.json(overview);
});

app.get("/api/crawler/websites/:websiteId", requireAuth, (req, res) => {
  const websiteId = String(req.params.websiteId || "").trim();
  if (!websiteId) {
    return res.status(400).json({ error: "websiteId ontbreekt" });
  }
  const overview = buildCrawlerWebsiteOverview();
  const website = overview.websites.find((entry) => entry.website_id === websiteId);
  if (!website) {
    return res.status(404).json({ error: "Website niet gevonden" });
  }
  return res.json({ website });
});

app.delete("/api/crawler/websites/:websiteId", requireAuth, (req, res) => {
  const websiteId = String(req.params.websiteId || "").trim();
  if (!websiteId) {
    return res.status(400).json({ error: "websiteId ontbreekt" });
  }

  const before = buildCrawlerWebsiteOverview();
  const exists = before.websites.some((website) => website.website_id === websiteId);
  if (!exists) {
    return res.status(404).json({ error: "Website niet gevonden" });
  }

  const removal = removeWebsiteFromCrawlerRuns(websiteId);
  const after = buildCrawlerWebsiteOverview();
  return res.json({
    ok: true,
    removed: {
      website_id: websiteId,
      affected_runs: removal.affected_runs,
      removed_pages: removal.removed_pages,
    },
    totals: after.totals,
  });
});

app.post("/api/crawler/run", requireAuth, async (req, res) => {
  try {
    const result = await triggerCrawlerRun({
      trigger: "manual",
      requestedBy: "admin-ui",
    });
    res.status(202).json({ ok: true, run_id: result.run_id, n8n: result.response || null });
  } catch (err) {
    res.status(502).json({ error: String(err?.message || err || "Crawler run starten mislukt") });
  }
});

app.post("/api/crawler/run/:runId/cancel", requireAuth, (req, res) => {
  const runId = String(req.params.runId || "").trim();
  if (!runId) {
    return res.status(400).json({ error: "runId ontbreekt" });
  }

  const result = requestCrawlerRunCancel(runId, "admin-ui");
  if (result.notFound) {
    return res.status(404).json({ error: "Run niet gevonden" });
  }
  if (result.terminal) {
    return res.status(409).json({ error: "Run is al afgerond", run: result.run });
  }
  if (!result.ok) {
    return res.status(400).json({ error: "Annuleren mislukt" });
  }

  return res.json({ ok: true, run: result.run });
});

// ── Start ──────────────────────────────────────────────────────────
initDefaults();
try { manualStore.init(); } catch (error) { console.error(`[manual] Startup blocked: ${error.code || "MANUAL_UNAVAILABLE"}`); }
// Publish policy before accepting requests (publishAll refreshes it again after startup).
publishOrchestratorConfig();
publishAnnouncement();
// Een mededeling met een eindtijd verdwijnt ook uit het gepubliceerde bestand als niemand iets opslaat.
setInterval(publishAnnouncement, 60 * 1000).unref();
try { errorReferences.publish(); errorReferences.prune(); } catch (error) { console.error(`[referentiecodes] Publicatie mislukt: ${error.code || error.message}`); }
setInterval(() => { try { errorReferences.prune(); } catch { /* volgende keer opnieuw */ } }, 60 * 60 * 1000).unref();
loadPersistedImageJobs();
setInterval(cleanupImageJobs, 10 * 60 * 1000);
setImmediate(pumpImageJobs);

// Wait a bit for Open WebUI to finish its startup copy, then publish admin data
setTimeout(() => {
  publishAll();
  console.log(`[govchat-admin] Published config to ${PUBLISH_DIR}`);
}, 15000);

const server = http.createServer(app);

server.listen(PORT, "0.0.0.0", () => {
  console.log(`[govchat-admin] Running on http://0.0.0.0:${PORT}`);
  if (!ADMIN_LOGIN_ENABLED) {
    console.warn("[govchat-admin] Aanmelden staat uit: ADMIN_PASSWORD ontbreekt of is een bekende standaardwaarde. Stel GOVCHAT_ADMIN_PASSWORD in.");
  }
  console.log(`[govchat-admin] Data directory: ${DATA_DIR}`);
  console.log(`[govchat-admin] Publish directory: ${PUBLISH_DIR}`);
  if (IMAGE_JOBS_ENABLED) {
    console.log(`[govchat-admin] Image jobs enabled (concurrency=${IMAGE_JOBS_CONCURRENCY})`);
  } else {
    console.log("[govchat-admin] Image jobs disabled");
  }
  console.log(
    `[govchat-admin] Crawler webhook: ${CRAWLER_N8N_WEBHOOK_URL} (internal token configured=${Boolean(CRAWLER_INTERNAL_TOKEN)})`,
  );
  // Elke interne functie heeft een eigen token; er is geen terugval op een gedeeld token.
  const missingTokens = [
    ["CRAWLER_INTERNAL_TOKEN", CRAWLER_INTERNAL_TOKEN],
    ["CRAWLER_N8N_WEBHOOK_TOKEN", CRAWLER_N8N_WEBHOOK_TOKEN],
    ["VERSIMPELAAR_WEBHOOK_TOKEN", String(process.env.VERSIMPELAAR_WEBHOOK_TOKEN || "").trim()],
    ...(IMAGE_JOBS_ENABLED ? [["IMAGE_JOBS_WEBHOOK_TOKEN", IMAGE_JOBS_WEBHOOK_TOKEN]] : []),
  ].filter(([, value]) => !value).map(([name]) => name);
  if (missingTokens.length) {
    console.warn(
      `[govchat-admin] Niet ingesteld: ${missingTokens.join(", ")}. De bijbehorende functies weigeren tot elk een eigen token heeft (scripts/migrate-function-tokens.sh).`,
    );
  }
});
