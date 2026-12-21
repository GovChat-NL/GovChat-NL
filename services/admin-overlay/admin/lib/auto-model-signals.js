"use strict";

// Kenmerken van een gesprek voor de keuze Auto (docs/orchestrator-model-choice.md).
//
// Deze ene functie draait in n8n, in het knooppunt dat de modelkeuze opvraagt:
// scripts/orchestrator-auto-model-workflow.js zet de broncode letterlijk in de
// workflow. Ze mag daarom niets van buiten gebruiken: geen require, geen
// variabelen uit dit bestand.
//
// De functie geeft alleen getallen terug: lengtes, aantallen en of bepaalde
// woorden voorkomen. De tekst van het gesprek gaat niet mee naar GovChat Admin.

function autoModelSignals(messages) {
  // Woorden die wijzen op redeneren of afwegen: het zwaarste model.
  const heavy = /\b(analyseer|analyse|analyseren|vergelijk|vergelijking|onderbouw|onderbouwing|beoordeel|beoordeling|afweging|afwegen|voor- en nadelen|voors en tegens|redeneer|redenering|stap voor stap|scenario|scenario's|risicoanalyse|strategie|strategisch|juridisch|rechtmatig|rechtmatigheid|toets|toetsen|bewijs|beargumenteer|kritisch|grondig|diepgaand|complex|ingewikkeld|adviseer|advies over|consequenties|gevolgen van|impactanalyse|business case|beleidsopties|doorreken)\b/;
  // Woorden die wijzen op schrijven of bewerken van langere tekst: het middelste model.
  const medium = /\b(samenvat|samenvatting|vat samen|schrijf|herschrijf|herschrijven|opstellen|stel op|concept|brief|notitie|memo|verslag|rapport|plan van aanpak|uitwerken|werk uit|leg uit waarom|toelichting|vertaal|vertaling|tabel|overzicht van|structureer|formuleer|presentatie|agenda|notulen|code|script|formule)\b/;
  const list = Array.isArray(messages) ? messages : [];
  const signals = { turns: 0, chars: 0, maxChars: 0, totalChars: 0, attachments: 0, images: 0, heavy: 0, medium: 0, lastHeavy: false, lastMedium: false };
  for (const message of list) {
    if (!message || typeof message !== "object") continue;
    let text = "";
    let attachments = 0;
    let images = 0;
    if (typeof message.content === "string") text = message.content;
    else if (Array.isArray(message.content)) {
      for (const part of message.content) {
        if (!part || typeof part !== "object") continue;
        if (part.type === "text") { if (typeof part.text === "string") text += (text ? "\n" : "") + part.text; }
        else if (part.type === "image_url" || part.type === "image") images += 1;
        else if (typeof part.type === "string") attachments += 1;
      }
    }
    signals.totalChars += text.length;
    if (message.role !== "user") continue;
    const lower = text.toLowerCase();
    const isHeavy = heavy.test(lower);
    const isMedium = medium.test(lower);
    signals.turns += 1;
    signals.chars = text.length;
    if (text.length > signals.maxChars) signals.maxChars = text.length;
    signals.attachments += attachments;
    signals.images += images;
    if (isHeavy) signals.heavy += 1;
    if (isMedium) signals.medium += 1;
    signals.lastHeavy = isHeavy;
    signals.lastMedium = isMedium;
  }
  return signals;
}

module.exports = { autoModelSignals };
