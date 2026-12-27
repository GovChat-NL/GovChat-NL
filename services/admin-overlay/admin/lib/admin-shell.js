"use strict";

/**
 * Gedeelde schil van het beheerpaneel: één navigatie voor alle pagina's.
 * De views bevatten alleen de markering `<!--admin-nav-->`; de server zet daar
 * de zijbalk neer. Zo blijft de navigatie op elke pagina gelijk en werkt ze
 * ook op pagina's met een strikte Content-Security-Policy (geen inline script).
 */

const NAV_MARKER = "<!--admin-nav-->";
const STYLESHEET = "admin.css";
// Koppelt labels aan invoervelden die de editors zonder for/id opbouwen (zie het bestand zelf).
const FORM_LABELS_SCRIPT = "form-labels.js";

const ICONS = {
  home: "m2.25 12 8.954-8.955a1.126 1.126 0 0 1 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75",
  chat: "M7.5 8.25h9m-9 3H12m-9.75 1.51c0 1.6 1.123 2.994 2.707 3.227 1.129.166 2.27.293 3.423.379.35.026.67.21.865.501L12 21l2.755-4.133a1.14 1.14 0 0 1 .865-.501 48.172 48.172 0 0 0 3.423-.379c1.584-.233 2.707-1.626 2.707-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z",
  grid: "M3.75 6A2.25 2.25 0 0 1 6 3.75h2.25A2.25 2.25 0 0 1 10.5 6v2.25a2.25 2.25 0 0 1-2.25 2.25H6a2.25 2.25 0 0 1-2.25-2.25V6ZM3.75 15.75A2.25 2.25 0 0 1 6 13.5h2.25a2.25 2.25 0 0 1 2.25 2.25V18a2.25 2.25 0 0 1-2.25 2.25H6A2.25 2.25 0 0 1 3.75 18v-2.25ZM13.5 6a2.25 2.25 0 0 1 2.25-2.25H18A2.25 2.25 0 0 1 20.25 6v2.25A2.25 2.25 0 0 1 18 10.5h-2.25a2.25 2.25 0 0 1-2.25-2.25V6ZM13.5 15.75a2.25 2.25 0 0 1 2.25-2.25H18a2.25 2.25 0 0 1 2.25 2.25V18A2.25 2.25 0 0 1 18 20.25h-2.25a2.25 2.25 0 0 1-2.25-2.25v-2.25Z",
  book: "M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25",
  folder: "M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z",
  globe: "M12 21a9.004 9.004 0 0 0 8.716-6.747M12 21a9.004 9.004 0 0 1-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 0 1 7.843 4.582M12 3a8.997 8.997 0 0 0-7.843 4.582m15.686 0A11.953 11.953 0 0 1 12 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0 1 21 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0 1 12 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 0 1 3 12c0-1.605.42-3.113 1.157-4.418",
  clock: "M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z",
  compass: "M12 3.75 21 8.25l-9 4.5-9-4.5 9-4.5Zm0 8.25 9-4.5M12 12l-9-4.5m0 4.5 9 4.5 9-4.5m-18 4.5 9 4.5 9-4.5",
  mic: "M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z",
  language: "m10.5 21 5.25-11.25L21 21m-9-3h7.5M3 5.621a48.474 48.474 0 0 1 6-.371m0 0c1.12 0 2.233.038 3.334.114M9 5.25V3m3.334 2.364C11.176 10.658 7.69 15.08 3 17.502m9.334-12.138c.896.061 1.785.147 2.666.257m-4.589 8.495a18.023 18.023 0 0 1-3.827-5.802",
  document: "M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z",
  tag: "M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3ZM6 6h.008v.008H6V6Z",
  eyeslash: "M3.98 8.223A10.477 10.477 0 0 0 1.934 12C3.226 16.338 7.244 19.5 12 19.5c.993 0 1.953-.138 2.863-.395M6.228 6.228A10.451 10.451 0 0 1 12 4.5c4.756 0 8.773 3.162 10.065 7.498a10.522 10.522 0 0 1-4.293 5.774M6.228 6.228 3 3m3.228 3.228 3.65 3.65m7.894 7.894L21 21m-3.228-3.228-3.65-3.65m0 0a3 3 0 1 0-4.243-4.243m4.242 4.242L9.88 9.88",
  megaphone: "M10.34 15.84c-.688-.06-1.386-.09-2.09-.09H7.5a4.5 4.5 0 1 1 0-9h.75c.704 0 1.402-.03 2.09-.09m0 9.18c.253.962.584 1.892.985 2.783.247.55.06 1.21-.463 1.511l-.657.38c-.551.318-1.26.117-1.527-.461a20.845 20.845 0 0 1-1.44-4.282m3.102.069a18.03 18.03 0 0 1-.59-4.59c0-1.586.205-3.124.59-4.59m0 9.18a23.848 23.848 0 0 1 8.835 2.535M10.34 6.66a23.847 23.847 0 0 0 8.835-2.535m0 0A23.74 23.74 0 0 0 18.795 3m.38 1.125a23.91 23.91 0 0 1 1.014 5.395m-1.014 8.855c-.118.38-.245.754-.38 1.125m.38-1.125a23.91 23.91 0 0 0 1.014-5.395m0-3.46c.495.413.811 1.035.811 1.73 0 .695-.316 1.317-.811 1.73m0-3.46a24.347 24.347 0 0 1 0 3.46",
  signal: "M9.348 14.652a3.75 3.75 0 0 1 0-5.304m5.304 0a3.75 3.75 0 0 1 0 5.304m-7.425 2.121a6.75 6.75 0 0 1 0-9.546m9.546 0a6.75 6.75 0 0 1 0 9.546M5.106 18.894c-3.808-3.807-3.808-9.98 0-13.788m13.788 0c3.808 3.807 3.808 9.98 0 13.788M12 12h.008v.008H12V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z",
  lock: "M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z",
  list: "M8.25 6.75h12M8.25 12h12m-12 5.25h12M3.75 6.75h.007v.008H3.75V6.75Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0ZM3.75 12h.007v.008H3.75V12Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm-.375 5.25h.007v.008H3.75v-.008Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z",
  map: "M9 6.75V15m6-6v8.25m.503 3.498 4.875-2.437c.381-.19.622-.58.622-1.006V4.82c0-.836-.88-1.38-1.628-1.006l-3.869 1.934c-.317.159-.69.159-1.006 0L9.503 3.252a1.125 1.125 0 0 0-1.006 0L3.622 5.689C3.24 5.88 3 6.27 3 6.695V19.18c0 .836.88 1.38 1.628 1.006l3.869-1.934c.317-.159.69-.159 1.006 0l4.994 2.497c.317.158.69.158 1.006 0Z",
  thumb: "M6.633 10.25c.806 0 1.533-.446 2.031-1.08a9.041 9.041 0 0 1 2.861-2.4c.723-.384 1.35-.956 1.653-1.715a4.498 4.498 0 0 0 .322-1.672V2.75a.75.75 0 0 1 .75-.75 2.25 2.25 0 0 1 2.25 2.25c0 1.152-.26 2.243-.723 3.218-.266.558.107 1.282.725 1.282m0 0h3.126c1.026 0 1.945.694 2.054 1.715.045.422.068.85.068 1.285a11.95 11.95 0 0 1-2.649 7.521c-.388.482-.987.729-1.605.729H13.48c-.483 0-.964-.078-1.423-.23l-3.114-1.04a4.501 4.501 0 0 0-1.423-.23H5.904m10.598-9.75H14.25M5.904 18.5c.083.205.173.405.27.602.197.4-.078.898-.523.898h-.908c-.889 0-1.713-.518-1.972-1.368a12 12 0 0 1-.521-3.507c0-1.553.295-3.036.831-4.398C3.387 9.953 4.167 9.5 5 9.5h1.053c.472 0 .745.556.5.96a8.958 8.958 0 0 0-1.302 4.665c0 1.194.232 2.333.654 3.375Z",
  chart: "M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z",
  search: "m21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z",
  shield: "M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z",
  bell: "M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0",
  alert: "M12 9v3.75m0-10.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.75c0 5.592 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.57-.598-3.75h-.152c-3.196 0-6.1-1.25-8.25-3.286Zm0 13.036h.008v.008H12v-.008Z",
  users: "M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z",
  database: "M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125",
  archive: "m20.25 7.5-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5m6 4.125h4.5M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z",
  lightbulb: "M12 18v-5.25m0 0a6.01 6.01 0 0 0 1.5-.189m-1.5.189a6.01 6.01 0 0 1-1.5-.189m3.75 7.478a12.06 12.06 0 0 1-4.5 0m3.75 2.383a14.406 14.406 0 0 1-3 0M14.25 18v-.192c0-.983.658-1.823 1.508-2.316a7.5 7.5 0 1 0-7.517 0c.85.493 1.509 1.333 1.509 2.316V18",
  logout: "M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15m3 0 3-3m0 0-3-3m3 3H9",
};

/** Eén bron voor de navigatie; het dashboard gebruikt dezelfde indeling. */
const NAV_GROUPS = [
  { label: null, items: [
    { page: "dashboard", label: "Overzicht", icon: "home" },
    { page: "mijn-dashboard", label: "Dashboard", icon: "chart" },
    { page: "maandrapport", label: "Maandrapport", icon: "document" },
    { page: "status", label: "Status", icon: "signal" },
  ] },
  { label: "Assistent", items: [
    { page: "orchestrator-editor", label: "Assistent en modellen", icon: "chat" },
    { page: "apps-editor", label: "Apps", icon: "grid" },
  ] },
  { label: "Voor gebruikers", items: [
    { page: "help-editor", label: "Handleiding", icon: "book" },
    { page: "tour-editor", label: "Rondleiding", icon: "map" },
    { page: "mededeling-editor", label: "Mededeling", icon: "megaphone" },
  ] },
  { label: "Kennis en bronnen", items: [
    { page: "document-library", label: "Documenten", icon: "folder" },
    { page: "crawler-editor", label: "Overheidscrawler", icon: "globe" },
    { page: "ingest-history", label: "Ingesthistorie", icon: "clock" },
    { page: "vector-sync", label: "Vectordatabases", icon: "database" },
    { page: "beleidskompas-editor", label: "Beleidskompas", icon: "compass" },
  ] },
  { label: "Toepassingen", items: [
    { page: "functionaliteiten", label: "Functionaliteiten", icon: "grid" },
    { page: "transcriptie-editor", label: "Transcriptie", icon: "mic" },
    { page: "vertaler-editor", label: "Vertaler", icon: "language" },
    { page: "anonimiseren-editor", label: "Anonimiseren", icon: "eyeslash" },
    { page: "alt-teksten-editor", label: "Alt-teksten", icon: "tag" },
    { page: "office-editor", label: "Office-documenten", icon: "document" },
  ] },
  { label: "Inzicht", items: [
    { page: "gebruik", label: "Gebruik", icon: "chart" },
    { page: "waardering", label: "Waardering", icon: "thumb" },
    { page: "feedback", label: "Feedback en ideeën", icon: "lightbulb" },
    { page: "foutmeldingen", label: "Foutmeldingen", icon: "search" },
  ] },
  { label: "Toegang en controle", items: [
    { page: "beveiliging", label: "Beveiliging", icon: "alert" },
    { page: "signalering", label: "Signalering", icon: "bell" },
    { page: "app-access-editor", label: "Toegang tot apps", icon: "lock" },
    { page: "avg-verzoeken", label: "AVG-verzoeken", icon: "shield" },
    { page: "archief", label: "Archief en bewaartermijnen", icon: "archive" },
    { page: "beheerders", label: "Beheerders en rollen", icon: "users" },
    { page: "audit", label: "Wijzigingslogboek", icon: "list" },
  ] },
];

function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="${ICONS[name]}"/></svg>`;
}

function link(item, activePage) {
  const current = item.page === activePage ? ' aria-current="page"' : "";
  return `<a href="${item.page}"${current}>${icon(item.icon)}<span>${item.label}</span></a>`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

/**
 * Zijbalk voor de pagina die bij `viewName` hoort (bijv. "dashboard.html").
 * `version` is de tekst uit lib/version.js; zonder versie blijft de regel weg.
 * `visible(page)` bepaalt welke pagina's de beheerder ziet (standaard alle);
 * `account` ({ name, roles }) toont wie er is aangemeld.
 */
function renderAdminNav(viewName = "", { version = "", visible = () => true, account = null } = {}) {
  const activePage = String(viewName).replace(/\.html$/, "");
  const groups = NAV_GROUPS.map(group => {
    const items = group.items.filter(item => visible(item.page));
    if (!items.length) return "";
    const heading = group.label ? `<p class="admin-nav-heading">${group.label}</p>` : "";
    return `<div class="admin-nav-group">${heading}${items.map(item => link(item, activePage)).join("")}</div>`;
  }).join("");
  const who = account && account.name
    ? `<p class="admin-nav-account"><span class="admin-nav-account-name">${escapeHtml(account.name)}</span>${account.roles && account.roles.length ? `<span class="admin-nav-account-roles">${escapeHtml(account.roles.join(", "))}</span>` : ""}</p>`
    : "";
  return [
    '<a class="admin-skip" href="#inhoud">Naar de inhoud</a>',
    '<aside class="admin-side">',
    '<a class="admin-brand" href="dashboard"><span class="admin-brand-mark" aria-hidden="true"></span><span>GovChat-<b>NL</b> <small>Admin</small></span></a>',
    '<input type="checkbox" id="admin-menu-toggle" class="admin-menu-toggle" aria-label="Menu tonen of verbergen">',
    '<label for="admin-menu-toggle" class="admin-menu-button" aria-hidden="true">Menu</label>',
    `<nav class="admin-nav" aria-label="Beheer">${groups}`,
    `<div class="admin-nav-group admin-nav-end">${who}<a href="logout">${icon("logout")}<span>Uitloggen</span></a>`,
    version ? `<p class="admin-nav-version">Versie ${escapeHtml(version)}</p>` : "",
    "</div>",
    "</nav>",
    "</aside>",
  ].join("");
}

// Tegels op het overzicht naar pagina's die de beheerder niet ziet, verdwijnen;
// een groep zonder tegels ook.
function hideOverviewTiles(html, visible) {
  return html.replace(/<section class="overview-section">[\s\S]*?<\/section>/g, (section) => {
    let had = 0, kept = 0;
    const next = section.replace(/<article class="tile">[\s\S]*?<\/article>/g, (tile) => {
      had++;
      const page = (tile.match(/<a href="([a-z-]+)"/) || [])[1];
      if (page && !visible(page)) return "";
      kept++;
      return tile;
    });
    return had && !kept ? "" : next;
  });
}

const READ_ONLY_NOTICE = '<p class="notice admin-readonly" role="note">Je kunt deze pagina bekijken, maar je rol geeft geen rechten om hier iets te wijzigen. Opslaan wordt geweigerd.</p>';

/**
 * Vervangt de markering in een view; views zonder markering blijven ongewijzigd.
 * Met `readOnly` komt bovenaan de inhoud een melding dat de pagina alleen te lezen is.
 */
function applyAdminShell(html, viewName, options = {}) {
  if (!html.includes(NAV_MARKER)) return html;
  const script = `<script src="admin-assets/${FORM_LABELS_SCRIPT}" defer></script>`;
  let out = html.replace(NAV_MARKER, () => renderAdminNav(viewName, options) + script);
  if (options.readOnly) {
    out = out.replace(/(<main\b[^>]*\bid="inhoud"[^>]*>)/, (match) => match + READ_ONLY_NOTICE);
  }
  // Zonder rolinformatie (oude aanroepen, tests) mag alles: dat was het gedrag met één wachtwoord.
  const editable = Array.isArray(options.editable) ? options.editable : ["algemeen", "teksten", "apps", "beheer"];
  const classes = ["admin", ...(options.readOnly ? ["admin-alleen-lezen"] : []), ...editable.map(area => `mag-${area}`)];
  out = out.replace(/<body class="admin"/, () => `<body class="${classes.join(" ")}"`);
  if (options.visible) out = hideOverviewTiles(out, options.visible);
  return out;
}

/** Alleen de vaste, niet-gevoelige bestanden van het paneel: het stijlbestand (ook nodig op de inlogpagina) en het labelscript. */
function registerAdminAssetRoutes(app, { directory }) {
  const path = require("node:path");
  const stylesheet = path.join(directory, STYLESHEET);
  app.get(`/admin-assets/${STYLESHEET}`, (req, res) => {
    res.set("Cache-Control", "no-cache");
    res.set("X-Content-Type-Options", "nosniff");
    res.type("text/css; charset=utf-8").sendFile(stylesheet);
  });
  const formLabels = path.join(directory, FORM_LABELS_SCRIPT);
  app.get(`/admin-assets/${FORM_LABELS_SCRIPT}`, (req, res) => {
    res.set("Cache-Control", "no-cache");
    res.set("X-Content-Type-Options", "nosniff");
    res.type("text/javascript; charset=utf-8").sendFile(formLabels);
  });
}

module.exports = { FORM_LABELS_SCRIPT, NAV_MARKER, NAV_GROUPS, renderAdminNav, applyAdminShell, registerAdminAssetRoutes };
