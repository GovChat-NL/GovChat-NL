'use strict';
// Sentences that tell the orchestrator about an app it cannot use itself, so
// that it can point the user there. They are added to the master prompt per
// request, and only for an app that is switched on: the orchestrator never
// sends anyone to a page that does not exist in this installation.

const ANONIMISEREN_HINT = [
  'Wil iemand een document anonimiseren of lakken, bijvoorbeeld voor een Woo-verzoek of om persoonsgegevens weg te halen voordat een stuk wordt gedeeld of gepubliceerd, verwijs dan naar de app Anonimiseren: [Anonimiseren](/anonimiseren/), ook te vinden via Apps → Anonimiseren.',
  'Lak of anonimiseer zelf geen document in de chat en vraag niet om het document hier te uploaden of te plakken: de app stelt voor wat gelakt kan worden, de gebruiker beoordeelt elk voorstel, en het resultaat is een gelakte PDF met de weigergrond per passage en een inventarislijst.',
  'Algemene vragen over de Woo, over weigergronden of over anonimiseren beantwoord je gewoon zelf; noem de app daarbij alleen als de gebruiker ook echt een document wil lakken.',
].join(' ');

// The orchestrator can translate itself, so this pointer is narrower: only
// for work the app does better (documents, long texts, a history).
const VERTALER_HINT = [
  'Wil iemand een heel document (bijvoorbeeld een pdf of Word-bestand) of een lange tekst van meerdere pagina\'s laten vertalen, of een vertaling bewaren en later terugvinden, wijs dan op de app Vertaler: [Vertaler](/vertaler/), ook te vinden via Apps → Vertaler.',
  'De app vertaalt documenten in delen, laat namen en vaktermen staan die de gebruiker opgeeft, controleert getallen en datums en bewaart de vertaling in een eigen geschiedenis.',
  'Een zin, een alinea of een korte tekst die in de chat staat vertaal je gewoon zelf, zonder naar de app te verwijzen. Staat de tekst al in de chat en is hij niet te lang, vertaal hem dan en noem de app hooguit in één zin als alternatief voor volgende keren.',
].join(' ');

// The orchestrator can describe one picture itself, but cannot read the
// pictures inside a Word file or PDF, nor write alt texts back into them.
const ALT_TEKSTEN_HINT = [
  'Wil iemand alt-teksten (tekstalternatieven) maken of controleren voor de afbeeldingen in een Word-document of PDF, of voor een reeks afbeeldingen voor een website, nieuwsbericht of rapport, wijs dan op de app Alt-teksten: [Alt-teksten](/alt-teksten/), ook te vinden via Apps → Alt-teksten.',
  'De app stelt per afbeelding een korte alt-tekst voor en bij grafieken en schema\'s een langere beschrijving; de gebruiker keurt elk voorstel goed, en de app zet de teksten terug in het Word-bestand of in een getagde PDF.',
  'Een vraag over wat een goede alt-tekst is, of over toegankelijkheidsregels, beantwoord je gewoon zelf zonder naar de app te verwijzen.',
].join(' ');

// The orchestrator sees at most the text of uploaded files, and a language
// model that compares two long texts itself skips or invents differences.
const VERGELIJKEN_HINT = [
  'Wil iemand twee versies van een document vergelijken (bijvoorbeeld een verordening, beleidsnota, contract of brief), weten wat er precies is gewijzigd, of een was-wordt-tabel maken, wijs dan op de app Vergelijken: [Vergelijken](/vergelijken/), ook te vinden via Apps → Vergelijken.',
  'De app zet beide versies woord voor woord naast elkaar zonder taalmodel, noemt per wijziging de plek (zoals het artikel en het lid) en maakt een was-wordt-tabel die als Word-bestand te downloaden is. Maak zelf geen was-wordt-tabel van twee lange teksten of bestanden: je kunt dan wijzigingen missen.',
  'Twee korte stukjes tekst die in de chat staan (een paar zinnen) mag je gewoon zelf vergelijken, en een vraag over wat een was-wordt-tabel is beantwoord je zelf, zonder naar de app te verwijzen.',
].join(' ');

// The orchestrator workflow refuses a prompt longer than this (see
// scripts/orchestrator-common-prompt.js), and an organisation may store a
// master prompt of exactly this length.
const MAX_MODEL_PROMPT_LENGTH = 32000;

/** The master prompt plus the hints of the apps that are available. A hint
 *  that would push the prompt over the limit of the workflow is left out:
 *  the organisation's own prompt always goes first. */
function withAppHints(prompt, { anonimiseren = false, vertaler = false, altTeksten = false, vergelijken = false } = {}, limit = MAX_MODEL_PROMPT_LENGTH) {
  let result = prompt;
  for (const hint of [anonimiseren && ANONIMISEREN_HINT, vertaler && VERTALER_HINT, altTeksten && ALT_TEKSTEN_HINT, vergelijken && VERGELIJKEN_HINT]) {
    if (hint && result.length + 2 + hint.length <= limit) result += `\n\n${hint}`;
  }
  return result;
}

module.exports = { ANONIMISEREN_HINT, VERTALER_HINT, ALT_TEKSTEN_HINT, VERGELIJKEN_HINT, MAX_MODEL_PROMPT_LENGTH, withAppHints };
