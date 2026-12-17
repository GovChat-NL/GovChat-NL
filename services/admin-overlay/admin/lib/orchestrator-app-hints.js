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

/** The master prompt plus the hints of the apps that are available. */
function withAppHints(prompt, { anonimiseren = false } = {}) {
  return anonimiseren ? `${prompt}\n\n${ANONIMISEREN_HINT}` : prompt;
}

module.exports = { ANONIMISEREN_HINT, withAppHints };
