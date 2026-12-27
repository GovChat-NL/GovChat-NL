"use strict";

// Texts of the tour for new users: the title and explanation of each step, the
// check questions about working with AI and the closing screen. The defaults are
// the same texts the chat overlay carries (overlay/src/shared/tour-content.js);
// an administrator may replace them as one set. When a step is added to the tour
// later, its default text is used until an administrator changes it.
// Every text is shown as text in the chat, never as HTML.
const DEFAULT_CONTENT = require("./tour-content-default.json");

const LIMITS = Object.freeze({ title: 80, text: 400, question: 200, answer: 200, why: 400, prompt: 300, questions: 8, minAnswers: 2, maxAnswers: 4 });
// Labels for the editor; the ids and their order are fixed because each step points at a fixed part of the chat.
const STEP_LABELS = Object.freeze({
  welkom: "Welkom (eerste scherm)", invoer: "Invoerveld", bijlage: "Bestanden toevoegen", microfoon: "Microfoon",
  model: "Modelkeuze", nieuw: "Nieuw gesprek", gesprekken: "Eerdere gesprekken",
  prompts: "Promptbibliotheek (alleen als die aan staat)", geheugen: "Geheugen (alleen als dat aan staat)",
  bladwijzers: "Bladwijzers (alleen als die aan staan)", apps: "Apps",
  handleiding: "Handleiding", account: "Accountmenu",
});
const STEP_IDS = Object.freeze(Object.keys(STEP_LABELS));
// "Wat is er nieuw": the items the chat knows (WHATS_NEW in overlay/src/shared/tour-content.js), with
// a label and the condition under which a user sees the item. The chat decides that condition; this
// list only explains it in the editor.
const WHATS_NEW_ITEMS = Object.freeze([
  { id: "lokale-regelgeving", label: "Lokale regelgeving opzoeken", condition: "Alleen als het hulpmiddel Lokale regelgeving aan staat (Orkestrator)." },
  { id: "wetten", label: "Wetten en regelingen opzoeken", condition: "Alleen als het hulpmiddel Wetten opzoeken aan staat (Orkestrator)." },
  { id: "grafieken", label: "Grafieken in de chat", condition: "Alleen als het hulpmiddel Grafieken aan staat (Orkestrator)." },
  { id: "diagrammen", label: "Procesdiagrammen", condition: "Alleen als het hulpmiddel Procesdiagrammen aan staat (Orkestrator)." },
  { id: "word-documenten", label: "Word-documenten", condition: "Alleen als Word-documenten maken aan staat (Office-documenten)." },
  { id: "anonimiseren", label: "App Anonimiseren", condition: "Alleen voor wie de app Anonimiseren in het app-menu ziet." },
  { id: "alt-teksten", label: "App Alt-teksten", condition: "Alleen voor wie de app Alt-teksten in het app-menu ziet." },
  { id: "vergelijken", label: "App Vergelijken", condition: "Alleen voor wie de app Vergelijken in het app-menu ziet." },
  { id: "vertaler", label: "App Vertaler", condition: "Alleen voor wie de app Vertaler in het app-menu ziet." },
].map(item => Object.freeze(item)));
const WHATS_NEW_IDS = Object.freeze(WHATS_NEW_ITEMS.map(item => item.id));
// The tours of the start page and of each app with a screen of its own (START_STEPS and APP_TOURS in
// overlay/src/shared/tour-content.js): per screen a label for the editor. The screens and their order are
// fixed; a screen whose part is not on the page is left out for the user.
const PAGE_GROUPS = Object.freeze([
  { id: "start", label: "Startscherm", condition: "Eén keer op het startscherm. Het laatste scherm vraagt voor welke apps de gebruiker een rondleiding wil; de chat hoort er altijd bij.", pages: [
    ["start-welkom", "Welkom (eerste scherm)"], ["start-vraag", "Vraagveld"], ["start-document", "Beginnen met een document (als dat aan staat)"],
    ["start-apps", "Apps"], ["start-recent", "Verder waar je was (als dat aan staat)"], ["start-account", "Accountmenu"],
    ["start-keuze", "Keuze van de app-rondleidingen (laatste scherm)"]] },
  { id: "vertaler", label: "Vertaler", condition: "De eerste keer dat de gebruiker de app opent.", pages: [
    ["vertaler-tekst", "Tekst of document"], ["vertaler-talen", "Talen en aanspreekvorm"], ["vertaler-woorden", "Woorden die blijven staan"],
    ["vertaler-starten", "Knop Vertalen"], ["vertaler-eerder", "Mijn vertalingen"]] },
  { id: "versimpelaar", label: "Versimpelaar", condition: "De eerste keer dat de gebruiker de app opent.", pages: [
    ["versimpelaar-tekst", "Tekst of document"], ["versimpelaar-niveau", "Taalniveau"], ["versimpelaar-woorden", "Woorden die niet veranderen"],
    ["versimpelaar-starten", "Knop Vereenvoudigen"], ["versimpelaar-eerder", "Mijn teksten"]] },
  { id: "anonimiseren", label: "Anonimiseren", condition: "De eerste keer dat de gebruiker de app opent.", pages: [
    ["anonimiseren-bestand", "Document kiezen"], ["anonimiseren-werkwijze", "Werkwijze"], ["anonimiseren-eerder", "Mijn documenten"]] },
  { id: "alt-teksten", label: "Alt-teksten", condition: "De eerste keer dat de gebruiker de app opent.", pages: [
    ["alt-teksten-plek", "Plek van de afbeeldingen"], ["alt-teksten-bestand", "Afbeeldingen of document"], ["alt-teksten-werkwijze", "Werkwijze"], ["alt-teksten-eerder", "Mijn uploads"]] },
  { id: "vergelijken", label: "Vergelijken", condition: "De eerste keer dat de gebruiker de app opent.", pages: [
    ["vergelijken-versies", "Oude en nieuwe versie"], ["vergelijken-starten", "Knop Vergelijken"], ["vergelijken-werkwijze", "Werkwijze"], ["vergelijken-eerder", "Mijn vergelijkingen"]] },
  { id: "transcriptie", label: "Transcriptie", condition: "De eerste keer dat de gebruiker de app opent.", pages: [
    ["transcriptie-bron", "Bron van de opname"], ["transcriptie-extra", "Aanwezigen en woordenlijst"], ["transcriptie-starten", "Knop Starten"],
    ["transcriptie-eerder", "Eerdere transcripties"]] },
  { id: "beleidskompas", label: "Beleidskompas", condition: "De eerste keer dat de gebruiker de app opent.", pages: [
    ["beleidskompas-stappen", "Stappen"], ["beleidskompas-eerder", "Eerdere dossiers"], ["beleidskompas-hulp", "Hulp"]] },
].map(group => Object.freeze({ ...group, pages: Object.freeze(group.pages.map(([id, label]) => Object.freeze({ id, label }))) })));
const PAGE_IDS = Object.freeze(PAGE_GROUPS.flatMap(group => group.pages.map(page => page.id)));

function text(value, limit, name) {
  if (typeof value !== "string") throw new Error(`${name} moet tekst zijn`);
  const trimmed = value.trim();
  if (trimmed === "") throw new Error(`${name} mag niet leeg zijn`);
  if (trimmed.length > limit) throw new Error(`${name} mag hoogstens ${limit} tekens zijn`);
  if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(trimmed)) throw new Error(`${name} mag geen regeleinden of stuurtekens bevatten`);
  return trimmed;
}

function exactKeys(value, keys, name) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(`${name} ontbreekt of is ongeldig`);
  if (Object.keys(value).sort().join(",") !== [...keys].sort().join(",")) throw new Error(`${name} heeft onbekende of ontbrekende velden`);
}

function pair(value, name) {
  exactKeys(value, ["title", "text"], name);
  return { title: text(value.title, LIMITS.title, `Titel van ${name}`), text: text(value.text, LIMITS.text, `Tekst van ${name}`) };
}

// An example question may be empty: then there is no button for it.
function prompt(value, name) {
  if (value === "" || (typeof value === "string" && value.trim() === "")) return "";
  return text(value, LIMITS.prompt, name);
}

// Texts of "Wat is er nieuw". Missing altogether (texts saved before this existed) or missing an item
// (added in a later version): the defaults apply there.
function validateWhatsNew(value) {
  if (value === undefined) return JSON.parse(JSON.stringify(DEFAULT_CONTENT.whatsNew));
  exactKeys(value, ["intro", "items"], "Wat is er nieuw");
  if (!value.items || typeof value.items !== "object" || Array.isArray(value.items) || Object.keys(value.items).some(id => !WHATS_NEW_IDS.includes(id))) {
    throw new Error("Wat is er nieuw heeft onbekende of ontbrekende onderdelen");
  }
  const items = {};
  for (const item of WHATS_NEW_ITEMS) {
    if (!(item.id in value.items)) { items[item.id] = { ...DEFAULT_CONTENT.whatsNew.items[item.id] }; continue; }
    const name = `"${item.label}" bij Wat is er nieuw`;
    exactKeys(value.items[item.id], ["title", "text", "prompt"], name);
    items[item.id] = { ...pair({ title: value.items[item.id].title, text: value.items[item.id].text }, name), prompt: prompt(value.items[item.id].prompt, `Voorbeeldvraag van ${name}`) };
  }
  return { intro: pair(value.intro, "het eerste scherm van Wat is er nieuw"), items };
}

// Texts of the start page and the apps. Missing altogether (texts saved before this existed) or missing a
// screen (added in a later version): the defaults apply there.
function validatePages(value) {
  if (value === undefined) return JSON.parse(JSON.stringify(DEFAULT_CONTENT.pages));
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some(id => !PAGE_IDS.includes(id))) {
    throw new Error("De teksten van het startscherm en de apps hebben onbekende onderdelen");
  }
  const pages = {};
  for (const group of PAGE_GROUPS) {
    for (const page of group.pages) {
      pages[page.id] = page.id in value ? pair(value[page.id], `"${page.label}" bij ${group.label}`) : { ...DEFAULT_CONTENT.pages[page.id] };
    }
  }
  return pages;
}

function validateContent(value) {
  const optional = value && typeof value === "object" && !Array.isArray(value) ? ["whatsNew", "pages"].filter(key => key in value) : [];
  exactKeys(value, ["steps", "quizIntro", "questions", "done", ...optional], "De inhoud");
  // A step added in a later version is missing from texts saved before it existed: that step
  // then gets its default text, and the rest of the saved texts stay in force.
  if (!value.steps || typeof value.steps !== "object" || Array.isArray(value.steps) || Object.keys(value.steps).some(id => !STEP_IDS.includes(id))) {
    throw new Error("De stappen hebben onbekende of ontbrekende velden");
  }
  const steps = {};
  for (const id of STEP_IDS) steps[id] = id in value.steps ? pair(value.steps[id], `stap "${STEP_LABELS[id]}"`) : { ...DEFAULT_CONTENT.steps[id] };
  if (!Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > LIMITS.questions) {
    throw new Error(`Er moeten 1 tot ${LIMITS.questions} controlevragen zijn`);
  }
  const questions = value.questions.map((item, index) => {
    const name = `vraag ${index + 1}`;
    exactKeys(item, ["question", "answers"], `Controle${name}`);
    if (!Array.isArray(item.answers) || item.answers.length < LIMITS.minAnswers || item.answers.length > LIMITS.maxAnswers) {
      throw new Error(`Bij ${name} moeten ${LIMITS.minAnswers} tot ${LIMITS.maxAnswers} antwoorden staan`);
    }
    const answers = item.answers.map((answer, position) => {
      exactKeys(answer, ["text", "correct", "why"], `Antwoord ${position + 1} van ${name}`);
      if (typeof answer.correct !== "boolean") throw new Error(`Bij antwoord ${position + 1} van ${name} ontbreekt of het goed of fout is`);
      return {
        text: text(answer.text, LIMITS.answer, `Antwoord ${position + 1} van ${name}`),
        correct: answer.correct,
        why: text(answer.why, LIMITS.why, `Uitleg bij antwoord ${position + 1} van ${name}`),
      };
    });
    if (answers.filter(answer => answer.correct).length !== 1) throw new Error(`Bij ${name} moet precies één antwoord goed zijn`);
    return { question: text(item.question, LIMITS.question, `De vraag van ${name}`), answers };
  });
  return { steps, quizIntro: text(value.quizIntro, LIMITS.text, "De aankondiging van de vragen"), questions, done: pair(value.done, "het slotscherm"),
    whatsNew: validateWhatsNew(value.whatsNew), pages: validatePages(value.pages) };
}

module.exports = { DEFAULT_CONTENT, LIMITS, STEP_IDS, STEP_LABELS, WHATS_NEW_ITEMS, WHATS_NEW_IDS, PAGE_GROUPS, PAGE_IDS, validateContent };
