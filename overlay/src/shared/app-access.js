// Which apps the signed-in user may open.
//
// The administrator can limit an app to certain groups (see the admin panel,
// "Toegang tot apps"). The published file only says which apps are limited;
// the server then tells this user which of those they may use. The server
// also refuses the app's own requests, so hiding here is for clarity only.

import { getLibreChatAuthToken } from "./librechat-api.js";

const PUBLIC_URL = "/govchat-overlay/app-access.json";
const API_URL = "/govchat-api/apps/access";

let pending = null;

export function createAccess(restricted, allowed) {
  const limited = new Set(restricted);
  const open = new Set(allowed);
  return {
    restricted: limited,
    canUse: (id) => !limited.has(id) || open.has(id),
    // Extra headers for a request of a limited app: the server asks for the
    // login token there, also on routes that otherwise go by the cookie.
    async headers(id) {
      if (!limited.has(id)) return {};
      try {
        return { Authorization: `Bearer ${await getLibreChatAuthToken(false)}` };
      } catch {
        return {};
      }
    },
    filter: (apps) => (Array.isArray(apps) ? apps.filter((app) => app && (!limited.has(app.id) || open.has(app.id))) : []),
  };
}

const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);

async function load(fetcher, getToken) {
  let restricted = [];
  try {
    const resp = await fetcher(PUBLIC_URL, { cache: "no-store" });
    if (resp.ok) restricted = strings((await resp.json())?.restricted);
  } catch {
    // Without the file nothing is limited (for example when the admin panel is not installed).
  }
  if (!restricted.length) return createAccess([], []);
  // From here on a failure hides the limited apps instead of showing them.
  try {
    const ask = async (force) =>
      fetcher(API_URL, { cache: "no-store", headers: { Accept: "application/json", Authorization: `Bearer ${await getToken(force)}` } });
    let resp = await ask(false);
    if (resp.status === 401) resp = await ask(true);
    if (!resp.ok) return createAccess(restricted, []);
    const data = await resp.json();
    // The server's own list counts; an answer without one leaves the apps hidden.
    if (!Array.isArray(data?.restricted) || !Array.isArray(data?.allowed)) return createAccess(restricted, []);
    return createAccess(strings(data.restricted), strings(data.allowed));
  } catch {
    return createAccess(restricted, []);
  }
}

// One answer per page load, shared by the launcher and the page itself.
export function loadAppAccess({ fetcher = (...args) => fetch(...args), getToken = getLibreChatAuthToken, fresh = false } = {}) {
  if (!pending || fresh) pending = load(fetcher, getToken);
  return pending;
}
