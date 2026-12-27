// Feedback en ideeën (docs/feedback-en-ideeen.md).
//
// Een formulier waarmee een gebruiker een idee voor een app of functie, een probleem,
// een compliment of iets anders naar de beheerders stuurt. Het staat los van de duimpjes
// onder een antwoord. In de chat staat er een knop in de kopregel; het appmenu heeft een
// regel "Mis je een app? Deel je idee" (zie overlay.js).
//
// De beheerder zet dit aan in GovChat Admin → Feedback en ideeën (of met .env). Staat het
// uit, dan doet dit bestand niets na het lezen van die instelling.
import { attachTooltip, chatHeader, headerActionHost, styleHeaderAction } from "./header-actions.js?v=20261209-header-controls";
import { librechatFetch } from "./librechat-api.js";

const SOURCE = "/govchat-overlay/feedback-form.json";
const APPS = "/govchat-overlay/apps.json";
const API = "/govchat-api/feedback";
const BUTTON_ID = "gc-feedback-btn";
const DIALOG_ID = "gc-feedback-dialog";
const LABEL = "Feedback en ideeën";
const REFRESH_MS = 5 * 60 * 1000;
const PART = /^[a-z0-9][a-z0-9-]{0,39}$/;
const MIN_TEXT = 10;

export const TYPES = Object.freeze([
  { id: "idee", label: "Idee voor een app of functie", hint: "Wat zou je werk makkelijker maken?", placeholder: "Bijvoorbeeld: een app die een vergaderverslag omzet in een actielijst. Voor wie is het en wat levert het op?" },
  { id: "probleem", label: "Er werkt iets niet goed", hint: "Iets doet niet wat je verwacht.", placeholder: "Wat deed je, wat verwachtte je en wat gebeurde er?" },
  { id: "compliment", label: "Compliment", hint: "Iets wat goed werkt.", placeholder: "Wat werkt er goed voor jou?" },
  { id: "anders", label: "Iets anders", hint: "Een vraag of opmerking.", placeholder: "Waar gaat het over?" },
]);
// De server stuurt een code mee; de tekst voor de gebruiker staat hier.
const ERRORS = Object.freeze({
  TOO_SHORT: `Schrijf minstens ${MIN_TEXT} tekens, zodat de beheerders begrijpen wat je bedoelt.`,
  TOO_LONG: "Je bericht is te lang. Maak het korter en probeer het opnieuw.",
  TOO_MANY: "Je hebt vandaag al het maximum aantal berichten gestuurd. Probeer het morgen opnieuw.",
  DISABLED: "Feedback sturen staat op dit moment uit.",
  UNAUTHORIZED: "Je bent niet meer ingelogd. Log opnieuw in en probeer het nog eens.",
  RATE_LIMITED: "Het is nu te druk. Probeer het over een minuut opnieuw.",
});
const FALLBACK_ERROR = "Versturen is niet gelukt. Probeer het later opnieuw.";

let settings = { enabled: false };
let button = null, scheduled = false, observing = false;
let parts = null;

// De browser vertrouwt het bestand niet blind: alleen een bekende vorm telt.
export function validSettings(data) {
  if (!data || typeof data !== "object" || data.version !== 1 || data.enabled !== true) return { enabled: false };
  const maxLength = Number.isInteger(data.maxLength) && data.maxLength >= 100 && data.maxLength <= 10000 ? data.maxLength : 2000;
  const intro = typeof data.intro === "string" && data.intro.length <= 300 ? data.intro.trim() : "";
  return { enabled: true, allowContact: data.allowContact === true, intro, maxLength };
}

/** Het onderdeel dat bij de pagina hoort: de chat, een app met een eigen scherm, of algemeen. */
export function partFromPath(pathname) {
  const path = String(pathname || "");
  if (path === "/c" || path.startsWith("/c/")) return "chat";
  const match = /^\/([a-z0-9][a-z0-9-]{0,39})\/?$/.exec(path);
  return match && match[1] !== "start" ? match[1] : "algemeen";
}

/** De keuzelijst "Waar gaat het over?": algemeen, de chat en de apps uit het appmenu. */
export function partOptions(apps) {
  const options = [{ id: "algemeen", label: "Algemeen of weet ik niet" }, { id: "chat", label: "De chat" }];
  for (const app of Array.isArray(apps) ? apps : []) {
    if (!app || typeof app.id !== "string" || !PART.test(app.id) || typeof app.name !== "string" || !app.name.trim()) continue;
    if (app.id === "start" || options.some(option => option.id === app.id)) continue;
    options.push({ id: app.id, label: app.name.trim().slice(0, 60) });
  }
  return options;
}

export function feedbackFormEnabled() { return settings.enabled === true; }

function element(name, className, text) {
  const node = document.createElement(name);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function ensureStyles() {
  if (document.querySelector("link[data-gc-feedback-form-css]")) return;
  const css = document.createElement("link");
  css.rel = "stylesheet"; css.href = new URL("./feedback-form.css?v=20261227-1", import.meta.url).href;
  css.setAttribute("data-gc-feedback-form-css", "");
  document.head.append(css);
}

function icon() {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  for (const [name, value] of Object.entries({ viewBox: "0 0 24 24", width: "20", height: "20", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false" })) svg.setAttribute(name, value);
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", "M8.625 9.75a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375m-13.5 3.01c0 1.6 1.123 2.994 2.707 3.227 1.087.16 2.185.283 3.293.369V21l4.184-4.183a1.14 1.14 0 0 1 .778-.332 48.294 48.294 0 0 0 5.83-.498c1.585-.233 2.708-1.626 2.708-3.228V6.741c0-1.602-1.123-2.995-2.707-3.228A48.394 48.394 0 0 0 12 3c-2.392 0-4.744.175-7.043.513C3.373 3.746 2.25 5.14 2.25 6.741v6.018Z");
  svg.append(path);
  return svg;
}

async function loadParts() {
  if (parts) return parts;
  try {
    const response = await fetch(APPS, { cache: "no-store" });
    parts = partOptions(response.ok ? (await response.json())?.apps : []);
  } catch { return partOptions([]); }
  return parts;
}

function thanks(dialog, contact) {
  const body = dialog.querySelector(".gc-feedback-form__body");
  body.textContent = "";
  const message = element("div", "gc-feedback-form__thanks");
  message.setAttribute("role", "status");
  message.append(
    element("p", "gc-feedback-form__thanks-title", "Bedankt, je bericht is verstuurd."),
    element("p", "", contact
      ? "De beheerders lezen het en nemen contact met je op als ze een vraag hebben."
      : "De beheerders lezen het. Je krijgt geen persoonlijk antwoord, omdat je bericht zonder naam is verstuurd."),
  );
  const actions = element("div", "gc-feedback-form__actions");
  const close = element("button", "gc-feedback-form__primary", "Sluiten");
  close.type = "button";
  close.addEventListener("click", () => dialog.close());
  actions.append(close);
  body.append(message, actions);
  close.focus();
}

function build(dialog, { type, options }) {
  const form = element("form", "gc-feedback-form__body");
  form.noValidate = true;

  if (settings.intro) form.append(element("p", "gc-feedback-form__intro", settings.intro));

  const kinds = element("fieldset", "gc-feedback-form__kinds");
  kinds.append(element("legend", "gc-feedback-form__label", "Waar gaat je bericht over?"));
  for (const kind of TYPES) {
    const id = `gc-feedback-type-${kind.id}`;
    const label = element("label", "gc-feedback-form__kind");
    label.htmlFor = id;
    const radio = element("input");
    radio.type = "radio"; radio.name = "type"; radio.value = kind.id; radio.id = id; radio.checked = kind.id === type;
    const words = element("span", "gc-feedback-form__kind-text");
    words.append(element("span", "gc-feedback-form__kind-name", kind.label), element("span", "gc-feedback-form__kind-hint", kind.hint));
    label.append(radio, words);
    kinds.append(label);
  }

  const partLabel = element("label", "gc-feedback-form__label", "Over welk onderdeel?");
  partLabel.htmlFor = "gc-feedback-part";
  const part = element("select", "gc-feedback-form__field");
  part.id = "gc-feedback-part";
  const here = partFromPath(window.location.pathname);
  for (const option of options) {
    const node = element("option", "", option.label);
    node.value = option.id; node.selected = option.id === here;
    part.append(node);
  }

  const textLabel = element("label", "gc-feedback-form__label", "Je bericht");
  textLabel.htmlFor = "gc-feedback-text";
  const text = element("textarea", "gc-feedback-form__field");
  text.id = "gc-feedback-text"; text.rows = 6; text.maxLength = settings.maxLength; text.required = true;
  text.setAttribute("aria-describedby", "gc-feedback-privacy gc-feedback-count");
  const count = element("p", "gc-feedback-form__count", `0 / ${settings.maxLength}`);
  count.id = "gc-feedback-count";
  const privacy = element("p", "gc-feedback-form__note", "Zet geen persoonsgegevens of vertrouwelijke informatie in je bericht. Je gesprek wordt niet meegestuurd.");
  privacy.id = "gc-feedback-privacy";
  const selected = () => TYPES.find(kind => kind.id === form.elements.type.value) || TYPES[0];
  const refresh = () => { text.placeholder = selected().placeholder; count.textContent = `${text.value.length} / ${settings.maxLength}`; };
  kinds.addEventListener("change", refresh);
  text.addEventListener("input", refresh);

  let contact = null;
  const contactBox = element("label", "gc-feedback-form__contact");
  if (settings.allowContact) {
    contact = element("input");
    contact.type = "checkbox"; contact.id = "gc-feedback-contact";
    contactBox.htmlFor = contact.id;
    contactBox.append(contact, element("span", "", "Beheerders mogen contact met mij opnemen over dit bericht. Alleen dan worden mijn naam en e-mailadres erbij bewaard."));
  }

  const error = element("p", "gc-feedback-form__error");
  error.setAttribute("role", "alert"); error.hidden = true;

  const actions = element("div", "gc-feedback-form__actions");
  const send = element("button", "gc-feedback-form__primary", "Versturen");
  send.type = "submit";
  const cancel = element("button", "gc-feedback-form__secondary", "Annuleren");
  cancel.type = "button";
  cancel.addEventListener("click", () => dialog.close());
  actions.append(send, cancel);

  form.append(kinds, partLabel, part, textLabel, text, count, privacy);
  if (contact) form.append(contactBox);
  form.append(error, actions);
  refresh();
  // Een melding over het bericht verdwijnt zodra de gebruiker verder typt.
  text.addEventListener("input", () => { error.hidden = true; });

  form.addEventListener("submit", async event => {
    event.preventDefault();
    const fail = message => { error.textContent = message; error.hidden = false; };
    error.hidden = true;
    if (text.value.trim().length < MIN_TEXT) { fail(ERRORS.TOO_SHORT); text.focus(); return; }
    send.disabled = true; send.textContent = "Bezig met versturen…";
    try {
      const response = await librechatFetch(API, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: selected().id, part: part.value, text: text.value, ...(contact ? { contact: contact.checked } : {}) }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true) {
        const code = result?.error?.code || (response.status === 401 ? "UNAUTHORIZED" : "");
        fail(ERRORS[code] || FALLBACK_ERROR);
        return;
      }
      thanks(dialog, result.contact === true);
    } catch { fail(FALLBACK_ERROR); }
    finally { send.disabled = false; send.textContent = "Versturen"; }
  });
  return form;
}

/** Opent het formulier; `type` kiest alvast een soort (bijvoorbeeld "idee" vanuit het appmenu). */
export async function openFeedbackForm({ type = "idee" } = {}) {
  if (!settings.enabled || document.getElementById(DIALOG_ID)) return false;
  ensureStyles();
  const options = await loadParts();
  if (document.getElementById(DIALOG_ID)) return false;
  const opener = document.activeElement;
  const dialog = element("dialog", "gc-feedback-form");
  dialog.id = DIALOG_ID;
  dialog.setAttribute("aria-labelledby", "gc-feedback-title");
  const head = element("div", "gc-feedback-form__head");
  const title = element("h2", "gc-feedback-form__title", LABEL);
  title.id = "gc-feedback-title";
  const close = element("button", "gc-feedback-form__close", "✕");
  close.type = "button"; close.setAttribute("aria-label", "Sluiten");
  close.addEventListener("click", () => dialog.close());
  head.append(title, close);
  dialog.append(head, build(dialog, { type: TYPES.some(kind => kind.id === type) ? type : "idee", options }));
  dialog.addEventListener("click", event => { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener("close", () => { dialog.remove(); if (opener?.isConnected) opener.focus?.(); });
  document.body.append(dialog);
  dialog.showModal();
  dialog.querySelector("textarea")?.focus();
  return true;
}

function schedule() { if (!scheduled) { scheduled = true; requestAnimationFrame(place); } }

// De knop staat alleen in de kopregel van de chat; de apps gebruiken het appmenu.
function place() {
  scheduled = false;
  const host = settings.enabled ? headerActionHost() : null;
  if (!host) { button?.remove(); return; }
  if (!button) {
    button = document.createElement("button");
    button.type = "button"; button.id = BUTTON_ID;
    button.setAttribute("aria-label", LABEL);
    button.setAttribute("aria-haspopup", "dialog");
    button.append(icon());
    button.addEventListener("click", () => { void openFeedbackForm(); });
  }
  if (button.parentElement !== host) host.prepend(button);
  styleHeaderAction(button, chatHeader());
  attachTooltip(button, LABEL);
}

async function refresh() {
  try {
    const response = await fetch(SOURCE, { cache: "no-store" });
    settings = response.ok ? validSettings(await response.json()) : { enabled: false };
  } catch { /* de laatst bekende instelling blijft gelden */ }
  if (settings.enabled) ensureStyles();
  schedule();
}

/** `headerButton: false` op de eigen pagina's van de apps: daar is alleen het appmenu de ingang. */
export async function initializeFeedbackForm({ headerButton = true } = {}) {
  if (window.__gcFeedbackForm) return;
  window.__gcFeedbackForm = true;
  await refresh();
  setInterval(refresh, REFRESH_MS);
  if (!headerButton || observing) return;
  observing = true;
  new MutationObserver(schedule).observe(document.body, { childList: true, subtree: true });
  window.addEventListener("popstate", schedule);
  schedule();
}
