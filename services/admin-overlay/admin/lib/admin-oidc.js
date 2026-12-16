"use strict";

// Aanmelden bij GovChat Admin via OpenID Connect (authorization code flow met
// PKCE). Geen extra afhankelijkheid: ontdekken, code inwisselen en het
// ID-token controleren gebeurt met fetch en node:crypto.
//
// Alles wat per omgeving verschilt (uitgever, client, geheim, terugkeeradres)
// komt uit omgevingsvariabelen; zie docs/beheerders-en-rollen.md.

const crypto = require("node:crypto");

const DISCOVERY_TTL_MS = 60 * 60 * 1000;
const PENDING_TTL_MS = 10 * 60 * 1000;
const CLOCK_SKEW_S = 120;
const MAX_PENDING = 500;
const ALGORITHMS = {
  RS256: { hash: "sha256", padding: crypto.constants.RSA_PKCS1_PADDING },
  RS384: { hash: "sha384", padding: crypto.constants.RSA_PKCS1_PADDING },
  RS512: { hash: "sha512", padding: crypto.constants.RSA_PKCS1_PADDING },
  PS256: { hash: "sha256", padding: crypto.constants.RSA_PKCS1_PSS_PADDING },
  ES256: { hash: "sha256", dsaEncoding: "ieee-p1363" },
  ES384: { hash: "sha384", dsaEncoding: "ieee-p1363" },
};

function base64url(buffer) {
  return Buffer.from(buffer).toString("base64url");
}

function trimSlash(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function readClaim(claims, dotted) {
  let value = claims;
  for (const part of String(dotted || "").split(".").filter(Boolean)) {
    if (!value || typeof value !== "object") return undefined;
    value = value[part];
  }
  return value;
}

function oidcSettings(env = process.env) {
  const settings = {
    issuer: trimSlash(env.GOVCHAT_ADMIN_OIDC_ISSUER),
    clientId: String(env.GOVCHAT_ADMIN_OIDC_CLIENT_ID || "").trim(),
    clientSecret: String(env.GOVCHAT_ADMIN_OIDC_CLIENT_SECRET || "").trim(),
    redirectUri: String(env.GOVCHAT_ADMIN_OIDC_REDIRECT_URI || "").trim(),
    scope: String(env.GOVCHAT_ADMIN_OIDC_SCOPE || "").trim() || "openid profile email",
    groupsClaim: String(env.GOVCHAT_ADMIN_OIDC_GROUPS_CLAIM || "").trim() || "groups",
    nameClaim: String(env.GOVCHAT_ADMIN_OIDC_NAME_CLAIM || "").trim() || "name",
    buttonLabel: String(env.GOVCHAT_ADMIN_OIDC_BUTTON_LABEL || "").trim() || "Aanmelden met je organisatieaccount",
  };
  const problems = [];
  const any = settings.issuer || settings.clientId || settings.redirectUri;
  if (any) {
    if (!/^https:\/\//.test(settings.issuer) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/.test(settings.issuer)) problems.push("GOVCHAT_ADMIN_OIDC_ISSUER moet een https-adres zijn");
    if (!settings.clientId) problems.push("GOVCHAT_ADMIN_OIDC_CLIENT_ID ontbreekt");
    let redirect;
    try { redirect = new URL(settings.redirectUri); } catch { redirect = null; }
    if (!redirect || !["https:", "http:"].includes(redirect.protocol) || redirect.username || redirect.password || redirect.hash) {
      problems.push("GOVCHAT_ADMIN_OIDC_REDIRECT_URI moet een volledig adres zijn dat eindigt op /auth/callback");
    } else if (!redirect.pathname.endsWith("/auth/callback")) {
      problems.push("GOVCHAT_ADMIN_OIDC_REDIRECT_URI moet eindigen op /auth/callback");
    }
    if (!settings.scope.split(/\s+/).includes("openid")) problems.push("GOVCHAT_ADMIN_OIDC_SCOPE moet openid bevatten");
  }
  return { ...settings, enabled: Boolean(any) && problems.length === 0, problems };
}

function createOidcClient(settings, { fetchImpl = (...args) => fetch(...args), now = () => Date.now() } = {}) {
  let discovery = null, discoveredAt = 0;
  let jwks = null, jwksAt = 0;
  const pending = new Map();

  async function getJson(url, init) {
    const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(10_000), redirect: "error" });
    const text = await response.text();
    let body = null;
    try { body = JSON.parse(text); } catch { body = null; }
    if (!response.ok || !body || typeof body !== "object") {
      const reason = body && (body.error_description || body.error) ? `: ${String(body.error_description || body.error).slice(0, 200)}` : "";
      const error = new Error(`Identiteitsprovider antwoordde ${response.status}${reason}`);
      error.status = 502;
      throw error;
    }
    return body;
  }

  async function discover() {
    if (discovery && now() - discoveredAt < DISCOVERY_TTL_MS) return discovery;
    const body = await getJson(`${settings.issuer}/.well-known/openid-configuration`);
    if (trimSlash(body.issuer) !== settings.issuer) throw Object.assign(new Error("De uitgever in de configuratie van de identiteitsprovider wijkt af van GOVCHAT_ADMIN_OIDC_ISSUER"), { status: 502 });
    for (const key of ["authorization_endpoint", "token_endpoint", "jwks_uri"]) {
      if (typeof body[key] !== "string" || !/^https?:\/\//.test(body[key])) throw Object.assign(new Error(`De identiteitsprovider noemt geen geldig ${key}`), { status: 502 });
    }
    discovery = body; discoveredAt = now();
    return discovery;
  }

  async function keys(force = false) {
    if (!force && jwks && now() - jwksAt < DISCOVERY_TTL_MS) return jwks;
    const body = await getJson((await discover()).jwks_uri);
    jwks = Array.isArray(body.keys) ? body.keys : [];
    jwksAt = now();
    return jwks;
  }

  function prune() {
    const limit = now() - PENDING_TTL_MS;
    for (const [state, entry] of pending) if (entry.created < limit) pending.delete(state);
    while (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value);
  }

  // Begint een aanmelding. `state` moet de aanroeper ook in een cookie zetten,
  // zodat alleen deze browser de aanmelding kan afronden.
  async function start() {
    const config = await discover();
    prune();
    const state = base64url(crypto.randomBytes(24));
    const nonce = base64url(crypto.randomBytes(24));
    const verifier = base64url(crypto.randomBytes(48));
    const challenge = base64url(crypto.createHash("sha256").update(verifier).digest());
    pending.set(state, { nonce, verifier, created: now() });
    const url = new URL(config.authorization_endpoint);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("client_id", settings.clientId);
    url.searchParams.set("redirect_uri", settings.redirectUri);
    url.searchParams.set("scope", settings.scope);
    url.searchParams.set("state", state);
    url.searchParams.set("nonce", nonce);
    url.searchParams.set("code_challenge", challenge);
    url.searchParams.set("code_challenge_method", "S256");
    return { url: url.href, state };
  }

  async function verifyIdToken(token, nonce) {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) throw new Error("Ongeldig ID-token");
    let header, claims;
    try {
      header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
      claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    } catch { throw new Error("Ongeldig ID-token"); }
    const algorithm = ALGORITHMS[header.alg];
    if (!algorithm) throw new Error(`Ondertekening ${String(header.alg).slice(0, 10)} wordt niet ondersteund`);
    let candidates = (await keys()).filter(key => (!header.kid || key.kid === header.kid) && (!key.use || key.use === "sig"));
    if (!candidates.length) candidates = (await keys(true)).filter(key => (!header.kid || key.kid === header.kid) && (!key.use || key.use === "sig"));
    const signed = Buffer.from(`${parts[0]}.${parts[1]}`);
    const signature = Buffer.from(parts[2], "base64url");
    const valid = candidates.some(jwk => {
      try {
        const key = crypto.createPublicKey({ key: jwk, format: "jwk" });
        const options = { key };
        if (algorithm.padding !== undefined) options.padding = algorithm.padding;
        if (algorithm.padding === crypto.constants.RSA_PKCS1_PSS_PADDING) options.saltLength = crypto.constants.RSA_PSS_SALTLEN_DIGEST;
        if (algorithm.dsaEncoding) options.dsaEncoding = algorithm.dsaEncoding;
        return crypto.verify(algorithm.hash, signed, options, signature);
      } catch { return false; }
    });
    if (!valid) throw new Error("De handtekening van het ID-token klopt niet");
    const config = await discover();
    const seconds = Math.floor(now() / 1000);
    if (trimSlash(claims.iss) !== trimSlash(config.issuer)) throw new Error("Het ID-token komt van een andere uitgever");
    const audience = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audience.includes(settings.clientId)) throw new Error("Het ID-token is niet voor dit beheerpaneel bedoeld");
    if (audience.length > 1 && claims.azp !== settings.clientId) throw new Error("Het ID-token is niet voor dit beheerpaneel bedoeld");
    if (!Number.isFinite(claims.exp) || claims.exp + CLOCK_SKEW_S < seconds) throw new Error("Het ID-token is verlopen");
    if (Number.isFinite(claims.iat) && claims.iat - CLOCK_SKEW_S > seconds) throw new Error("Het ID-token is in de toekomst uitgegeven");
    if (claims.nonce !== nonce) throw new Error("Het ID-token hoort niet bij deze aanmelding");
    if (typeof claims.sub !== "string" || !claims.sub) throw new Error("Het ID-token mist een gebruiker");
    return claims;
  }

  // Rondt een aanmelding af: wisselt de code in en controleert het ID-token.
  async function finish({ state, code, cookieState }) {
    prune();
    // Een poging telt maar één keer, ook als hij wordt geweigerd.
    const entry = typeof state === "string" ? pending.get(state) : undefined;
    if (typeof state === "string") pending.delete(state);
    if (typeof state !== "string" || !state || state !== cookieState) throw Object.assign(new Error("Deze aanmelding is niet in deze browser begonnen. Probeer het opnieuw."), { status: 400 });
    if (!entry) throw Object.assign(new Error("De aanmelding is verlopen. Probeer het opnieuw."), { status: 400 });
    if (typeof code !== "string" || !code || code.length > 4096) throw Object.assign(new Error("De identiteitsprovider stuurde geen geldige code"), { status: 400 });
    const config = await discover();
    const form = new URLSearchParams({
      grant_type: "authorization_code", code, redirect_uri: settings.redirectUri,
      client_id: settings.clientId, code_verifier: entry.verifier,
    });
    const headers = { "content-type": "application/x-www-form-urlencoded", accept: "application/json" };
    const methods = Array.isArray(config.token_endpoint_auth_methods_supported) ? config.token_endpoint_auth_methods_supported : [];
    if (settings.clientSecret) {
      if (methods.length && !methods.includes("client_secret_post") && methods.includes("client_secret_basic")) {
        headers.authorization = "Basic " + Buffer.from(`${encodeURIComponent(settings.clientId)}:${encodeURIComponent(settings.clientSecret)}`).toString("base64");
      } else {
        form.set("client_secret", settings.clientSecret);
      }
    }
    const tokens = await getJson(config.token_endpoint, { method: "POST", headers, body: form.toString() });
    const claims = await verifyIdToken(tokens.id_token, entry.nonce);
    return identity(claims);
  }

  function identity(claims) {
    const raw = readClaim(claims, settings.groupsClaim);
    const groups = (Array.isArray(raw) ? raw : typeof raw === "string" ? [raw] : []).filter(item => typeof item === "string").slice(0, 500);
    // Entra ID zet bij meer dan 200 groepen een verwijzing in plaats van de groepen.
    const overage = Boolean(claims._claim_names && claims._claim_names[settings.groupsClaim]);
    const name = [readClaim(claims, settings.nameClaim), claims.name, claims.preferred_username, claims.email, claims.sub]
      .find(value => typeof value === "string" && value.trim());
    return { subject: claims.sub, name: String(name).trim().slice(0, 120), groups, overage };
  }

  return { start, finish, verifyIdToken, identity, discover };
}

module.exports = { createOidcClient, oidcSettings, readClaim };
