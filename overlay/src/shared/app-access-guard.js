// Loaded by the page of an app with ?app=<id>. When the administrator has
// limited the app to groups the user is not in, the page is covered with a
// short explanation. The server refuses the app's requests as well.

import { loadAppAccess } from "./app-access.js?v=20261216-1";

const appId = new URL(import.meta.url).searchParams.get("app") || "";
const CHAT_URL = "/c/new";

const STYLE = `
#gc-no-access { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center; padding: 1.5rem;
  background: #f8fafc; color: #0f172a; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
.dark #gc-no-access { background: #0f172a; color: #f1f5f9; }
#gc-no-access .gc-no-access-box { max-width: 30rem; text-align: center; }
#gc-no-access h1 { font-size: 1.35rem; font-weight: 700; margin: .75rem 0 .5rem; }
#gc-no-access p { font-size: .95rem; line-height: 1.6; margin: 0 0 1.25rem; color: #475569; }
.dark #gc-no-access p { color: #cbd5e1; }
#gc-no-access .gc-no-access-icon { font-size: 2.25rem; }
#gc-no-access a { display: inline-block; padding: .65rem 1.25rem; border-radius: 8px; background: #1d4ed8; color: #fff; font-weight: 600; font-size: .9rem; text-decoration: none; }
#gc-no-access a:focus-visible { outline: 3px solid #f59e0b; outline-offset: 3px; }
`;

export function showNoAccess(name) {
  if (document.getElementById("gc-no-access")) return;
  const style = document.createElement("style");
  style.textContent = STYLE;
  document.head.append(style);
  const panel = document.createElement("div");
  panel.id = "gc-no-access";
  panel.setAttribute("role", "alertdialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "gc-no-access-title");
  panel.setAttribute("aria-describedby", "gc-no-access-text");
  const box = document.createElement("div");
  box.className = "gc-no-access-box";
  const icon = document.createElement("div");
  icon.className = "gc-no-access-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = "🔒";
  const title = document.createElement("h1");
  title.id = "gc-no-access-title";
  title.textContent = name ? `Je hebt geen toegang tot ${name}` : "Je hebt geen toegang tot deze app";
  const text = document.createElement("p");
  text.id = "gc-no-access-text";
  text.textContent = "Deze app is alleen beschikbaar voor bepaalde groepen. Heb je hem nodig voor je werk? Vraag dan je beheerder om toegang.";
  const link = document.createElement("a");
  link.href = CHAT_URL;
  link.textContent = "Naar de chat";
  box.append(icon, title, text, link);
  panel.append(box);
  // Everything behind the panel is out of reach for keyboard and screen reader.
  for (const child of document.body.children) child.inert = true;
  document.body.append(panel);
  link.focus();
}

async function guard() {
  if (!appId) return;
  const access = await loadAppAccess();
  if (access.canUse(appId)) return;
  let name = "";
  try {
    const resp = await fetch("/govchat-overlay/apps.json", { cache: "no-store" });
    const apps = resp.ok ? await resp.json() : null;
    name = String((apps?.apps || []).find((app) => app && app.id === appId)?.name || "");
  } catch {
    // The general title is used.
  }
  const show = () => showNoAccess(name);
  if (document.body) show();
  else document.addEventListener("DOMContentLoaded", show, { once: true });
}

if (typeof document !== "undefined") guard();
