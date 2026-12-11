// The progress of a substep on the Beleidskompas screen, as a level.

// The levels of the progress pill. A report holds a percentage
// ("**Voortgang:** 75%"); the page shows the level that percentage falls in,
// because a level says what it means and a number does not. `from` is the
// lowest percentage of a level, `part` the filled part of its icon.
const PROGRESS_LEVELS = [
  {
    from: 90,
    id: "excellent",
    label: "Uitstekend",
    look: "is-yes",
    hint: "Uitstekend: er zijn geen of nauwelijks open vragen meer voor deze deelstap. Je kunt door naar de volgende deelstap.",
    part: '<circle cx="12" cy="12" r="9" fill="currentColor"/>',
  },
  {
    from: 75,
    id: "good",
    label: "Goed",
    look: "is-unclear",
    hint: "Goed: de belangrijkste informatie is er. Beantwoord in het gesprek de open vragen die in de uitwerking onder Voortgang staan en werk de deelstap opnieuw uit om Uitstekend te bereiken.",
    part: '<path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  },
  {
    from: 0,
    id: "moderate",
    label: "Matig",
    look: "is-unclear",
    hint: "Matig: er ontbreekt nog veel informatie. Beantwoord in het gesprek de open vragen die in de uitwerking onder Voortgang staan en werk de deelstap opnieuw uit om Uitstekend te bereiken.",
    part: '<path d="M12 12V3a9 9 0 0 1 9 9z" fill="currentColor"/>',
  },
];

/** The level of a percentage from a report, or null without one. */
export function progressLevel(progress) {
  return progress === "" ? null : PROGRESS_LEVELS.find((level) => Number(progress) >= level.from);
}

/** The icon of a level: a circle that is a quarter, half or fully filled. */
export function progressIconHTML(level) {
  return `<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>${level.part}</svg>`;
}
