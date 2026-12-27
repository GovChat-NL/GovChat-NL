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
  // Functies van LibreChat zelf, in de smalle balk links. Ze staan er alleen als de beheerder ze aan
  // heeft gezet en de gebruiker er toegang toe heeft; anders valt de stap weg.
  { id: 'prompts', title: 'Promptbibliotheek', targets: ['[data-testid="nav-panel-prompts"]'],
    text: 'Hier bewaar je opdrachten die je vaker gebruikt, en vind je opdrachten die collega\'s met je delen. Typ / in het invoerveld om er snel een te kiezen.' },
  { id: 'geheugen', title: 'Geheugen', targets: ['[data-testid="nav-panel-memories"]'],
    text: 'De assistent kan dingen over jou onthouden, zoals je functie of dat je korte antwoorden wilt. Hier zie je wat hij onthoudt, en pas je dat aan of wis je het.' },
  { id: 'bladwijzers', title: 'Bladwijzers', targets: ['[data-testid="nav-panel-bookmarks"]'],
    text: 'Geef een gesprek een bladwijzer om het snel terug te vinden. Hier beheer je je bladwijzers en filter je je gesprekken erop.' },
  { id: 'apps', title: 'Apps', targets: ['#gc-launcher-btn'],
    text: 'Achter deze knop staan apps voor een vaste taak. Welke apps je ziet, bepaalt je organisatie. Met Ctrl+K (op een Mac Cmd+K) open je het menu ook vanaf het toetsenbord.' },
  { id: 'handleiding', title: 'Handleiding', targets: ['#gc-header-manual-btn'],
    text: 'Meer weten? In de handleiding staat uitleg per onderwerp en hulp bij foutmeldingen.' },
  { id: 'account', layout: true, title: 'Account en instellingen', targets: ['[data-testid="nav-user"]'],
    text: 'Hier pas je instellingen aan, zoals het thema, en log je uit. Je start hier ook deze rondleiding opnieuw, net als in de handleiding.' },
];

// Rondleiding over de startpagina. Ze eindigt met de keuze voor welke apps iemand ook een eigen
// rondleiding wil; de chat hoort er altijd bij. Wat iemand van de startpagina heeft gezien, onthoudt
// de voortgang als `start`; een app die iemand niet koos als `app-<id>`, een gekozen app als `kies-<id>`.
export const START_STEPS = [
  { id: 'start-welkom', title: 'Je startpagina',
    text: 'Dit is je startpagina. Hier stel je een vraag, open je een app of ga je verder met eerder werk. In een paar stappen zie je hoe het werkt.' },
  { id: 'start-vraag', title: 'Stel direct een vraag', targets: ['#gc-landing-ask'],
    text: 'Typ je vraag en druk op Enter. De vraag opent in een nieuw gesprek in de chat.' },
  { id: 'start-document', title: 'Begin met een document', targets: ['#gc-landing-doc-choose'],
    text: 'Kies een document of sleep het naar deze pagina. Daarna kies je wat je ermee wilt doen, zoals samenvatten, vertalen of versimpelen.' },
  { id: 'start-apps', title: 'Apps', targets: ['#gc-landing-apps'],
    text: 'Elke app helpt bij een vaste taak. Welke apps je ziet, bepaalt je organisatie.' },
  { id: 'start-recent', title: 'Verder waar je was', targets: ['#gc-landing-recent'],
    text: 'Hier staan je laatste gesprekken en wat je in de apps hebt gedaan. Eén klik en je gaat verder.' },
  { id: 'start-account', title: 'Account en instellingen', targets: ['#gc-landing-account'],
    text: 'Hier kies je het thema, open je de handleiding en log je uit. In de handleiding start je deze rondleiding opnieuw.' },
];
export const START_CHOICE = { id: 'start-keuze', title: 'Welke rondleidingen wil je?',
  text: 'De rondleiding door de chat krijg je altijd. Kies de apps waarvoor je ook een korte rondleiding wilt. Die start als je de app opent.' };
export const START_DONE_ID = 'start';

// Alle schermen van de startpagina en de apps, elk met een eigen naam, zodat een beheerder de teksten
// kan aanpassen (`pages` in de teksten). De volgorde is die van de rondleidingen.
export function appPageId(app, step) { return `${app}-${step}`; }
export function pageDefaults() {
  const pages = [...START_STEPS, START_CHOICE].map(step => [step.id, { title: step.title, text: step.text }]);
  for (const [app, tour] of Object.entries(APP_TOURS)) for (const step of tour.steps) pages.push([appPageId(app, step.id), { title: step.title, text: step.text }]);
  return Object.fromEntries(pages);
}
export function appTourId(id) { return `app-${id}`; }
export function chosenAppId(id) { return `kies-${id}`; }

// Korte rondleiding per app, bij het openen van de app. Alleen apps met een eigen scherm.
// Stappen zonder zichtbaar onderdeel vallen weg, zoals de zijbalk op een telefoon.
export const APP_TOURS = {
  vertaler: { name: 'Vertaler', steps: [
    { id: 'tekst', title: 'Tekst of document', targets: ['#source', '#dropzone'],
      text: 'Plak de tekst die je wilt vertalen, of upload een document.' },
    { id: 'talen', title: 'Talen en aanspreekvorm', targets: ['#languages'],
      text: 'Kies de taal van de tekst en de taal waarin je hem wilt hebben. Bij Aanspreekvorm kies je tussen u en je.' },
    { id: 'woorden', title: 'Woorden die blijven staan', targets: ['.terms > summary'],
      text: 'Namen, afkortingen en vaktermen die letterlijk moeten blijven staan, zet je hier. Getallen en datums bewaakt de Vertaler zelf.' },
    { id: 'starten', title: 'Vertalen', targets: ['#run'],
      text: 'Klik op Vertalen. Lees de vertaling altijd na voordat je hem gebruikt, zeker namen, bedragen en datums.' },
    { id: 'eerder', title: 'Je vertalingen', targets: ['#history-section'],
      text: 'Je vertalingen worden bewaard en staan hier. Zoek ze terug op titel.' },
  ] },
  versimpelaar: { name: 'Versimpelaar', steps: [
    { id: 'tekst', title: 'Tekst of document', targets: ['#source', '#dropzone'],
      text: 'Plak de tekst die duidelijker moet, of upload een document.' },
    { id: 'niveau', title: 'Taalniveau', targets: ['#levels'],
      text: 'B1 is voor inwoners: korte zinnen en alledaagse woorden. B2 is voor professionals en houdt meer nuance.' },
    { id: 'woorden', title: 'Woorden die niet veranderen', targets: ['.terms > summary'],
      text: 'Namen en vaktermen die letterlijk moeten blijven staan, zet je hier. Getallen, datums en wetsartikelen bewaakt de Versimpelaar zelf.' },
    { id: 'starten', title: 'Vereenvoudigen', targets: ['#run'],
      text: 'Klik op Vereenvoudigen. Vergelijk daarna het resultaat met je tekst: is de betekenis gelijk gebleven?' },
    { id: 'eerder', title: 'Je teksten', targets: ['#history-section'],
      text: 'Je eerdere teksten worden bewaard en staan hier.' },
  ] },
  anonimiseren: { name: 'Anonimiseren', steps: [
    { id: 'bestand', title: 'Document kiezen', targets: ['#dropzone'],
      text: 'Kies of sleep het document dat je openbaar wilt maken: een PDF, Word-document, e-mail, scan of foto.' },
    { id: 'werkwijze', title: 'Jij beslist', targets: ['.steps'],
      text: 'De app stelt voor wat gelakt moet worden. Jij beoordeelt elk voorstel en lakt zelf wat de app niet zag. Zonder jouw beslissing wordt niets gelakt.' },
    { id: 'eerder', title: 'Je documenten', targets: ['#history-section'],
      text: 'Documenten waar je mee bezig bent, staan hier. Je kunt later verder gaan.' },
  ] },
  'alt-teksten': { name: 'Alt-teksten', steps: [
    { id: 'plek', title: 'Waar komt de afbeelding?', targets: ['.options'],
      text: 'Kies waar de afbeeldingen komen te staan, zoals een webpagina of een nieuwsbericht. Dan past het voorstel bij die plek.' },
    { id: 'bestand', title: 'Afbeeldingen of document', targets: ['#dropzone'],
      text: 'Kies of sleep losse afbeeldingen, een Word-document of een PDF. Upload geen afbeeldingen met herkenbare personen of vertrouwelijke inhoud als je organisatie dat niet toestaat.' },
    { id: 'werkwijze', title: 'Jij beoordeelt', targets: ['.steps'],
      text: 'De app doet per afbeelding een voorstel. Jij past het aan en keurt het goed; pas dan komt de tekst in je document.' },
    { id: 'eerder', title: 'Je uploads', targets: ['#history-section'],
      text: 'Uploads waar je mee bezig bent, staan hier. Je kunt later verder gaan.' },
  ] },
  vergelijken: { name: 'Vergelijken', steps: [
    { id: 'versies', title: 'Oude en nieuwe versie', targets: ['#inputs'],
      text: 'Zet links de oude versie en rechts de nieuwe. Je kunt een tekst plakken of een document uploaden. Controleer de uitgelezen tekst.' },
    { id: 'starten', title: 'Vergelijken', targets: ['#run'],
      text: 'Klik hier voor de was-wordt-tabel. Het vergelijken gebeurt zonder AI. De tabel noemt elke wijziging en de plek, zoals het artikel en het lid.' },
    { id: 'werkwijze', title: 'Jij controleert', targets: ['.ai-note'],
      text: 'De app vergelijkt alleen de tekst, geen opmaak of tabellen. Leg de tabel naast je documenten voordat je hem gebruikt. Een toelichting van AI is een voorstel.' },
    { id: 'eerder', title: 'Je vergelijkingen', targets: ['#history-section'],
      text: 'Je vergelijkingen staan hier. Je kunt later verder gaan of de tabel opnieuw downloaden.' },
  ] },
  transcriptie: { name: 'Transcriptie', steps: [
    { id: 'bron', title: 'Wat neem je op?', targets: ['.sources'],
      text: 'Neem een overleg op met je microfoon, een online vergadering met het geluid van je scherm, of upload een opname.' },
    { id: 'extra', title: 'Aanwezigen en woordenlijst', targets: ['.extras > summary'],
      text: 'Vul hier aanwezigen, agenda en moeilijke namen in. Dan worden namen beter herkend en worden de notulen beter.' },
    { id: 'starten', title: 'Starten', targets: ['#start-btn'],
      text: 'Start de opname. Vraag vooraf toestemming aan de aanwezigen. Na afloop laat je notulen, een actielijst of een besluitenlijst maken.' },
    { id: 'eerder', title: 'Je opnames', targets: ['#history'],
      text: 'Je eerdere transcripties staan hier, en wat collega\'s met je hebben gedeeld.' },
  ] },
  beleidskompas: { name: 'Beleidskompas', steps: [
    { id: 'stappen', title: 'Stap voor stap', targets: ['#gc-bk-overview-cards'],
      text: 'Het Beleidskompas helpt je in vaste stappen bij het maken van beleid. Kies een stap om te beginnen.' },
    { id: 'eerder', title: 'Je dossiers', targets: ['#gc-bk-recent-cases-list'],
      text: 'Dossiers waar je eerder aan werkte, staan hier. Je gaat verder waar je was.' },
    { id: 'hulp', title: 'Hulp', targets: ['#gc-bk-help'],
      text: 'Uitleg over het Beleidskompas en de stappen vind je hier.' },
  ] },
};

// "Wat is er nieuw": functies die in een nieuwe versie zijn bijgekomen en die geen eigen knop hebben om
// aan te wijzen, zoals een nieuw hulpmiddel van de assistent. Wie de rondleiding al had, krijgt ze na
// een update één keer te zien, maar alleen als de functie op deze installatie aan staat en voor deze
// gebruiker zichtbaar is (`requires`):
//   tool:   een hulpmiddel van de assistent dat aan staat in orchestrator-config.json;
//   office: een bestandstype dat aan staat in office-config.json;
//   app:    een app die deze gebruiker in het app-menu ziet.
// `prompt` is een voorbeeldvraag die de gebruiker met één klik in het invoerveld zet. Er wordt niets
// verstuurd; dat doet de gebruiker zelf. `targets` is wat het venster aanwijst; is dat niet in beeld,
// dan staat het venster in het midden.
//
// Een item toevoegen: zet het bovenaan, met een nieuw `id` dat daarna nooit meer verandert. Voeg het
// ook toe aan WHATS_NEW_ITEMS in services/admin-overlay/admin/lib/tour-content.js en aan
// tour-content-default.json. Haal items die ouder zijn dan een jaar weg.
const INPUT_TARGETS = ['#prompt-textarea', 'textarea[data-testid="text-input"]'];
export const WHATS_NEW = [
  { id: 'lokale-regelgeving', requires: { tool: 'lokale_regelgeving' }, targets: INPUT_TARGETS, closest: 'form',
    title: 'Lokale regelgeving opzoeken',
    text: 'De assistent zoekt de geldende tekst op van verordeningen en beleidsregels van gemeenten, provincies en waterschappen, met een link naar lokaleregelgeving.overheid.nl. Controleer de tekst via de link; het antwoord is geen juridisch advies.',
    prompt: 'Wat zegt onze subsidieverordening over voorschotten?' },
  { id: 'wetten', requires: { tool: 'wetten' }, targets: INPUT_TARGETS, closest: 'form',
    title: 'Wetten en regelingen opzoeken',
    text: 'De assistent zoekt de geldende tekst van Nederlandse wetten en regelingen op, met een link naar wetten.overheid.nl. Controleer de tekst via de link; het antwoord is geen juridisch advies.',
    prompt: 'Wat zegt artikel 5.1 van de Woo?' },
  { id: 'grafieken', requires: { tool: 'chart' }, targets: INPUT_TARGETS, closest: 'form',
    title: 'Grafieken in de chat',
    text: 'Geef cijfers en vraag om een grafiek. De assistent tekent een staaf-, lijn- of cirkeldiagram in het gesprek, dat je kunt downloaden.',
    prompt: 'Maak een staafdiagram van het aantal meldingen per maand: januari 120, februari 95, maart 140 en april 110.' },
  { id: 'diagrammen', requires: { tool: 'diagram' }, targets: INPUT_TARGETS, closest: 'form',
    title: 'Procesdiagrammen en beslisbomen',
    text: 'Beschrijf een werkproces of een afweging en vraag om een diagram. De assistent zet de stappen in een schema in het gesprek.',
    prompt: 'Maak een procesdiagram van de behandeling van een Woo-verzoek, van ontvangst tot besluit.' },
  { id: 'word-documenten', requires: { office: 'word' }, targets: INPUT_TARGETS, closest: 'form',
    title: 'Word-documenten laten maken',
    text: 'Vraag om een memo, brief of notitie als Word-bestand. Je kunt er ook een watermerk op laten zetten, zoals Concept. Lees het document altijd na.',
    prompt: 'Maak een korte memo in Word over het nieuwe beleid voor thuiswerken, met het watermerk Concept.' },
  { id: 'anonimiseren', requires: { app: 'anonimiseren' }, targets: ['#gc-launcher-btn'],
    title: 'Documenten lakken voor de Woo',
    text: 'Met de app Anonimiseren lak je persoonsgegevens in documenten voordat ze openbaar worden. Je beoordeelt zelf elk voorstel. De app staat onder Apps.',
    prompt: '' },
  { id: 'alt-teksten', requires: { app: 'alt-teksten' }, targets: ['#gc-launcher-btn'],
    title: 'Alt-teksten bij afbeeldingen',
    text: 'Met de app Alt-teksten laat je een voorstel maken voor de alternatieve tekst van afbeeldingen, ook in Word en PDF. Je beoordeelt zelf elk voorstel. De app staat onder Apps.',
    prompt: '' },
  { id: 'vergelijken', requires: { app: 'vergelijken' }, targets: ['#gc-launcher-btn'],
    title: 'Documenten vergelijken',
    text: 'Met de app Vergelijken zet je twee versies van een document naast elkaar en krijg je een was-wordt-tabel, ook als Word-bestand. De app staat onder Apps.',
    prompt: '' },
  { id: 'vertaler', requires: { app: 'vertaler' }, targets: ['#gc-launcher-btn'],
    title: 'Teksten en documenten vertalen',
    text: 'Met de app Vertaler vertaal je een tekst of een document naar een andere taal. De app staat onder Apps.',
    prompt: '' },
];

// Eerste scherm van "Wat is er nieuw" als er meer dan één item is.
export const WHATS_NEW_INTRO = { title: 'Wat is er nieuw in {{APP_NAME}}',
  text: 'Er is iets bijgekomen sinds je de rondleiding had. Bij een nieuw hulpmiddel staat een voorbeeldvraag. Met één klik zet je die in het invoerveld; je verstuurt hem zelf.' };

// Onder deze naam onthoudt de voortgang dat iemand een item heeft gezien. Zo botst het niet met een stap.
export function whatsNewId(item) { return `nieuw-${item.id}`; }

// Staat de functie op deze installatie aan en ziet deze gebruiker haar? Zonder gegevens: nee.
export function whatsNewAvailable(item, features) {
  const need = item?.requires || {};
  if (need.tool && features?.tools?.[need.tool] !== true) return false;
  if (need.office && features?.office?.[need.office] !== true) return false;
  if (need.app && !(Array.isArray(features?.apps) && features.apps.includes(need.app))) return false;
  return true;
}

// Items die deze gebruiker nog niet zag en die nu voor hem gelden.
export function unseenWhatsNew(items, progress, features) {
  const seen = new Set(parseProgress(progress).seen);
  return items.filter(item => !seen.has(whatsNewId(item)) && whatsNewAvailable(item, features));
}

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
  if (!value || typeof value !== 'object' || Array.isArray(value) || value.version !== 1) return { mode: 'off', quiz: false, whatsNew: false };
  if (!TOUR_MODES.includes(value.mode) || typeof value.quiz !== 'boolean') return { mode: 'off', quiz: false, whatsNew: false };
  return { mode: value.mode, quiz: value.quiz, whatsNew: value.whatsNew === true, content: resolveContent(value.content) };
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

// De startpagina: één keer vanzelf bij de stand "bij eerste gebruik", ook voor wie de chat al kent.
export function shouldStartPageTour(config, state) {
  return config?.mode === 'first-use' && !!state && state.available === true && !parseProgress(state).seen.includes(START_DONE_ID);
}

// Een app: één keer vanzelf, tenzij iemand de app bij de keuze op de startpagina niet aanvinkte. Bij
// de stand "op verzoek" alleen als iemand hem daar wel aanvinkte.
export function shouldStartAppTour(config, state, id) {
  if (!APP_TOURS[id] || !state || state.available !== true || config?.mode === 'off') return false;
  const seen = parseProgress(state).seen;
  if (seen.includes(appTourId(id))) return false;
  return config.mode === 'first-use' || seen.includes(chosenAppId(id));
}

// Wat de keuze op de startpagina oplevert: gekozen apps krijgen hun rondleiding, de rest niet.
export function startChoiceSeen(offered, chosen) {
  const wanted = new Set(chosen);
  return [START_DONE_ID, ...offered.filter(id => APP_TOURS[id]).map(id => wanted.has(id) ? chosenAppId(id) : appTourId(id))];
}

export function fillText(text, appName) {
  const name = String(appName || '').trim().slice(0, 100) || 'de chat';
  return String(text).replaceAll('{{APP_NAME}}', name);
}

// Grenzen voor teksten die een beheerder zelf heeft geschreven; gelijk aan die in het beheerpaneel.
export const CONTENT_LIMITS = { title: 80, text: 400, question: 200, answer: 200, why: 400, prompt: 300, questions: 8, minAnswers: 2, maxAnswers: 4 };

export function defaultContent() {
  return {
    steps: Object.fromEntries(TOUR_STEPS.map(step => [step.id, { title: step.title, text: step.text }])),
    quizIntro: QUIZ_INTRO,
    questions: QUIZ_QUESTIONS.map(item => ({ question: item.question, answers: item.answers.map(answer => ({ text: answer.text, correct: answer.correct, why: answer.why })) })),
    done: { title: TOUR_DONE.title, text: TOUR_DONE.text },
    whatsNew: {
      intro: { title: WHATS_NEW_INTRO.title, text: WHATS_NEW_INTRO.text },
      items: Object.fromEntries(WHATS_NEW.map(item => [item.id, { title: item.title, text: item.text, prompt: item.prompt }])),
    },
    pages: pageDefaults(),
  };
}

// Eigen teksten voor de startpagina en de apps. Ontbreekt het deel (teksten van vóór deze functie) of een
// scherm (later toegevoegd), dan gelden daar de standaardteksten. Een onbekend scherm of iets ongeldigs geeft null.
function resolvePages(value, fallback) {
  if (value === undefined) return fallback;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const pair = item => item && typeof item === 'object' && plainText(item.title, CONTENT_LIMITS.title) && plainText(item.text, CONTENT_LIMITS.text);
  if (Object.keys(value).some(id => !(id in fallback) || !pair(value[id]))) return null;
  return Object.fromEntries(Object.keys(fallback).map(id => [id, id in value ? { title: value[id].title, text: value[id].text } : fallback[id]]));
}

// Een voorbeeldvraag mag leeg zijn: dan staat er geen knop bij.
function promptText(value) {
  return typeof value === 'string' && (value === '' || plainText(value, CONTENT_LIMITS.prompt));
}

// Eigen teksten voor "Wat is er nieuw". Ontbreekt het deel (teksten van vóór deze functie) of een item
// (later toegevoegd), dan gelden daar de standaardteksten. Iets ongeldigs geeft null.
function resolveWhatsNew(value, fallback) {
  if (value === undefined) return fallback;
  if (!value || typeof value !== 'object' || Array.isArray(value) || !value.items || typeof value.items !== 'object' || Array.isArray(value.items)) return null;
  const pair = item => item && typeof item === 'object' && plainText(item.title, CONTENT_LIMITS.title) && plainText(item.text, CONTENT_LIMITS.text);
  if (!pair(value.intro)) return null;
  if (!WHATS_NEW.every(item => !(item.id in value.items) || (pair(value.items[item.id]) && promptText(value.items[item.id].prompt)))) return null;
  return {
    intro: { title: value.intro.title, text: value.intro.text },
    items: Object.fromEntries(WHATS_NEW.map(item => [item.id, item.id in value.items
      ? { title: value.items[item.id].title, text: value.items[item.id].text, prompt: value.items[item.id].prompt }
      : fallback.items[item.id]])),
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
  const whatsNew = resolveWhatsNew(value.whatsNew, fallback.whatsNew);
  if (!whatsNew) return fallback;
  const pages = resolvePages(value.pages, fallback.pages);
  if (!pages) return fallback;
  return {
    steps: Object.fromEntries(TOUR_STEPS.map(step => [step.id, step.id in value.steps ? { title: value.steps[step.id].title, text: value.steps[step.id].text } : fallback.steps[step.id]])),
    quizIntro: value.quizIntro,
    questions: value.questions.map(item => ({ question: item.question, answers: item.answers.map(answer => ({ text: answer.text, correct: answer.correct, why: answer.why })) })),
    done: { title: value.done.title, text: value.done.text },
    whatsNew,
    pages,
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
