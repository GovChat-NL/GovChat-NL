// Start script of the start page (/start/). Users can type a question that
// opens in a new chat, begin with a document, pick one of the apps listed in
// apps.json under "landing", or continue with something they worked on recently.
// The overlay sends users here after they log in.

import { escapeHTML, escapeAttr } from "../../shared/html.js";
import { appIconHTML } from "./app-icons.js?v=20261217-1";
import { ASSISTANT_TOOLS, availableTools, toolIconHTML } from "./assistant-tools.js?v=20261218-1";
import { loadTourFeatures } from "../../shared/tour-features.js?v=20261217-1";
import { WHATS_NEW, parseTourConfig, parseProgress, whatsNewAvailable, whatsNewId } from "../../shared/tour-content.js?v=20261218-1";
import { initializeTour, scheduleTourAuto } from "../../shared/tour.js?v=20261218-1";
import { getLibreChatAuthToken } from "../../shared/librechat-api.js";
import { initializeManual, openHelpModal, scheduleManualAuto } from "../../shared/help.js?v=20261216-leren";
import { applyLibreChatTheme } from "../../shared/theme.js";
import { loadAppAccess } from "../../shared/app-access.js?v=20261216-1";
import "../../shared/announcement.js?v=20261216-1";
import { storeHandoff } from "../../shared/app-handoff.js?v=20261216-3";
import { chatDocumentText, storeDocumentHandoff } from "../../shared/document-handoff.js?v=20261215-1";

const APPS_URL = "/govchat-overlay/apps.json";
const CHAT_URL = "/c/new";
// A question goes to the chat in the address (LibreChat reads ?prompt= and
// sends it with submit=true). The whole address has to fit in one request
// line of the proxy, so a long text is refused here instead of cut off.
const MAX_PROMPT_URL_LENGTH = 6000;
const MAX_SUGGESTIONS = 6;
const RECENT_LIMIT = 5;
const SAVED_PROMPTS_LIMIT = 6;
// Apps that can read the text out of a document (PDF, Word, TXT or RTF).
// Each has the same upload endpoint; the chat borrows one of them.
const DOCUMENT_READERS = [
  { id: "versimpelaar", path: "/versimpelaar/", api: "/govchat-api/versimpelaar", label: "Versimpelen" },
  { id: "vertaler", path: "/vertaler/", api: "/govchat-api/vertaler", label: "Vertalen" },
];
const DOCUMENT_FORMATS = ["pdf", "docx", "doc", "txt", "rtf"];
const DOCUMENT_ERRORS = {
  413: "Het bestand is te groot of bevat te veel tekst.",
  415: "Dit bestandsformaat wordt niet ondersteund. Kies een PDF-, DOCX-, DOC-, TXT- of RTF-bestand.",
  422: "Er kon geen bruikbare tekst worden gelezen. Controleer of het document leesbaar en niet beveiligd is.",
  429: "Er staan te veel uitgelezen bestanden klaar. Verwijder een oude upload in de app of probeer het later opnieuw.",
};
// Topics a user follows. The list is the user's own and stays in this
// browser; a click asks the chat what is new about the topic.
const TOPICS_KEY = "gc-start-topics";
const MAX_TOPICS = 8;
const TOPIC_MAX = 60;
const TOPIC_PLACEHOLDER = "{onderwerp}";
const DEFAULT_TOPIC_PROMPT = "Wat is er de afgelopen weken nieuw over {onderwerp}? Zoek in het nieuws en in de raadsstukken en noem je bronnen.";
// Meetings of which the Transcriptie app has made an action list.
const ACTION_LISTS_LIMIT = 3;
const ACTION_LISTS_URL = "/govchat-api/transcriptie/sessions";
// Beleidskompas cases are LibreChat conversations too, but belong to its own page.
const BELEIDSKOMPAS_ENDPOINT = "govchat-beleidskompas";
// After a login LibreChat can only redirect to its own routes, so the way
// back to this page goes through the chat, which the overlay forwards here.
const LOGIN_URL = "/login?redirect_to=" + encodeURIComponent("/c/new?app=start");
// The app the overlay opens after login (see rememberRequestedScreen there).
const REQUESTED_SCREEN_KEY = "gc_requested_screen";
// The logo of the installation: LibreChat serves the one that BRANDING_MODE
// chose (GovChat-NL's own, the organisation's or LibreChat's).
const LOGO_URL = "/assets/logo.svg";
// "Wat is er nieuw" comes from the tour: the same items, texts and switch.
const TOUR_URL = "/govchat-overlay/tour.json";
const TOUR_PROGRESS_URL = "/govchat-api/tour-progress";
// Apps shown before "Alle apps": two rows of five, on a phone two rows of
// four (the stylesheet hides the rest until the button is pressed).
const APPS_FOLDED_FROM = 9;

applyLibreChatTheme();
start();

async function start() {
  const [loggedIn, apps] = await Promise.all([
    getLibreChatAuthToken(true).then(
      () => true,
      () => false,
    ),
    fetchJson(APPS_URL),
  ]);
  if (!loggedIn) {
    window.location.replace(LOGIN_URL);
    return;
  }
  const cfg = (apps && apps.landing) || {};
  // Apps limited to groups this user is not in get no tile.
  const all = (await loadAppAccess()).filter(apps?.apps);
  const ids = Array.isArray(cfg.apps) ? cfg.apps : [];
  // The apps on the start page, in the order of "landing".apps. Only links
  // to pages; the small apps that open as a window belong in the launcher.
  const tiles = ids
    .map((id) => all.find((a) => a && a.id === id))
    .filter((a) => a && a.target === "navigate" && a.url);

  // After a login the overlay passes along the conversation the user was in
  // (?chat=/c/<id>), so the chat tile takes them back into it.
  const chat = new URLSearchParams(window.location.search).get("chat");
  const chatUrl = isChatUrl(chat) ? chat : CHAT_URL;

  // When the start page is switched off, anyone who opens /start/ (from a
  // bookmark or by typing it) is redirected to the chat and does not see
  // the start page.
  if (!apps?.landing || cfg.enabled === false || ids.length === 0 || tiles.length === 0) {
    window.location.replace(chatUrl);
    return;
  }

  const helpData = await initializeManual({ auto: false });
  const chatApp = all.find((a) => a && a.target === "navigate" && isChatUrl(a.url));
  const targets = cfg.documents === true ? documentTargets(all) : [];
  render(cfg, tiles, chatUrl, helpData.enabled ? helpData : null, chatApp ? chatApp.id : "", targets);
  // The tour of this page goes first; while it is about to start, the manual does not open by itself.
  // At its end the user picks the apps that get a tour of their own.
  const tourApps = tiles.filter((a) => a.id !== (chatApp && chatApp.id)).map((a) => ({ id: a.id, name: a.name || "" }));
  const tourStarts = await initializeTour({ scope: { kind: "start", apps: tourApps } }).catch(() => false);
  if (tourStarts) scheduleTourAuto();
  else scheduleManualAuto();
  loadUser().then((user) => showUser(user, cfg.greeting !== false), () => {
    // Without the account the page still works: no name, initials "?".
  });
  loadAssistantInfo(cfg, all).then(renderAssistantInfo, () => {
    // Tools and news are extras, like recent work.
  });
  if (cfg.topics === true && chatApp) bindTopics(cfg.topicsPrompt, chatApp.id);
  // Saved prompts fill the question field, so they need it.
  if (cfg.savedPrompts === true && cfg.prompt !== false) {
    loadSavedPrompts().then(renderSavedPrompts, () => {
      // An extra, like recent work.
    });
  }
  if (cfg.actionLists === true) {
    loadActionLists(all).then(renderActionLists, () => {
      // An extra, like recent work.
    });
  }
  if (cfg.recent !== false) {
    loadRecent(all).then(renderRecent, () => {
      // Recent work is an extra; without it the rest of the page still works.
    });
  }
}

// "Goedemorgen", "Goedemiddag" or "Goedenavond", by the user's own clock.
function greetingFor(now = new Date()) {
  const hour = now.getHours();
  if (hour >= 5 && hour < 12) return "Goedemorgen";
  if (hour >= 12 && hour < 18) return "Goedemiddag";
  return "Goedenavond";
}

// The name to greet the user with: the first word of their name in
// LibreChat, or the whole name when that word is an initial ("J.M. de Vries").
// No name, or one that is an e-mail address, gives "".
function firstNameOf(user) {
  const name = String(user?.name || "").replace(/\s+/g, " ").trim();
  if (!name || name.includes("@")) return "";
  const first = name.split(" ")[0];
  const pick = first.length < 2 || first.includes(".") ? name : first;
  return pick.slice(0, 40);
}

// The signed-in user from LibreChat, read with their own session.
async function loadUser() {
  const user = await ownJson("/api/user");
  return user && typeof user === "object" ? user : null;
}

function initialsOf(name) {
  return String(name || "").trim().split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "?";
}

// Only a picture on https or on this site; anything else gets the initials.
function avatarUrl(user) {
  const url = String(user?.avatar || "");
  return /^(https:\/\/|\/(?!\/))/.test(url) ? url : "";
}

function showUser(user, greet) {
  const first = firstNameOf(user);
  const greeting = document.getElementById("gc-landing-greeting");
  if (greet && greeting && first) greeting.textContent = `${greetingFor()}, ${first}`;
  const name = String(user?.name || user?.username || "").trim().slice(0, 80);
  const email = String(user?.email || "").trim().slice(0, 120);
  const nameNode = document.getElementById("gc-landing-account-name");
  const emailNode = document.getElementById("gc-landing-account-email");
  if (nameNode) nameNode.textContent = name || "Mijn account";
  if (emailNode) emailNode.textContent = email;
  const avatar = document.getElementById("gc-landing-avatar");
  if (!avatar) return;
  // The initials are drawn by CSS, so they are no visible text that the
  // button's accessible name would have to contain (WCAG 2.5.3).
  avatar.dataset.initials = initialsOf(name || email);
  avatar.replaceChildren();
  const url = avatarUrl(user);
  if (url) {
    const img = document.createElement("img");
    img.alt = "";
    img.referrerPolicy = "no-referrer";
    img.addEventListener("error", () => avatar.replaceChildren(), { once: true });
    img.src = url;
    avatar.replaceChildren(img);
  }
}

// What the assistant can do and what is new, both for this user only: the
// tools that are on, and the tour's "Wat is er nieuw" items whose function is
// on and visible to them. Whether the user already saw an item comes from
// the tour's progress; the start page only reads it.
async function loadAssistantInfo(cfg, all) {
  const [features, tourData] = await Promise.all([
    loadTourFeatures().catch(() => null),
    fetchJson(TOUR_URL),
  ]);
  const tour = parseTourConfig(tourData);
  const tools = cfg.tools !== false ? availableTools(features) : [];
  let news = [];
  if (tour.whatsNew === true && tour.content) {
    const seen = new Set(parseProgress(await ownJson(TOUR_PROGRESS_URL)).seen);
    const apps = all.filter((a) => a && a.target === "navigate" && a.url);
    news = WHATS_NEW.filter((item) => whatsNewAvailable(item, features)).map((item) => {
      const text = tour.content.whatsNew?.items?.[item.id] || item;
      const app = item.requires?.app ? apps.find((a) => a.id === item.requires.app) : null;
      return { id: item.id, title: text.title, text: text.text, prompt: text.prompt || "", requires: item.requires || {}, app, unseen: !seen.has(whatsNewId(item)) };
    });
  }
  return { tools, news };
}

function assistantItemHTML(item, icon, canAsk) {
  const action = item.prompt && canAsk
    ? `<p class="gc-landing-example">“${escapeHTML(item.prompt)}”</p>
          <button type="button" class="gc-landing-try" data-example="${escapeAttr(item.prompt)}">Zet in het vraagveld</button>`
    : item.app ? `<a class="gc-landing-try" href="${escapeAttr(item.app.url)}">Open ${escapeHTML(item.app.name || "de app")}</a>` : "";
  return `
      <li class="gc-landing-info-item">
        ${icon}
        <div class="gc-landing-info-text">
          <p class="gc-landing-info-title">${escapeHTML(item.title)}${item.unseen ? ' <span class="gc-landing-badge">Nieuw</span>' : ""}</p>
          <p class="gc-landing-info-desc">${escapeHTML(item.text)}</p>
          ${action}
        </div>
      </li>`;
}

// The icon of a news item is that of what it is about: the app, or the tool
// the assistant got. That ties the changelog to what the user sees elsewhere.
function newsIconHTML(item) {
  if (item.app) return appIconHTML(item.app, "gc-landing-cl-icon");
  const need = item.requires || {};
  const tool = ASSISTANT_TOOLS.find((entry) => (need.tool && entry.requires.tool === need.tool) || (need.office && entry.requires.office === need.office));
  return toolIconHTML(tool || { icon: "document" }).replace('class="gc-landing-tool-icon"', 'class="gc-landing-tool-icon gc-landing-cl-icon"');
}

// One entry of the changelog: what changed, in one or two sentences, and
// one quiet way to try it. Like the "What's New" sheet of a phone.
function changelogItemHTML(item, canAsk) {
  const action = item.app
    ? `<a class="gc-landing-try" href="${escapeAttr(item.app.url)}">Open ${escapeHTML(item.app.name || "de app")}</a>`
    : item.prompt && canAsk ? `<button type="button" class="gc-landing-try" data-example="${escapeAttr(item.prompt)}">Probeer het</button>` : "";
  return `
          <li class="gc-landing-cl-item">
            ${newsIconHTML(item)}
            <div class="gc-landing-cl-text">
              <h4 class="gc-landing-cl-title">${escapeHTML(item.title)}</h4>
              <p class="gc-landing-cl-desc">${escapeHTML(item.text)}</p>
              ${action}
            </div>
          </li>`;
}

function changelogHTML(news, canAsk) {
  const unseen = news.filter((item) => item.unseen);
  const earlier = news.filter((item) => !item.unseen);
  const group = (title, items) => items.length ? `
        <section class="gc-landing-cl-group">
          ${title ? `<h3 class="gc-landing-cl-heading">${title}</h3>` : ""}
          <ul class="gc-landing-cl-list">${items.map((item) => changelogItemHTML(item, canAsk)).join("")}
          </ul>
        </section>` : "";
  const split = unseen.length && earlier.length;
  return group(split ? "Nieuw voor jou" : "", unseen) + group(split ? "Eerder verschenen" : "", earlier);
}

// "Wetten en regelingen, Word-documenten en 8 meer": a taste of
// what a closed panel holds, so it is clear whether opening it is worth it.
function previewOf(titles, shown = 2) {
  const list = titles.filter(Boolean);
  if (list.length <= shown) return list.length > 1 ? `${list.slice(0, -1).join(", ")} en ${list[list.length - 1]}` : list.join("");
  return `${list.slice(0, shown).join(", ")} en ${list.length - shown} meer`;
}

function renderAssistantInfo(info) {
  const canAsk = Boolean(document.getElementById("gc-landing-prompt"));
  const tools = document.getElementById("gc-landing-tools");
  if (tools && info.tools.length) {
    document.getElementById("gc-landing-tools-list").innerHTML = info.tools.map((tool) => assistantItemHTML(tool, toolIconHTML(tool), canAsk)).join("");
    document.getElementById("gc-landing-tools-count").textContent = previewOf(info.tools.map((tool) => tool.title));
    tools.hidden = false;
  }
  const news = document.getElementById("gc-landing-news");
  if (news && info.news.length) {
    const ordered = [...info.news.filter((item) => item.unseen), ...info.news.filter((item) => !item.unseen)];
    const sheet = document.getElementById("gc-landing-whatsnew");
    document.getElementById("gc-landing-whatsnew-body").innerHTML = changelogHTML(ordered, canAsk);
    const unseen = info.news.filter((item) => item.unseen).length;
    const preview = previewOf(ordered.map((item) => item.title));
    document.getElementById("gc-landing-news-count").innerHTML = unseen
      ? `<span class="gc-landing-news-unseen">${unseen} nieuw voor jou</span> · ${escapeHTML(preview)}`
      : escapeHTML(preview);
    news.hidden = false;
    const openSheet = (opener) => {
      if (typeof sheet.showModal === "function") sheet.showModal();
      else sheet.setAttribute("open", "");
      sheet.addEventListener("close", () => opener.focus({ preventScroll: true }), { once: true });
    };
    news.addEventListener("click", () => openSheet(news));
    sheet.querySelector(".gc-landing-sheet-close")?.addEventListener("click", () => sheet.close());
    // A click on the dimmed background closes the sheet, as on a phone.
    sheet.addEventListener("click", (event) => {
      if (event.target === sheet) sheet.close();
    });
    // Something the user has not seen yet gets a quiet pointer at the top.
    const pill = document.getElementById("gc-landing-news-pill");
    if (pill && unseen) {
      pill.querySelector("span").textContent = unseen === 1 ? `Nieuw: ${ordered[0].title}` : `${unseen} nieuwe functies`;
      pill.hidden = false;
      pill.addEventListener("click", () => openSheet(pill));
    }
  }
  document.querySelectorAll("[data-example]").forEach((button) => {
    button.addEventListener("click", () => {
      const prompt = document.getElementById("gc-landing-prompt");
      if (!prompt) return;
      button.closest("dialog")?.close();
      prompt.value = button.getAttribute("data-example");
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
      prompt.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "center" });
      prompt.focus({ preventScroll: true });
      prompt.setSelectionRange(prompt.value.length, prompt.value.length);
    });
  });
}

function reducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

// The address that opens a new chat with this question, or null when the
// text does not fit in an address.
function promptUrl(text) {
  const question = String(text || "").trim();
  if (!question) return "";
  const url = `${CHAT_URL}?prompt=${encodeURIComponent(question)}&submit=true`;
  return url.length > MAX_PROMPT_URL_LENGTH ? null : url;
}

function suggestionsOf(cfg) {
  const list = Array.isArray(cfg.suggestions) ? cfg.suggestions : [];
  return list.filter((text) => typeof text === "string" && text.trim()).map((text) => text.trim()).slice(0, MAX_SUGGESTIONS);
}

// What a user can do with a document from the start page: ask about it in
// the chat, or open it in an app that works with documents. Only apps that
// are offered count, and without one of them nothing can read the file.
function documentTargets(all) {
  const navigable = all.filter((a) => a && a.target === "navigate" && a.url);
  const readers = DOCUMENT_READERS
    .map((reader) => ({ ...reader, app: navigable.find((a) => pathOf(a.url) === reader.path) }))
    .filter((reader) => reader.app);
  if (readers.length === 0) return [];
  const chatApp = navigable.find((a) => isChatUrl(a.url));
  const chat = chatApp ? [{ id: "chat", api: readers[0].api, label: "Vraag erover in de chat", app: chatApp, temporary: true }] : [];
  return [...chat, ...readers.map((reader) => ({ ...reader, label: `${reader.label} in ${reader.app.name || reader.label}`, href: reader.path }))];
}

// Returns a message when the file cannot be used, otherwise "".
function documentProblem(file) {
  const extension = String(file?.name || "").split(".").pop().toLowerCase();
  if (!file || !DOCUMENT_FORMATS.includes(extension)) return "Kies een PDF-, DOCX-, DOC-, TXT- of RTF-bestand.";
  if (!file.size) return "Dit bestand is leeg. Kies een bestand met tekst.";
  return "";
}

// Has the app read the file and returns { id, text, filename }.
async function readDocument(api, file) {
  const token = await getLibreChatAuthToken(false);
  const resp = await fetch(`${api}/uploads`, {
    method: "POST", cache: "no-store", credentials: "include", body: file,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": file.type || "application/octet-stream", "X-Filename": encodeURIComponent(file.name) },
  });
  const data = await resp.json().catch(() => null);
  if (!resp.ok || !data || data.ok !== true || typeof data.upload?.text !== "string") {
    throw new Error(DOCUMENT_ERRORS[resp.status] || "Het bestand kon niet worden uitgelezen. Probeer het later opnieuw.");
  }
  return data.upload;
}

// The chat does not keep the uploaded text with the app that read it.
async function forgetDocument(api, id) {
  try {
    const token = await getLibreChatAuthToken(false);
    await fetch(`${api}/uploads/${encodeURIComponent(id)}`, { method: "DELETE", cache: "no-store", credentials: "include", keepalive: true, headers: { Authorization: `Bearer ${token}` } });
  } catch {
    // The app removes uploads by itself after a day.
  }
}

// Reads the file for this target, hands the text over and returns the
// address to open.
async function sendDocument(target, file) {
  const upload = await readDocument(target.api, file);
  const filename = upload.filename || file.name;
  if (target.id === "chat") {
    storeHandoff({ to: "chat", from: "start", text: chatDocumentText(filename, upload.text) });
    await forgetDocument(target.api, upload.id);
    return CHAT_URL;
  }
  storeDocumentHandoff(target.id, { text: upload.text, filename });
  return target.href;
}

// Plain single-line topics without doubles (ignoring capitals), at most eight.
function topicList(value) {
  const seen = new Set();
  return (Array.isArray(value) ? value : [])
    .filter((text) => typeof text === "string")
    .map((text) => text.replace(/\s+/g, " ").trim().slice(0, TOPIC_MAX).trim())
    .filter((text) => text && !seen.has(text.toLowerCase()) && seen.add(text.toLowerCase()))
    .slice(0, MAX_TOPICS);
}

function readTopics() {
  try {
    return topicList(JSON.parse(localStorage.getItem(TOPICS_KEY) || "[]"));
  } catch {
    return [];
  }
}

// Returns false when the browser does not keep the list.
function writeTopics(topics) {
  try {
    localStorage.setItem(TOPICS_KEY, JSON.stringify(topicList(topics)));
    return true;
  } catch {
    return false;
  }
}

// The question the chat gets for a topic. The administrator's text is used
// when it has a place for the topic, otherwise the default.
function topicPrompt(template, topic) {
  const text = typeof template === "string" && template.includes(TOPIC_PLACEHOLDER) ? template : DEFAULT_TOPIC_PROMPT;
  return text.split(TOPIC_PLACEHOLDER).join(topic);
}

// The block "Onderwerpen die je volgt": a link per topic that opens the
// chat with the question, a button to stop following, and a field to add one.
function bindTopics(template, chatAppId) {
  const list = document.getElementById("gc-landing-topics-list");
  const form = document.getElementById("gc-landing-topic-form");
  const input = document.getElementById("gc-landing-topic-input");
  const note = document.getElementById("gc-landing-topic-note");
  if (!list || !form || !input || !note) return;
  let topics = readTopics();
  const say = (message) => {
    note.textContent = message;
    note.hidden = !message;
  };
  const draw = () => {
    list.replaceChildren(...topics.map((topic) => {
      const item = document.createElement("li");
      const link = document.createElement("a");
      link.className = "gc-landing-topic";
      link.href = promptUrl(topicPrompt(template, topic)) || CHAT_URL;
      link.textContent = topic;
      link.title = `Vraag de chat wat er nieuw is over ${topic}`;
      link.addEventListener("click", () => {
        try {
          sessionStorage.setItem(REQUESTED_SCREEN_KEY, chatAppId);
        } catch {
          // Without storage the user simply sees the start page once more.
        }
      });
      const remove = document.createElement("button");
      remove.type = "button";
      remove.className = "gc-landing-topic-remove";
      remove.setAttribute("aria-label", `Stop met volgen van ${topic}`);
      remove.textContent = "×";
      remove.addEventListener("click", () => {
        topics = topics.filter((other) => other !== topic);
        writeTopics(topics);
        say("");
        draw();
        input.focus();
      });
      item.append(link, remove);
      return item;
    }));
    list.hidden = topics.length === 0;
    const full = topics.length >= MAX_TOPICS;
    form.hidden = full;
    if (full) say(`Je volgt het maximum van ${MAX_TOPICS} onderwerpen. Verwijder er een om een ander te volgen.`);
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const [topic] = topicList([input.value]);
    if (!topic) return;
    if (topics.some((other) => other.toLowerCase() === topic.toLowerCase())) {
      say("Dit onderwerp volg je al.");
      return;
    }
    topics = topicList([...topics, topic]);
    input.value = "";
    say(writeTopics(topics) ? "" : "Deze browser bewaart de lijst niet. Je onderwerpen verdwijnen als je de pagina sluit.");
    draw();
  });
  input.addEventListener("input", () => say(""));
  draw();
}

// The user's saved prompts from LibreChat's prompt library. Prompts that are
// shared with everyone come after the others (the user's own and the ones
// shared with them personally); the library's order, most used first, is
// kept within each group. A prompt without text is left out.
async function loadSavedPrompts() {
  const token = await getLibreChatAuthToken(false);
  const resp = await fetch("/api/prompts/groups?pageSize=30", { cache: "no-store", credentials: "include", headers: { Authorization: `Bearer ${token}` } });
  if (!resp.ok) return [];
  const data = await resp.json();
  const groups = (Array.isArray(data?.promptGroups) ? data.promptGroups : [])
    .map((group) => ({
      name: String(group?.name || "").trim(),
      oneliner: String(group?.oneliner || "").trim(),
      text: String(group?.productionPrompt?.prompt || "").trim(),
      shared: group?.isPublic === true,
    }))
    .filter((group) => group.name && group.text && promptUrl(group.text) !== null);
  return [...groups.filter((group) => !group.shared), ...groups.filter((group) => group.shared)].slice(0, SAVED_PROMPTS_LIMIT);
}

function savedPromptsHTML(items) {
  return items.map((item) => `
      <li><button type="button" class="gc-landing-saved-item" data-saved-prompt="${escapeAttr(item.text)}">
        <span class="gc-landing-saved-name">${escapeHTML(item.name)}</span>
        <span class="gc-landing-saved-desc">${escapeHTML(item.oneliner || item.text.replace(/\s+/g, " ").slice(0, 90))}</span>
      </button></li>`).join("");
}

// The first variable of a saved prompt ({{onderwerp}}), so that typing
// replaces it. Returns null when the prompt has none.
function firstVariable(text) {
  const match = /\{\{[^{}\n]+\}\}/.exec(String(text || ""));
  return match ? { start: match.index, end: match.index + match[0].length } : null;
}

function renderSavedPrompts(items) {
  const section = document.getElementById("gc-landing-saved");
  const list = document.getElementById("gc-landing-saved-list");
  const prompt = document.getElementById("gc-landing-prompt");
  if (!section || !list || !prompt || !Array.isArray(items) || items.length === 0) return;
  list.innerHTML = savedPromptsHTML(items);
  list.querySelectorAll("[data-saved-prompt]").forEach((button) => {
    button.addEventListener("click", () => {
      prompt.value = button.getAttribute("data-saved-prompt");
      // The field listens to "input" to grow with its text.
      prompt.dispatchEvent(new Event("input", { bubbles: true }));
      prompt.focus();
      const variable = firstVariable(prompt.value);
      if (variable) prompt.setSelectionRange(variable.start, variable.end);
      else prompt.setSelectionRange(prompt.value.length, prompt.value.length);
    });
  });
  section.hidden = false;
}

// "vandaag", "gisteren", the weekday within a week, otherwise the date.
function dayLabel(value, now = new Date()) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86400000);
  if (days <= 0) return "vandaag";
  if (days === 1) return "gisteren";
  if (days < 7) return date.toLocaleDateString("nl-NL", { weekday: "long" });
  const sameYear = date.getFullYear() === now.getFullYear();
  return date.toLocaleDateString("nl-NL", sameYear ? { day: "numeric", month: "long" } : { day: "numeric", month: "long", year: "numeric" });
}

function pathOf(url) {
  try {
    const parsed = new URL(url || "", window.location.origin);
    return parsed.origin === window.location.origin ? parsed.pathname : "";
  } catch {
    return "";
  }
}

// Where the user's own recent work comes from. Each source belongs to an
// app in apps.json and is skipped when that app is not offered.
const RECENT_SOURCES = [
  {
    match: (app) => isChatUrl(app.url),
    url: "/api/convos?limit=10",
    items: (data) => (Array.isArray(data?.conversations) ? data.conversations : [])
      .filter((c) => c && c.conversationId && c.endpoint !== BELEIDSKOMPAS_ENDPOINT)
      .map((c) => ({ title: c.title, when: c.updatedAt || c.createdAt, href: `/c/${encodeURIComponent(c.conversationId)}` })),
  },
  {
    match: (app) => pathOf(app.url) === "/versimpelaar/",
    url: "/govchat-api/versimpelaar/history",
    items: (data) => (Array.isArray(data?.history) ? data.history : [])
      .map((r) => ({ title: r.title, when: r.updatedAt || r.createdAt, href: `/versimpelaar/#open=${encodeURIComponent(r.id)}` })),
  },
  {
    match: (app) => pathOf(app.url) === "/vertaler/",
    url: "/govchat-api/vertaler/history",
    items: (data) => (Array.isArray(data?.history) ? data.history : [])
      .map((r) => ({ title: r.title, when: r.updatedAt || r.createdAt, href: `/vertaler/#open=${encodeURIComponent(r.id)}` })),
  },
  {
    match: (app) => pathOf(app.url) === "/transcriptie/",
    url: "/govchat-api/transcriptie/sessions",
    items: (data) => (Array.isArray(data?.sessions) ? data.sessions : [])
      .map((r) => ({ title: r.title, when: r.updatedAt || r.createdAt, href: `/transcriptie/#s=${encodeURIComponent(r.id)}` })),
  },
];

// One request per address, also when two blocks need the same list.
// Resolves to the answer, or null when the request fails or is refused.
const answers = new Map();
function ownJson(url) {
  if (!answers.has(url)) {
    answers.set(url, (async () => {
      try {
        const token = await getLibreChatAuthToken(false);
        const resp = await fetch(url, { cache: "no-store", credentials: "include", headers: { Authorization: `Bearer ${token}` } });
        return resp.ok ? await resp.json() : null;
      } catch {
        return null;
      }
    })());
  }
  return answers.get(url);
}

// The user's own meetings that have a finished action list, newest first.
// Only whether a list exists is read here; the list itself stays in the app.
async function loadActionLists(all) {
  const app = all.find((a) => a && a.target === "navigate" && a.url && pathOf(a.url) === "/transcriptie/");
  if (!app) return [];
  const data = await ownJson(ACTION_LISTS_URL);
  return (Array.isArray(data?.sessions) ? data.sessions : [])
    .filter((s) => s && /^[A-Za-z0-9_-]+$/.test(String(s.id || "")) && s.outputs?.actielijst === "done")
    .map((s) => ({ title: s.title, when: s.updatedAt || s.createdAt, href: `/transcriptie/#s=${s.id}&tab=actielijst`, app }))
    .filter((item) => item.when && !Number.isNaN(new Date(item.when).getTime()))
    .sort((a, b) => new Date(b.when) - new Date(a.when))
    .slice(0, ACTION_LISTS_LIMIT);
}

function renderActionLists(items) {
  const section = document.getElementById("gc-landing-actions");
  const list = document.getElementById("gc-landing-actions-list");
  if (!section || !list || !Array.isArray(items) || items.length === 0) return;
  list.innerHTML = recentHTML(items.map((item) => ({ ...item, app: { ...item.app, id: "actielijst", icon: "☑️", name: "Actielijst" } })));
  section.hidden = false;
}

// The newest items of the user's own work across the apps. A source that
// fails or is switched off simply contributes nothing.
async function loadRecent(all) {
  const navigable = all.filter((a) => a && a.target === "navigate" && a.url);
  const sources = RECENT_SOURCES.map((source) => ({ source, app: navigable.find(source.match) })).filter((entry) => entry.app);
  if (sources.length === 0) return [];
  const lists = await Promise.all(sources.map(async ({ source, app }) => {
    try {
      const data = await ownJson(source.url);
      if (!data) return [];
      return source.items(data)
        .filter((item) => item && item.when && !Number.isNaN(new Date(item.when).getTime()))
        .map((item) => ({ ...item, app }));
    } catch {
      return [];
    }
  }));
  return lists.flat().sort((a, b) => new Date(b.when) - new Date(a.when)).slice(0, RECENT_LIMIT);
}

function recentHTML(items, now = new Date()) {
  return items.map((item) => `
      <li><a class="gc-landing-recent-item" href="${escapeAttr(item.href)}">
        ${appIconHTML(item.app, "gc-landing-recent-icon")}
        <span class="gc-landing-recent-title">${escapeHTML(String(item.title || "").trim() || "Zonder titel")}</span>
        <span class="gc-landing-recent-meta">${escapeHTML(item.app.name || "App")} · ${escapeHTML(dayLabel(item.when, now))}</span>
      </a></li>`).join("");
}

function renderRecent(items) {
  const section = document.getElementById("gc-landing-recent");
  const list = document.getElementById("gc-landing-recent-list");
  if (!section || !list || !Array.isArray(items) || items.length === 0) return;
  list.innerHTML = recentHTML(items);
  section.hidden = false;
}

function isChatUrl(url) {
  try {
    const parsed = new URL(url || "", window.location.origin);
    return parsed.origin === window.location.origin && /^\/c(\/|$)/i.test(parsed.pathname);
  } catch {
    return false;
  }
}

// Columns of the small tiles on a wide screen: all in one row up to five,
// otherwise rows that are as full as possible (six as 3 + 3).
function columnsFor(count) {
  if (count <= 5) return Math.max(count, 1);
  if (count === 6) return 3;
  return count <= 8 ? 4 : 5;
}

function render(cfg, tiles, chatUrl, helpData, chatAppId, documentActions = []) {
  const ask = cfg.prompt !== false;
  const suggestions = ask ? suggestionsOf(cfg) : [];
  const cards = tiles
    .map((app) => {
      const href = isChatUrl(app.url) ? chatUrl : app.url;
      return `
      <a class="gc-landing-card" data-id="${escapeAttr(app.id)}" href="${escapeAttr(href)}">
        ${appIconHTML(app, "gc-landing-icon")}
        <span class="gc-landing-text">
          <span class="gc-landing-name">${escapeHTML(app.name || "App")}</span>
          <span class="gc-landing-desc">${escapeHTML(app.description || "")}</span>
        </span>
      </a>`;
    })
    .join("");

  document.body.innerHTML = `
    <main id="gc-landing">
      <div class="gc-landing-inner">
        <div class="gc-landing-topbar">
          <div class="gc-landing-account">
            <button type="button" id="gc-landing-account" aria-haspopup="menu" aria-expanded="false" aria-controls="gc-landing-account-menu" aria-label="Mijn account en instellingen"><span id="gc-landing-avatar" class="gc-landing-avatar" data-initials="?" aria-hidden="true"></span></button>
            <div id="gc-landing-account-menu" class="gc-landing-account-menu" role="menu" aria-labelledby="gc-landing-account" hidden>
              <div class="gc-landing-account-who"><span id="gc-landing-account-name">Mijn account</span><span id="gc-landing-account-email"></span></div>
              <button type="button" role="menuitem" data-account="settings"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>Instellingen</button>
              ${helpData ? `<button type="button" role="menuitem" data-account="help"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 0 1 4.8.9c0 1.7-2.4 2.2-2.4 3.6"/><path d="M12 17h.01"/></svg>Handleiding</button>` : ""}
              <a role="menuitem" data-account="chat" href="${escapeAttr(chatUrl)}"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>Naar de chat</a>
              <hr>
              <button type="button" role="menuitem" data-account="logout"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>Uitloggen</button>
            </div>
          </div>
        </div>
        <dialog id="gc-landing-settings" aria-labelledby="gc-landing-settings-title">
          <form method="dialog">
            <h2 id="gc-landing-settings-title">Instellingen</h2>
            <fieldset>
              <legend>Thema</legend>
              <label><input type="radio" name="gc-landing-theme" value="system"> Zoals mijn computer</label>
              <label><input type="radio" name="gc-landing-theme" value="light"> Licht</label>
              <label><input type="radio" name="gc-landing-theme" value="dark"> Donker</label>
            </fieldset>
            <p class="gc-landing-settings-note">Het thema geldt ook in de chat en de apps. Andere instellingen, zoals taal en spraak, vind je in de chat onder je naam.</p>
            <div class="gc-landing-settings-actions"><button type="submit">Klaar</button></div>
          </form>
        </dialog>
        <header class="gc-landing-hero">
          <span class="gc-landing-logo"><img src="${LOGO_URL}" alt="" width="60" height="60" decoding="async"></span>
          ${cfg.greeting !== false ? `<p class="gc-landing-greeting" id="gc-landing-greeting">${greetingFor()}</p>` : ""}
          <h1 id="gc-landing-title">${escapeHTML(cfg.title || "Welkom")}</h1>
          ${cfg.subtitle ? `<p class="gc-landing-subtitle">${escapeHTML(cfg.subtitle)}</p>` : ""}
          <button type="button" id="gc-landing-news-pill" class="gc-landing-news-pill" hidden><span></span><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6"/></svg></button>
        </header>
        ${ask ? `
        <form id="gc-landing-ask" action="${CHAT_URL}" method="get">
          <label class="gc-landing-sr" for="gc-landing-prompt">Je vraag voor de chat</label>
          <textarea id="gc-landing-prompt" name="prompt" rows="2" placeholder="Stel een vraag of geef een opdracht…" aria-describedby="gc-landing-ask-hint"></textarea>
          <input type="hidden" name="submit" value="true">
          <div class="gc-landing-ask-row">
            <span id="gc-landing-ask-hint">Enter verstuurt, Shift+Enter geeft een nieuwe regel</span>
            <button type="submit" id="gc-landing-send" aria-label="Versturen naar de chat">
              <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5m0 0-6 6m6-6 6 6"/></svg>
            </button>
          </div>
          <p id="gc-landing-ask-note" role="alert" hidden></p>
        </form>` : ""}
        ${suggestions.length ? `
        <ul class="gc-landing-suggestions" aria-label="Voorbeelden om mee te beginnen">${suggestions.map((text) => `
          <li><button type="button" data-suggestion="${escapeAttr(text)}">${escapeHTML(text.replace(/[\s:…]+$/, ""))}…</button></li>`).join("")}
        </ul>` : ""}
        ${documentActions.length ? `
        <section id="gc-landing-doc" aria-labelledby="gc-landing-doc-choose">
          <input type="file" id="gc-landing-doc-file" accept="${DOCUMENT_FORMATS.map((f) => `.${f}`).join(",")}" hidden>
          <div id="gc-landing-doc-start">
            <button type="button" id="gc-landing-doc-choose"><span aria-hidden="true">📄</span> Begin met een document</button>
            <span class="gc-landing-doc-hint">of sleep een bestand naar deze pagina · PDF, Word, TXT of RTF</span>
          </div>
          <div id="gc-landing-doc-chosen" hidden>
            <p class="gc-landing-doc-file"><span aria-hidden="true">📄</span> <span id="gc-landing-doc-name"></span>
              <button type="button" id="gc-landing-doc-clear" aria-label="Ander document kiezen">Wijzigen</button></p>
            <p class="gc-landing-doc-question" id="gc-landing-doc-question">Wat wil je met dit document doen?</p>
            <div class="gc-landing-doc-actions" role="group" aria-labelledby="gc-landing-doc-question">${documentActions.map((target) => `
              <button type="button" data-doc-target="${escapeAttr(target.id)}"><span aria-hidden="true">${escapeHTML(target.app.icon || "📦")}</span> ${escapeHTML(target.label)}</button>`).join("")}
            </div>
          </div>
          <p id="gc-landing-doc-status" role="status" aria-live="polite" hidden></p>
        </section>` : ""}
        ${ask || tiles.length > 10 ? `
        <div class="gc-landing-apps-head">
          ${ask ? `<h2 class="gc-landing-heading" id="gc-landing-apps-heading">Apps</h2>` : ""}
          ${tiles.length > 10 ? `<label class="gc-landing-sr" for="gc-landing-apps-search">Zoek een app</label><input type="search" id="gc-landing-apps-search" placeholder="Zoek een app" autocomplete="off" aria-controls="gc-landing-apps">` : ""}
        </div>` : ""}
        <div id="gc-landing-apps" class="gc-landing-grid${ask ? ` gc-landing-grid-compact gc-landing-cols-${columnsFor(tiles.length)}` : ""}${tiles.length >= APPS_FOLDED_FROM ? " gc-landing-grid-folded" : ""}${tiles.length > 10 ? " gc-landing-grid-many" : ""}">${cards}</div>
        ${tiles.length >= APPS_FOLDED_FROM ? `
        <div class="gc-landing-apps-more${tiles.length > 10 ? " gc-landing-apps-more-always" : ""}">
          <button type="button" id="gc-landing-apps-all" aria-expanded="false" aria-controls="gc-landing-apps">Alle apps tonen (${tiles.length})</button>
        </div>` : ""}
        <p id="gc-landing-apps-none" class="gc-landing-apps-none" role="status" hidden></p>
        ${ask && cfg.savedPrompts === true ? `
        <section id="gc-landing-saved" aria-labelledby="gc-landing-saved-heading" hidden>
          <h2 class="gc-landing-heading" id="gc-landing-saved-heading">Je opgeslagen opdrachten</h2>
          <ul id="gc-landing-saved-list"></ul>
        </section>` : ""}
        ${cfg.topics === true && chatAppId ? `
        <section id="gc-landing-topics" aria-labelledby="gc-landing-topics-heading">
          <h2 class="gc-landing-heading" id="gc-landing-topics-heading">Onderwerpen die je volgt</h2>
          <p class="gc-landing-topics-hint" id="gc-landing-topics-hint">Eén klik en de chat zoekt uit wat er nieuw is. Je lijst staat alleen in deze browser.</p>
          <ul id="gc-landing-topics-list" hidden></ul>
          <form id="gc-landing-topic-form">
            <label class="gc-landing-sr" for="gc-landing-topic-input">Onderwerp om te volgen</label>
            <input type="text" id="gc-landing-topic-input" maxlength="${TOPIC_MAX}" autocomplete="off" placeholder="Bijvoorbeeld woningbouw" aria-describedby="gc-landing-topics-hint">
            <button type="submit">Volgen</button>
          </form>
          <p id="gc-landing-topic-note" role="status" aria-live="polite" hidden></p>
        </section>` : ""}
        ${cfg.actionLists === true ? `
        <section id="gc-landing-actions" aria-labelledby="gc-landing-actions-heading" hidden>
          <h2 class="gc-landing-heading" id="gc-landing-actions-heading">Actielijsten uit je vergaderingen</h2>
          <ul id="gc-landing-actions-list"></ul>
        </section>` : ""}
        <section id="gc-landing-recent" aria-labelledby="gc-landing-recent-heading" hidden>
          <h2 class="gc-landing-heading" id="gc-landing-recent-heading">Verder waar je was</h2>
          <ul id="gc-landing-recent-list"></ul>
        </section>
        <div class="gc-landing-panels">
          <button type="button" id="gc-landing-news" class="gc-landing-panel gc-landing-panel-button" aria-haspopup="dialog" hidden><span class="gc-landing-panel-text"><span class="gc-landing-panel-title">Wat is er nieuw</span><span class="gc-landing-panel-count" id="gc-landing-news-count"></span></span><svg class="gc-landing-panel-chevron gc-landing-panel-chevron-side" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m9 6 6 6-6 6"/></svg></button>
          <details id="gc-landing-tools" class="gc-landing-panel" hidden>
            <summary><span class="gc-landing-panel-text"><span class="gc-landing-panel-title">Wat de assistent kan</span><span class="gc-landing-panel-count" id="gc-landing-tools-count"></span></span><svg class="gc-landing-panel-chevron" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="m6 9 6 6 6-6"/></svg></summary>
            <p class="gc-landing-panel-hint">Je hoeft niets te kiezen: stel je vraag in de chat en de assistent gebruikt het hulpmiddel dat past.${ask ? " Een voorbeeld zet je met één klik in het vraagveld." : ""}</p>
            <ul id="gc-landing-tools-list" class="gc-landing-info-list"></ul>
          </details>
        </div>
        <dialog id="gc-landing-whatsnew" class="gc-landing-sheet" aria-labelledby="gc-landing-whatsnew-title">
          <div class="gc-landing-sheet-head">
            <h2 id="gc-landing-whatsnew-title">Wat is er nieuw</h2>
            <button type="button" class="gc-landing-sheet-close" aria-label="Sluiten"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
          </div>
          <div class="gc-landing-sheet-body" id="gc-landing-whatsnew-body"></div>
          <form method="dialog" class="gc-landing-sheet-foot"><button type="submit">Doorgaan</button></form>
        </dialog>
        ${helpData ? `<p class="gc-landing-help">Twijfel je wat je nodig hebt? <button type="button" id="gc-landing-help-btn" data-gc-manual-entry>Bekijk de handleiding</button></p>` : ""}
      </div>
    </main>`;

  // The chat tile may lead to the login page first. LibreChat then lands on
  // the chat and the overlay would send the user back here; remembering the
  // choice makes the overlay leave them in the chat instead.
  document.querySelectorAll(".gc-landing-card").forEach((card) => {
    if (!isChatUrl(card.getAttribute("href"))) return;
    card.addEventListener("click", () => {
      try {
        sessionStorage.setItem(REQUESTED_SCREEN_KEY, card.getAttribute("data-id"));
      } catch {
        // Without storage the user simply sees the start page once more.
      }
    });
  });

  // Without a logo (LibreChat serves none, or it fails to load) the page
  // starts with the greeting.
  const logo = document.querySelector(".gc-landing-logo");
  logo?.querySelector("img")?.addEventListener("error", () => { logo.hidden = true; });

  document.getElementById("gc-landing-help-btn")?.addEventListener("click", () => {
    openHelpModal();
  });

  // "Alle apps": the folded apps appear in place, focus stays on the button.
  const allApps = document.getElementById("gc-landing-apps-all");
  allApps?.addEventListener("click", () => {
    const grid = document.getElementById("gc-landing-apps");
    const open = !grid.classList.contains("gc-landing-grid-open");
    grid.classList.toggle("gc-landing-grid-open", open);
    allApps.setAttribute("aria-expanded", String(open));
    allApps.textContent = open ? "Minder apps tonen" : `Alle apps tonen (${tiles.length})`;
  });

  // With many apps: type to find one. A search shows every app that fits.
  const search = document.getElementById("gc-landing-apps-search");
  search?.addEventListener("input", () => {
    const grid = document.getElementById("gc-landing-apps");
    const none = document.getElementById("gc-landing-apps-none");
    const query = search.value.trim().toLowerCase();
    let shown = 0;
    grid.querySelectorAll(".gc-landing-card").forEach((card) => {
      const fits = !query || card.textContent.toLowerCase().includes(query);
      card.classList.toggle("gc-landing-card-filtered", !fits);
      if (fits) shown += 1;
    });
    grid.classList.toggle("gc-landing-grid-searching", Boolean(query));
    document.querySelector(".gc-landing-apps-more")?.classList.toggle("gc-landing-apps-more-searching", Boolean(query));
    none.textContent = query && shown === 0 ? `Geen app gevonden voor "${search.value.trim()}".` : "";
    none.hidden = !(query && shown === 0);
  });

  bindAccount(chatAppId);

  const rememberChat = () => {
    if (!chatAppId) return;
    try {
      sessionStorage.setItem(REQUESTED_SCREEN_KEY, chatAppId);
    } catch {
      // Without storage the user simply sees the start page once more.
    }
  };
  const form = document.getElementById("gc-landing-ask");
  const prompt = document.getElementById("gc-landing-prompt");
  const error = document.getElementById("gc-landing-ask-note");
  if (form && prompt) {
    const grow = () => {
      prompt.style.height = "auto";
      prompt.style.height = `${Math.min(prompt.scrollHeight, 220)}px`;
    };
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const url = promptUrl(prompt.value);
      if (url === null) {
        if (error) {
          error.textContent = "Deze tekst is te lang om vanaf het startscherm te versturen. Open de chat en plak je tekst daar.";
          error.hidden = false;
        }
        return;
      }
      rememberChat();
      // An empty field opens a new chat. Only this page's own fixed
      // address is used here, never one taken from the query string.
      window.location.assign(url || CHAT_URL);
    });
    prompt.addEventListener("input", () => {
      grow();
      if (error) error.hidden = true;
    });
    // Enter sends, like in the chat; Shift+Enter starts a new line.
    prompt.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      form.requestSubmit();
    });
    document.querySelectorAll("[data-suggestion]").forEach((button) => {
      button.addEventListener("click", () => {
        prompt.value = `${button.getAttribute("data-suggestion")} `;
        grow();
        prompt.focus();
        prompt.setSelectionRange(prompt.value.length, prompt.value.length);
      });
    });
    // "/" jumps to the question field from anywhere on the page.
    document.addEventListener("keydown", (event) => {
      if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^(input|textarea|select)$/i.test(event.target?.tagName || "") || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      prompt.focus();
    });
  }

  if (documentActions.length) bindDocument(documentActions, rememberChat);

  // Typing can start right away where there is a keyboard; on a touch
  // screen focusing the field would open the on-screen keyboard over the page.
  const keyboard = typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const first = prompt ? (keyboard ? prompt : null) : document.querySelector(".gc-landing-card");
  if (first) first.focus();
}

// The account corner, like in the chat and the apps: the user's picture or
// initials, with settings (the theme), the manual, the chat and sign out.
function bindAccount(chatAppId) {
  const button = document.getElementById("gc-landing-account");
  const menu = document.getElementById("gc-landing-account-menu");
  const dialog = document.getElementById("gc-landing-settings");
  if (!button || !menu) return;
  const items = () => [...menu.querySelectorAll("[role=menuitem]")];
  const setOpen = (open, focusButton = false) => {
    menu.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
    if (open) items()[0]?.focus();
    else if (focusButton) button.focus();
  };
  button.addEventListener("click", () => setOpen(menu.hidden));
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !event.target.closest(".gc-landing-account")) setOpen(false);
  });
  menu.addEventListener("keydown", (event) => {
    const list = items();
    const index = list.indexOf(document.activeElement);
    if (event.key === "Escape") {
      event.stopPropagation();
      setOpen(false, true);
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      list[(index + (event.key === "ArrowDown" ? 1 : list.length - 1)) % list.length].focus();
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  });
  menu.addEventListener("click", async (event) => {
    const item = event.target.closest("[data-account]");
    if (!item) return;
    const action = item.getAttribute("data-account");
    if (action === "chat") {
      if (chatAppId) {
        try {
          sessionStorage.setItem(REQUESTED_SCREEN_KEY, chatAppId);
        } catch {
          // Without storage the user simply sees the start page once more.
        }
      }
      return;
    }
    setOpen(false);
    if (action === "help") openHelpModal();
    if (action === "settings" && dialog) {
      const theme = storedTheme();
      dialog.querySelectorAll('[name="gc-landing-theme"]').forEach((radio) => { radio.checked = radio.value === theme; });
      dialog.showModal();
    }
    if (action === "logout") {
      try {
        const token = await getLibreChatAuthToken(false);
        await fetch("/api/auth/logout", { method: "POST", cache: "no-store", credentials: "include", headers: { Authorization: `Bearer ${token}` } });
      } catch {
        // Go to the login page anyway.
      }
      window.location.assign("/login");
    }
  });
  dialog?.addEventListener("change", (event) => {
    if (event.target.name !== "gc-landing-theme") return;
    try {
      localStorage.setItem("color-theme", event.target.value);
    } catch {
      // The choice then holds for this page only.
    }
    applyLibreChatTheme();
  });
}

// LibreChat's own key for the theme, so the chat and the apps follow.
function storedTheme() {
  try {
    return localStorage.getItem("color-theme") || "system";
  } catch {
    return "system";
  }
}

// The document block: choose or drop a file, then pick what to do with it.
function bindDocument(targets, rememberChat) {
  const section = document.getElementById("gc-landing-doc");
  const input = document.getElementById("gc-landing-doc-file");
  const startRow = document.getElementById("gc-landing-doc-start");
  const chosen = document.getElementById("gc-landing-doc-chosen");
  const name = document.getElementById("gc-landing-doc-name");
  const status = document.getElementById("gc-landing-doc-status");
  if (!section || !input || !startRow || !chosen || !name || !status) return;
  const buttons = [...chosen.querySelectorAll("[data-doc-target]")];
  let file = null;
  let busy = false;
  const say = (message, problem = false) => {
    status.textContent = message;
    status.hidden = !message;
    status.classList.toggle("gc-landing-doc-problem", problem);
  };
  const show = () => {
    startRow.hidden = Boolean(file);
    chosen.hidden = !file;
    name.textContent = file ? file.name : "";
    buttons.forEach((button) => { button.disabled = busy; });
  };
  const choose = (picked) => {
    if (busy || !picked) return;
    const problem = documentProblem(picked);
    file = problem ? null : picked;
    say(problem, Boolean(problem));
    show();
    if (file && buttons[0]) buttons[0].focus();
  };
  document.getElementById("gc-landing-doc-choose")?.addEventListener("click", () => input.click());
  document.getElementById("gc-landing-doc-clear")?.addEventListener("click", () => {
    if (busy) return;
    file = null;
    say("");
    show();
    document.getElementById("gc-landing-doc-choose")?.focus();
  });
  input.addEventListener("change", () => {
    const picked = input.files && input.files[0];
    input.value = "";
    choose(picked);
  });
  buttons.forEach((button) => {
    button.addEventListener("click", async () => {
      const target = targets.find((t) => t.id === button.getAttribute("data-doc-target"));
      if (!target || !file || busy) return;
      busy = true;
      show();
      say("Bestand uploaden en tekst uitlezen… Dit kan even duren.");
      try {
        const url = await sendDocument(target, file);
        if (target.id === "chat") rememberChat();
        window.location.assign(url);
      } catch (error) {
        busy = false;
        show();
        say(error?.name === "QuotaExceededError" ? "De tekst is te groot om in deze browser door te geven. Open de app en kies het bestand daar." : error?.message || "Het bestand kon niet worden uitgelezen. Probeer het later opnieuw.", true);
      }
    });
  });
  // A file can be dropped anywhere on the page.
  const hasFiles = (event) => [...(event.dataTransfer?.types || [])].includes("Files");
  let depth = 0;
  document.addEventListener("dragenter", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth += 1;
    section.classList.add("gc-landing-doc-dragging");
  });
  document.addEventListener("dragover", (event) => { if (hasFiles(event)) event.preventDefault(); });
  document.addEventListener("dragleave", (event) => {
    if (!hasFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) section.classList.remove("gc-landing-doc-dragging");
  });
  document.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    depth = 0;
    section.classList.remove("gc-landing-doc-dragging");
    choose(event.dataTransfer.files[0]);
  });
}

async function fetchJson(url) {
  try {
    const resp = await fetch(url, { cache: "no-store" });
    return resp.ok ? await resp.json() : null;
  } catch {
    return null;
  }
}
