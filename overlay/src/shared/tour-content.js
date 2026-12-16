// Inhoud en regels van de rondleiding voor nieuwe gebruikers. Dit bestand raakt de pagina niet aan,
// zodat de tests het zonder browser kunnen laden; tour.js tekent ermee.
// {{APP_NAME}} wordt vervangen door de naam van de installatie.

export const TOUR_MODES = ['first-use', 'on-request', 'off'];

// Elke stap wijst één onderdeel van de chat aan. `targets` zijn selectors in volgorde van voorkeur;
// een stap zonder zichtbaar doel wordt overgeslagen (bijvoorbeeld de zijbalk op een telefoon).
// `closest` licht het omringende blok uit in plaats van alleen de knop zelf.
//
// Een stap toevoegen: zet hem hier op de plek waar hij in de rondleiding hoort, met een nieuw `id`
// (kleine letters, cijfers en streepjes) dat daarna nooit meer verandert. Wie de rondleiding al
// had, krijgt alleen de nieuwe stap te zien. Hoort de stap bij een functie die uit kan staan of die
// niet iedereen heeft, dan is `targets` genoeg: zonder zichtbare knop geen stap, en wie de functie
// later krijgt, ziet de stap dan alsnog. `layout: true` is voor vaste onderdelen die alleen door de
// schermindeling ontbreken (zijbalk dicht, telefoon); die komen later niet apart terug.
export const TOUR_STEPS = [
  { id: 'welkom', title: 'Welkom bij {{APP_NAME}}',
    text: 'In een paar stappen zie je waar je alles vindt. Je kunt de rondleiding op elk moment overslaan en later opnieuw starten via het accountmenu.' },
  { id: 'invoer', title: 'Stel hier je vraag', targets: ['#prompt-textarea', 'textarea[data-testid="text-input"]'], closest: 'form',
    text: 'Typ je vraag of opdracht in gewone taal en druk op Enter. Hoe duidelijker je zegt wat je wilt en voor wie het is, hoe beter het antwoord. Met Shift+Enter begin je een nieuwe regel.' },
  { id: 'bijlage', title: 'Bestanden toevoegen', targets: ['#attach-file-button', '#attach-file-menu-button', '[data-testid="composer-palette-button"]'],
    text: 'Voeg een document of afbeelding toe en stel er vragen over. Vraag bijvoorbeeld om een samenvatting of om de belangrijkste punten.' },
  { id: 'microfoon', title: 'Inspreken', targets: ['#audio-recorder', 'button[aria-label="Microfoon gebruiken"]', 'button[aria-label="Use microphone"]'],
    text: 'Liever praten dan typen? Klik op de microfoon en spreek je vraag in.' },
  { id: 'model', title: 'Model kiezen', targets: ['[data-testid="model-selector-button"]'],
    text: 'Hier kies je welk model je vraag beantwoordt. Een snel model is prima voor dagelijkse vragen; een sterker model helpt bij lastige vragen.' },
  { id: 'nieuw', layout: true, title: 'Nieuw gesprek', targets: ['[data-testid="new-chat-button"]', '[data-testid="nav-new-chat-fab"]'],
    text: 'Begin voor elk nieuw onderwerp een nieuw gesprek. De assistent kijkt alleen naar wat in het huidige gesprek staat.' },
  { id: 'gesprekken', layout: true, title: 'Eerdere gesprekken', targets: ['[data-testid="chat-filter-menu"]', '[data-testid="nav-panel-conversations"]'], closest: '[role="region"]',
    text: 'Je gesprekken blijven hier staan. Klik op een gesprek om verder te gaan, of geef het een andere naam.' },
  { id: 'apps', title: 'Apps', targets: ['#gc-launcher-btn'],
    text: 'Achter deze knop staan apps voor een vaste taak. Welke apps je ziet, bepaalt je organisatie. Met Ctrl+K (op een Mac Cmd+K) open je het menu ook vanaf het toetsenbord.' },
  { id: 'handleiding', title: 'Handleiding', targets: ['#gc-header-manual-btn'],
    text: 'Meer weten? In de handleiding staat uitleg per onderwerp en hulp bij foutmeldingen.' },
  { id: 'account', layout: true, title: 'Account en instellingen', targets: ['[data-testid="nav-user"]'],
    text: 'Hier pas je instellingen aan, zoals het thema, en log je uit. Je start hier ook deze rondleiding opnieuw, net als in de handleiding.' },
];

// Staat achter de welkomsttekst als de controlevragen aan staan.
export const QUIZ_INTRO = 'Aan het einde volgen een paar korte vragen over werken met AI.';

// Controlevragen over werken met AI. Precies één antwoord per vraag is goed; elk antwoord heeft
// uitleg, zodat een fout antwoord ook iets oplevert. De antwoorden worden nergens bewaard of verstuurd.
// Dit zijn de standaardteksten; een beheerder kan in GovChat Admin eigen teksten en vragen opslaan.
export const QUIZ_QUESTIONS = [
  { id: 'voorspellen', question: 'Hoe komt de assistent aan een antwoord?', answers: [
    { text: 'Hij zoekt het op in een databank met gecontroleerde feiten.', correct: false,
      why: 'Nee. Een taalmodel zoekt niet standaard in een databank met feiten. Het maakt tekst die waarschijnlijk past bij je vraag.' },
    { text: 'Hij voorspelt welke tekst waarschijnlijk past bij je vraag.', correct: true,
      why: 'Klopt. Een taalmodel voorspelt tekst. Dat klinkt vaak overtuigend, maar het is niet vanzelf waar.' },
    { text: 'Een medewerker leest mee en schrijft het antwoord.', correct: false,
      why: 'Nee. Het antwoord komt van een taalmodel, niet van een mens.' },
  ] },
  { id: 'controleren', question: 'De assistent geeft een stellig antwoord met een bron erbij. Wat doe je?', answers: [
    { text: 'Ik neem het over. Met een bron erbij klopt het.', correct: false,
      why: 'Nee. Ook een stellig antwoord kan fout zijn. Een bron kan verkeerd zijn weergegeven of zelfs niet bestaan.' },
    { text: 'Ik stel de vraag nog een keer. Is het antwoord hetzelfde, dan klopt het.', correct: false,
      why: 'Nee. De assistent kan dezelfde fout herhalen. Twee keer hetzelfde antwoord is geen bewijs.' },
    { text: 'Ik controleer het antwoord en de bron voordat ik het gebruik.', correct: true,
      why: 'Klopt. Controleer feiten, cijfers en bronnen altijd zelf, zeker als je er iets mee besluit of verstuurt.' },
  ] },
  { id: 'gegevens', question: 'Je wilt hulp bij een brief waarin persoonsgegevens van een inwoner staan. Wat is verstandig?', answers: [
    { text: 'Ik ga eerst na wat in mijn organisatie is afgesproken en deel alleen wat nodig is.', correct: true,
      why: 'Klopt. Volg de afspraken van je organisatie over vertrouwelijke gegevens en persoonsgegevens, en deel niet meer dan nodig. Twijfel je? Vraag het na.' },
    { text: 'Ik plak alles erin. Het is een toepassing van mijn eigen organisatie.', correct: false,
      why: 'Nee. Ook hier gelden de afspraken van je organisatie over vertrouwelijke gegevens en persoonsgegevens. Deel alleen wat nodig is.' },
    { text: 'Ik vraag de assistent of het mag. Die kent de regels.', correct: false,
      why: 'Nee. De assistent kent de afspraken van je organisatie niet vanzelf en kan er stellig naast zitten. Kijk in de afspraken zelf of vraag het na.' },
  ] },
  { id: 'verantwoordelijk', question: 'Je verstuurt een tekst die je met de assistent hebt gemaakt. Wie is verantwoordelijk voor de inhoud?', answers: [
    { text: 'De assistent.', correct: false,
      why: 'Nee. De assistent is een hulpmiddel en draagt geen verantwoordelijkheid.' },
    { text: 'Ikzelf.', correct: true,
      why: 'Klopt. Jij beslist wat je gebruikt en verstuurt. Lees daarom alles na en pas het aan waar nodig.' },
    { text: 'De leverancier van het AI-model.', correct: false,
      why: 'Nee. Wat je namens je organisatie verstuurt, blijft jouw verantwoordelijkheid.' },
  ] },
];

export const TOUR_DONE = { id: 'klaar', title: 'Je bent er klaar voor',
  text: 'Veel succes met {{APP_NAME}}. Wil je de rondleiding nog eens zien? Kies Rondleiding in het accountmenu of in de handleiding.' };

// Alleen een volledig geldige publicatie telt; al het andere betekent "uit".
export function parseTourConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) return { mode: 'off', quiz: false };
  if (!TOUR_MODES.includes(value.mode) || typeof value.quiz !== 'boolean') return { mode: 'off', quiz: false };
  return { mode: value.mode, quiz: value.quiz, content: resolveContent(value.content) };
}

const STEP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

// Voortgang van één gebruiker: is de rondleiding geweest, en welke stappen zijn gezien.
export function parseProgress(value) {
  const seen = Array.isArray(value?.seen) ? value.seen.filter(id => typeof id === 'string' && STEP_ID.test(id)) : [];
  return { done: value?.done === true, seen: [...new Set(seen)].sort().slice(0, 100) };
}

// Voortgang groeit alleen: wat de server weet en wat de browser weet, tellen samen.
export function mergeProgress(first, second) {
  const a = parseProgress(first), b = parseProgress(second);
  return parseProgress({ done: a.done || b.done, seen: [...a.seen, ...b.seen] });
}

// Stappen die deze gebruiker nog niet zag en waarvan het onderdeel nu in beeld is. Dat zijn
// stappen die later zijn toegevoegd en functies die voor deze gebruiker zijn aangezet.
export function unseenSteps(steps, progress, isAvailable) {
  const seen = new Set(parseProgress(progress).seen);
  return steps.filter(step => step.targets && !seen.has(step.id) && isAvailable(step));
}

// Wat na een rondleiding als gezien telt: de getoonde stappen, alles wat nu in beeld is, en de
// vaste onderdelen die alleen door de schermindeling ontbraken. Een functie die uit staat blijft
// ongezien, zodat de stap later alsnog komt.
export function seenAfterTour(steps, shownIds, isAvailable, full) {
  const seen = new Set(shownIds);
  if (full) for (const step of steps) if (!step.targets || step.layout || isAvailable(step)) seen.add(step.id);
  return [...seen].filter(id => STEP_ID.test(id)).sort();
}

// Automatisch starten kan alleen als de browser kan onthouden dat de rondleiding is geweest;
// anders zou ze bij elk bezoek opnieuw verschijnen.
export function shouldAutoStart(config, state) {
  return config?.mode === 'first-use' && !!state && state.available === true && state.done !== true;
}

// Wie de rondleiding al had, krijgt alleen wat er sindsdien bij is gekomen, in dezelfde stand.
export function shouldShowNew(config, state) {
  return config?.mode === 'first-use' && !!state && state.available === true && state.done === true;
}

export function fillText(text, appName) {
  const name = String(appName || '').trim().slice(0, 100) || 'de chat';
  return String(text).replaceAll('{{APP_NAME}}', name);
}

// Grenzen voor teksten die een beheerder zelf heeft geschreven; gelijk aan die in het beheerpaneel.
export const CONTENT_LIMITS = { title: 80, text: 400, question: 200, answer: 200, why: 400, questions: 8, minAnswers: 2, maxAnswers: 4 };

export function defaultContent() {
  return {
    steps: Object.fromEntries(TOUR_STEPS.map(step => [step.id, { title: step.title, text: step.text }])),
    quizIntro: QUIZ_INTRO,
    questions: QUIZ_QUESTIONS.map(item => ({ question: item.question, answers: item.answers.map(answer => ({ text: answer.text, correct: answer.correct, why: answer.why })) })),
    done: { title: TOUR_DONE.title, text: TOUR_DONE.text },
  };
}

function plainText(value, limit) {
  // Geen stuurtekens; de tekst wordt altijd als tekst getoond, nooit als HTML.
  return typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !/[\u0000-\u001f\u007f\u2028\u2029]/.test(value);
}

// Teksten uit het beheerpaneel gelden alleen als ze volledig en geldig zijn; anders gelden de standaardteksten.
export function resolveContent(published) {
  const fallback = defaultContent();
  const value = published;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fallback;
  const pair = item => item && typeof item === 'object' && plainText(item.title, CONTENT_LIMITS.title) && plainText(item.text, CONTENT_LIMITS.text);
  // Een stap die later is toegevoegd, ontbreekt in eerder opgeslagen teksten: die stap krijgt zijn
  // standaardtekst en de rest van de eigen teksten blijft gelden.
  if (!value.steps || typeof value.steps !== 'object' || !TOUR_STEPS.every(step => !(step.id in value.steps) || pair(value.steps[step.id])) || !pair(value.done)) return fallback;
  if (!plainText(value.quizIntro, CONTENT_LIMITS.text)) return fallback;
  if (!Array.isArray(value.questions) || value.questions.length < 1 || value.questions.length > CONTENT_LIMITS.questions) return fallback;
  for (const item of value.questions) {
    if (!item || !plainText(item.question, CONTENT_LIMITS.question) || !Array.isArray(item.answers)) return fallback;
    if (item.answers.length < CONTENT_LIMITS.minAnswers || item.answers.length > CONTENT_LIMITS.maxAnswers) return fallback;
    if (!item.answers.every(answer => answer && plainText(answer.text, CONTENT_LIMITS.answer) && plainText(answer.why, CONTENT_LIMITS.why) && typeof answer.correct === 'boolean')) return fallback;
    if (item.answers.filter(answer => answer.correct).length !== 1) return fallback;
  }
  return {
    steps: Object.fromEntries(TOUR_STEPS.map(step => [step.id, step.id in value.steps ? { title: value.steps[step.id].title, text: value.steps[step.id].text } : fallback.steps[step.id]])),
    quizIntro: value.quizIntro,
    questions: value.questions.map(item => ({ question: item.question, answers: item.answers.map(answer => ({ text: answer.text, correct: answer.correct, why: answer.why })) })),
    done: { title: value.done.title, text: value.done.text },
  };
}

// Kiest de plek van het uitlegvenster bij een doel: eronder, erboven, rechts of links, in die
// volgorde, en anders onderaan in beeld. Alles in pixels ten opzichte van het venster.
export function placePopover(target, size, viewport, gap = 14, edge = 12) {
  const clampX = x => Math.round(Math.max(edge, Math.min(x, viewport.width - size.width - edge)));
  const clampY = y => Math.round(Math.max(edge, Math.min(y, viewport.height - size.height - edge)));
  if (!target) return { side: 'center', left: clampX((viewport.width - size.width) / 2), top: clampY((viewport.height - size.height) / 2) };
  const centerX = target.left + target.width / 2 - size.width / 2;
  const centerY = target.top + target.height / 2 - size.height / 2;
  const bottom = target.top + target.height;
  const right = target.left + target.width;
  if (bottom + gap + size.height + edge <= viewport.height) return { side: 'bottom', left: clampX(centerX), top: Math.round(bottom + gap) };
  if (target.top - gap - size.height >= edge) return { side: 'top', left: clampX(centerX), top: Math.round(target.top - gap - size.height) };
  if (right + gap + size.width + edge <= viewport.width) return { side: 'right', left: Math.round(right + gap), top: clampY(centerY) };
  if (target.left - gap - size.width >= edge) return { side: 'left', left: Math.round(target.left - gap - size.width), top: clampY(centerY) };
  return { side: 'over', left: clampX(centerX), top: clampY(viewport.height - size.height - edge) };
}
