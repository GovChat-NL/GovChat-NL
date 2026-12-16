// The scores of the instruments in the chat: the card the page draws for a
// message that holds what "Passende instrumenten berekenen" returned.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";

// The kind of the message that holds the scores (shownInChatAs in
// agents/beleidskompas/tools/instrument-score.js).
export const INSTRUMENT_SCORES_KIND = "instrumenten";

// How many instruments the card shows before "Toon meer".
const SHOWN_AT_FIRST = 5;

// The five answers the scores are calculated with, in the order of the card.
// `name` is the name the tool has for the answer: in the answers, in the
// points of an instrument and in the weights.
const ANSWERS = [
  { label: "Reden voor overheidsinterventie", name: "intervention_reasons" },
  { label: "Rol", name: "role" },
  { label: "Sturing", name: "steering" },
  { label: "Wettelijke basis", name: "legal_basis" },
  { label: "Belanghebbenden", name: "stakeholders" },
];

/** The scores a message of the chat holds, or null when the message is
 *  not about the scores or holds none. The page then shows the message as
 *  text.
 *
 *  - `instruments`: the instruments with their score and points per answer
 *  - `answers`: the answers as they were given. Empty for scores that were
 *    stored without the answers.
 *  - `assumedAnswers`: the answers the tool assumed for the answers that
 *    were not given
 *  - `weights`: how heavily the points for each answer count in a score, in
 *    percent. Empty for scores that were stored without the weights. */
export function readInstrumentScores(message) {
  if (message.kind !== INSTRUMENT_SCORES_KIND) return null;
  const output = message.data;
  const instruments = Array.isArray(output?.instruments) ? output.instruments.filter((i) => i && i.instrument && Number.isFinite(i.score)) : [];
  return instruments.length ? { instruments, answers: output.answers || {}, assumedAnswers: output.assumed_answers || {}, weights: output.weights || {} } : null;
}

/** An answer for reading. "zeer_actief" becomes "zeer actief", and the
 *  values of a list get a comma and a space between them. Empty for an
 *  answer that was not given. */
function answerText(value) {
  return [].concat(value ?? [])
    .map((part) => String(part).replaceAll("_", " ").trim())
    .filter(Boolean)
    .join(", ");
}

/** The answers in the order of the card: the answer that counts most in
 *  the score first. */
function answersByWeight(weights) {
  return [...ANSWERS].sort((a, b) => (weights[b.name] || 0) - (weights[a.name] || 0));
}

/** The line of one answer below an instrument: how well the instrument
 *  fits the answer, as a bar and a number.
 *
 *  - An answer that was not given gets an empty bar, because every
 *    instrument then has the same points.
 *  - An answer that was not given and for which the tool assumed an answer
 *    does get its bar, because those points differ per instrument. */
function pointsHTML(answer, instrument, { answers, assumedAnswers, weights }) {
  const given = Boolean(answerText(answers[answer.name]));
  const assumed = answerText(assumedAnswers[answer.name]);
  const hasPoints = given || Boolean(assumed);
  const points = instrument.points[answer.name];
  const weight = weights[answer.name];

  const tooltip = [];
  if (weight) tooltip.push(`${answer.label} telt voor ${weight}% mee in de score.`);
  if (!given && assumed) tooltip.push(`Dit antwoord is niet ingevuld. Er is gerekend met ${assumed}.`);
  if (!given && !assumed) tooltip.push("Dit antwoord is niet ingevuld. Elk instrument krijgt er dan evenveel punten voor.");

  // The tooltip of the line stands at the name of the answer.
  const label = `<span data-tip-at>${answer.label}</span>`;
  const name = given ? label : `${label}<span class="gc-bk-score-empty">niet ingevuld</span>`;
  const bar = hasPoints
    ? `<progress class="gc-bk-score-bar" max="100" value="${points}" aria-hidden="true"></progress>`
    : '<span class="gc-bk-score-bar is-empty" aria-hidden="true"></span>';

  return `
    <div data-tip="${escapeAttr(tooltip.join(" "))}">
      <dt>${name}</dt>
      <dd>${bar}<span class="gc-bk-score-value">${hasPoints ? points : "–"}</span></dd>
    </div>`;
}

/** One instrument: its name and score, and behind a click how well it fits
 *  each answer. */
function instrumentHTML(instrument, scores) {
  const points = answersByWeight(scores.weights)
    .filter((answer) => Number.isFinite(instrument.points?.[answer.name]))
    .map((answer) => pointsHTML(answer, instrument, scores))
    .join("");
  return `
    <li>
      <details class="gc-bk-score">
        <summary>
          <span class="gc-bk-score-name">${escapeHTML(instrument.instrument)}</span>
          <progress class="gc-bk-score-bar" max="100" value="${instrument.score}" aria-hidden="true"></progress>
          <span class="gc-bk-score-value">${instrument.score}</span>
        </summary>
        <dl class="gc-bk-score-points">${points}</dl>
      </details>
    </li>`;
}

/** The card with the scores: the best fitting instruments first, the rest
 *  behind "Toon meer", and the answers the scores are calculated with. */
export function instrumentScoresHTML(scores) {
  const { instruments, answers, assumedAnswers, weights } = scores;
  const first = instruments.slice(0, SHOWN_AT_FIRST);
  const rest = instruments.slice(SHOWN_AT_FIRST);
  const lines = (list) => list.map((instrument) => instrumentHTML(instrument, scores)).join("");
  const answerRows = answersByWeight(weights)
    .map((answer) => {
      const given = answerText(answers[answer.name]);
      const assumed = answerText(assumedAnswers[answer.name]);
      const notGiven = assumed ? `niet ingevuld, gerekend met ${assumed}` : "niet ingevuld";
      return `<div${given ? "" : ' class="is-empty"'}><dt>${answer.label}</dt><dd>${escapeHTML(given || notGiven)}</dd></div>`;
    })
    .join("");
  return `
    <div class="gc-bk-scores">
      <div class="gc-bk-scores-title">Uitkomst van de berekening</div>
      <p class="gc-bk-scores-note">Een score van 0 tot 100 zegt hoe goed een instrument bij de casus past. Het is een indicatie en geen besluit. Klik op een instrument om te zien hoe goed het bij elk antwoord past. Houd de muis op een antwoord om te zien hoe zwaar het meetelt.</p>
      <ol class="gc-bk-scores-list">${lines(first)}</ol>
      ${rest.length
        ? `<details class="gc-bk-scores-more">
             <summary><span class="gc-bk-when-closed">Toon nog ${rest.length} instrumenten</span><span class="gc-bk-when-open">Toon minder</span></summary>
             <ol class="gc-bk-scores-list" start="${first.length + 1}">${lines(rest)}</ol>
           </details>`
        : ""}
      <div class="gc-bk-scores-title">Gerekend met</div>
      <dl class="gc-bk-scores-answers">${answerRows}</dl>
    </div>`;
}
