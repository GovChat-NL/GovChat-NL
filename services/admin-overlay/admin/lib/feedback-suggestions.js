'use strict';
// Feedbacksuggesties in de chat (docs/feedbacksuggesties.md, #442). De instellingen
// staan bij Inzicht → Waardering (insights-settings.js); dit bestand publiceert alleen
// wat de browser nodig heeft: aan of uit en hoe vaak per gesprek. Zonder inloggen op te
// vragen, dus zonder iets anders dan die twee waarden.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PUBLISHED = 'feedback-suggestions.json';

function publicFeedbackSuggestions(values) {
  if (!values || values.suggestionsEnabled !== true) return { version: 1, enabled: false };
  return { version: 1, enabled: true, maxPerConversation: values.suggestionsPerConversation };
}

function createFeedbackSuggestionPublisher({ settings, publishDir }) {
  // Wordt elke minuut aangeroepen; schrijft alleen als er iets is veranderd.
  function write(value) {
    const content = `${JSON.stringify(value, null, 2)}\n`;
    try { if (fs.readFileSync(path.join(publishDir, PUBLISHED), 'utf8') === content) return; } catch { /* bestaat nog niet */ }
    fs.mkdirSync(publishDir, { recursive: true });
    const temporary = path.join(publishDir, `.${PUBLISHED}-${crypto.randomUUID()}.tmp`);
    try {
      fs.writeFileSync(temporary, content, { encoding: 'utf8', mode: 0o644, flag: 'wx' });
      fs.renameSync(temporary, path.join(publishDir, PUBLISHED));
    } finally { fs.rmSync(temporary, { force: true }); }
  }
  // Zijn de opgeslagen instellingen onleesbaar, dan gaat de suggestie uit: liever geen
  // kaart dan een kaart die de beheerder niet bedoelde.
  function publish() {
    let value;
    try { value = publicFeedbackSuggestions(settings.values()); }
    catch (error) { write({ version: 1, enabled: false }); throw error; }
    write(value);
    return value;
  }
  return { publish };
}

module.exports = { PUBLISHED, publicFeedbackSuggestions, createFeedbackSuggestionPublisher };
