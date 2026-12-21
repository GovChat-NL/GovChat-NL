// The scores of the instruments in the chat: the card the page draws for a
// message that holds what "Instrumentenkiezer" returned.

import { escapeAttr, escapeHTML } from "../../../shared/html.js";

// The kind of the message that holds the scores (shownInChatAs in
// agents/beleidskompas/tools/instrument-score.js).
export const INSTRUMENT_SCORES_KIND = "instrumenten";

// How many instruments the card shows at first, and how many a click on
// "Toon nog" adds.
const SHOWN_PER_STEP = 5;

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
 *  - `explanation`: what the user reads about the tool above the scores,
 *    as `{ title, paragraphs }`. Null for scores that were stored without
 *    an explanation.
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
  const hasScore = (instrument) => instrument && instrument.instrument && Number.isFinite(instrument.score);
  const instruments = Array.isArray(output?.instruments) ? output.instruments.filter(hasScore) : [];
  if (!instruments.length) return null;

  const hasParagraphs = Array.isArray(output.explanation?.paragraphs);

  return {
    explanation: hasParagraphs ? output.explanation : null,
    instruments,
    answers: output.answers || {},
    assumedAnswers: output.assumed_answers || {},
    weights: output.weights || {},
  };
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
 *    does get its bar, because those points differ per instrument.
 *
 *  The tooltip of the line stands at the number. */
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

  const name = given ? answer.label : `${answer.label}<span class="gc-bk-score-empty">niet ingevuld</span>`;
  const bar = hasPoints
    ? `<progress class="gc-bk-score-bar" max="100" value="${points}" aria-hidden="true"></progress>`
    : '<span class="gc-bk-score-bar is-empty" aria-hidden="true"></span>';

  return `
    <div data-tip="${escapeAttr(tooltip.join(" "))}">
      <dt>${name}</dt>
      <dd>${bar}<span class="gc-bk-score-value" data-tip-at>${hasPoints ? points : "–"}</span></dd>
    </div>`;
}

/** The name of an instrument on the card. Two instruments can have the
 *  same name, and each of them then gets its category behind the name. */
function nameOnCard(instrument, instruments) {
  const sharesName = instruments.some((other) => other !== instrument && other.instrument === instrument.instrument);
  return sharesName && instrument.category ? `${instrument.instrument} (${instrument.category})` : instrument.instrument;
}

/** One instrument: its place in the order, its name and its score, and
 *  behind a click how well it fits each answer. An instrument with a
 *  description in the Instrumentenkoffer also gets its name as a button
 *  there, which opens the description. Scores stored before the
 *  Instrumentenkoffer have no `id` and no `has_description`.
 *
 *  - `index` is the place of the instrument in the list, starting at 0.
 *  - `shown` is how many instruments the card shows. */
function instrumentHTML(instrument, index, shown, scores) {
  const name = escapeHTML(nameOnCard(instrument, scores.instruments));
  const points = answersByWeight(scores.weights)
    .filter((answer) => Number.isFinite(instrument.points?.[answer.name]))
    .map((answer) => pointsHTML(answer, instrument, scores))
    .join("");
  const description = instrument.id != null && instrument.has_description === true
    ? `<button type="button" class="gc-bk-score-describe" data-open-instrument="${escapeAttr(String(instrument.id))}">${name}</button>`
    : "";
  return `
    <li${index < shown ? "" : " hidden"}>
      <details class="gc-bk-score">
        <summary>
          <span class="gc-bk-score-place">${index + 1}</span>
          <span class="gc-bk-score-name">${name}</span>
          <progress class="gc-bk-score-bar" max="100" value="${instrument.score}" aria-hidden="true"></progress>
          <span class="gc-bk-score-value">${instrument.score}</span>
        </summary>
        ${description}
        <dl class="gc-bk-score-points">${points}</dl>
      </details>
    </li>`;
}

/** The text of the button that shows more instruments. `hiddenCount` is
 *  how many instruments the card does not show yet. */
function showMoreLabel(hiddenCount) {
  const added = Math.min(SHOWN_PER_STEP, hiddenCount);
  return `Toon nog ${added} ${added === 1 ? "instrument" : "instrumenten"}`;
}

/** The card with the scores: what the tool says about itself, the answers
 *  the scores are calculated with, the best fitting instruments and a
 *  button that shows more of them.
 *  `shown` is how many instruments the card shows. */
export function instrumentScoresHTML(scores, shown = SHOWN_PER_STEP) {
  const { explanation, instruments, answers, assumedAnswers, weights } = scores;
  const hiddenCount = Math.max(instruments.length - shown, 0);
  const explanationHTML = explanation
    ? `<div class="gc-bk-scores-title">${escapeHTML(explanation.title)}</div>${explanation.paragraphs.map((paragraph) => `<p class="gc-bk-scores-note">${escapeHTML(paragraph)}</p>`).join("")}`
    : "";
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
      ${explanationHTML}
      <div class="gc-bk-scores-title">Gerekend met</div>
      <dl class="gc-bk-scores-answers">${answerRows}</dl>
      <div class="gc-bk-scores-title">Uitkomst van de berekening</div>
      <p class="gc-bk-scores-note">Een score van 0 tot 100 geeft aan hoe goed een instrument bij de vijf antwoorden aansluit. Klik op een instrument voor de punten per antwoord. Houd de muis op een antwoord om te zien hoe zwaar het meeweegt.</p>
      <ol class="gc-bk-scores-list">${instruments.map((instrument, index) => instrumentHTML(instrument, index, shown, scores)).join("")}</ol>
      ${instruments.length > SHOWN_PER_STEP
        ? `<div class="gc-bk-scores-more">
             <button type="button" data-show-instruments="more"${hiddenCount ? "" : " hidden"}>${showMoreLabel(hiddenCount)}</button>
             <button type="button" data-show-instruments="fewer"${shown > SHOWN_PER_STEP ? "" : " hidden"}>Inklappen</button>
           </div>`
        : ""}
    </div>`;
}

/** Shows more or fewer instruments on the card after a click on one of the
 *  two buttons below the list. Returns how many instruments the card shows
 *  after the click, or null for a click anywhere else.
 *
 *  - "Toon nog" adds the next instruments to the instruments the card shows.
 *  - "Inklappen" goes back to the instruments the card shows at first. */
export function showInstrumentsOnClick(target) {
  const button = target.closest("[data-show-instruments]");
  if (!button) return null;

  const card = button.closest(".gc-bk-scores");
  const items = [...card.querySelectorAll(".gc-bk-scores-list > li")];
  const shownBefore = items.filter((item) => !item.hidden).length;
  const shown = button.dataset.showInstruments === "more" ? Math.min(shownBefore + SHOWN_PER_STEP, items.length) : SHOWN_PER_STEP;
  items.forEach((item, index) => {
    item.hidden = index >= shown;
  });

  const hiddenCount = items.length - shown;
  const more = card.querySelector('[data-show-instruments="more"]');
  more.hidden = hiddenCount === 0;
  more.textContent = showMoreLabel(hiddenCount);
  card.querySelector('[data-show-instruments="fewer"]').hidden = shown === SHOWN_PER_STEP;
  return shown;
}
