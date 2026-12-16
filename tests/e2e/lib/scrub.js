'use strict';
/**
 * Houdt geheime waarden uit alles wat de testrun naar buiten brengt.
 *
 * `createScrubber` vervangt elke bekende geheime waarde (ook base64- en
 * URL-gecodeerd) door een vaste markering. `findLeaks` is de eindcontrole:
 * die meldt welke geheimen toch nog in een tekst staan, zonder de waarde te tonen.
 */
const MIN_LENGTH = 8;
const MASK = '[VERBORGEN]';

function variants(value) {
  const text = String(value);
  const bytes = Buffer.from(text, 'utf8');
  return [...new Set([
    text,
    bytes.toString('base64'),
    bytes.toString('base64').replace(/=+$/, ''),
    bytes.toString('base64url'),
    encodeURIComponent(text),
  ])].filter((item) => item.length >= MIN_LENGTH);
}

/** Maakt van {NAAM: waarde} een lijst die te korte of lege waarden overslaat. */
function secretList(secrets) {
  return Object.entries(secrets || {})
    .filter(([, value]) => typeof value === 'string' && value.length >= MIN_LENGTH)
    .map(([name, value]) => ({ name, forms: variants(value) }));
}

function createScrubber(secrets) {
  // Langste vorm eerst, zodat een geheim dat een ander geheim bevat heel verdwijnt.
  const forms = secretList(secrets).flatMap((item) => item.forms).sort((a, b) => b.length - a.length);
  return (text) => {
    let result = String(text);
    for (const form of forms) result = result.split(form).join(MASK);
    return result;
  };
}

/** Geeft de namen (nooit de waarden) van geheimen die in de tekst voorkomen. */
function findLeaks(text, secrets) {
  const haystack = String(text);
  return secretList(secrets)
    .filter((item) => item.forms.some((form) => haystack.includes(form)))
    .map((item) => item.name);
}

module.exports = { MASK, MIN_LENGTH, createScrubber, findLeaks, variants };
