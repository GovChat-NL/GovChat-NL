// The scores of the instruments in the chat: the card the page draws for a
// message that holds what "Passende instrumenten berekenen" returned.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";

// The kind of the message that holds the scores (shownInChatAs in
// agents/beleidskompas/tools/instrument-score.js).
export const INSTRUMENT_SCORES_KIND = "instrumenten";

// How many instruments the card shows before "Toon meer".
const SHOWN_AT_FIRST = 5;

// The five answers the scores are calculated with, in the order of the card.
// - `points` is the name of the answer in the points of an instrument.
// - `input` is the name under which the model passed the answer to the tool.
const ANSWERS = [
  { label: "Reden voor overheidsinterventie", points: "intervention_reasons", input: "redenen" },
  { label: "Rol", points: "role", input: "rol" },
  { label: "Sturing", points: "steering", input: "sturing" },
  { label: "Wettelijke basis", points: "legal_basis", input: "wettelijke_basis" },
  { label: "Belanghebbenden", points: "stakeholders", input: "belanghebbenden" },
];

/** The scores a message of the chat holds, or null when the message is
 *  not about the scores or holds none. The page then shows the message as
 *  text.
 *
 *  - `instruments`: the instruments with their score and points per answer
 *  - `input`: the answers the model passed to the tool
 *  - `weights`: how heavily the points for each answer count in a score, in
 *    percent. Empty for scores that were stored without the weights. */
export function readInstrumentScores(message) {
  if (message.kind !== INSTRUMENT_SCORES_KIND) return null;
  const output = message.data?.output;
  const instruments = Array.isArray(output?.instruments) ? output.instruments.filter((i) => i && i.instrument && Number.isFinite(i.score)) : [];
  return instruments.length ? { instruments, input: message.data.input || {}, weights: output.weights || {} } : null;
}

/** An answer as the model passed it, for reading: "zeer_actief" becomes
 *  "zeer actief", and the values of a list get a comma and a space between
 *  them. Empty when the model left the answer empty, which it does for an
 *  answer it does not know. */
function answerText(value) {
  const values = Array.isArray(value) ? value : String(value || "").split(",");
  return values
    .map((part) => String(part).replaceAll("_", " ").trim())
    .filter(Boolean)
    .join(", ");
}

/** The answers in the order of the card: the answer that counts most in
 *  the score first. */
function answersByWeight(weights) {
  return [...ANSWERS].sort((a, b) => (weights[b.points] || 0) - (weights[a.points] || 0));
}

/** The line of one answer below an instrument: how well the instrument
 *  fits the answer, as a bar and a number. An answer that was not given
 *  gets an empty bar, because its points say nothing about the instrument. */
function pointsHTML(answer, instrument, { input, weights }) {
  const given = Boolean(answerText(input[answer.input]));
  const points = instrument.points[answer.points];
  const weight = weights[answer.points];

  const tooltip = [];
  if (weight) tooltip.push(`${answer.label} telt voor ${weight}% mee in de score.`);
  if (!given) tooltip.push("Dit antwoord is niet ingevuld. De berekening rekent dan met een neutrale waarde.");

  const name = given ? answer.label : `${answer.label}<span class="gc-bk-score-empty">niet ingevuld</span>`;
  const bar = given
    ? `<progress class="gc-bk-score-bar" max="100" value="${points}" aria-hidden="true"></progress>`
    : '<span class="gc-bk-score-bar is-empty" aria-hidden="true"></span>';

  return `
    <div title="${escapeAttr(tooltip.join(" "))}">
      <dt>${name}</dt>
      <dd>${bar}<span class="gc-bk-score-value">${given ? points : "–"}</span></dd>
    </div>`;
}

/** One instrument: its name and score, and behind a click how well it fits
 *  each answer. */
function instrumentHTML(instrument, scores) {
  const points = answersByWeight(scores.weights)
    .filter((answer) => Number.isFinite(instrument.points?.[answer.points]))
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
  const { instruments, input, weights } = scores;
  const first = instruments.slice(0, SHOWN_AT_FIRST);
  const rest = instruments.slice(SHOWN_AT_FIRST);
  const lines = (list) => list.map((instrument) => instrumentHTML(instrument, scores)).join("");
  const answers = answersByWeight(weights)
    .map((answer) => {
      const text = answerText(input[answer.input]);
      return `<div${text ? "" : ' class="is-empty"'}><dt>${answer.label}</dt><dd>${escapeHTML(text || "niet ingevuld")}</dd></div>`;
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
      <dl class="gc-bk-scores-answers">${answers}</dl>
    </div>`;
}
