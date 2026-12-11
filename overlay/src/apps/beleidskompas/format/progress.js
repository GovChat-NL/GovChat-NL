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
    hint: "Er zijn geen of nauwelijks open vragen meer voor deze deelstap.",
    part: '<circle cx="12" cy="12" r="9" fill="currentColor"/>',
  },
  {
    from: 75,
    id: "good",
    label: "Goed",
    look: "is-unclear",
    hint: "De belangrijkste informatie is er. Enkele open vragen kunnen de uitwerking nog verbeteren.",
    part: '<path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  },
  {
    from: 0,
    id: "moderate",
    label: "Matig",
    look: "is-unclear",
    hint: "Er ontbreekt nog veel informatie. Beantwoord de open vragen om deze deelstap te verbeteren.",
    part: '<path d="M12 12V3a9 9 0 0 1 9 9z" fill="currentColor"/>',
  },
];

/** The level of a percentage from a report, or null without one. */
export function progressLevel(progress) {
  return progress === "" ? null : PROGRESS_LEVELS.find((level) => Number(progress) >= level.from);
}

/** How far a substep is, for its block in the list of cases. `report` is
 *  what the store says about the newest report of the substep
 *  (`{ progress, behind }`), or nothing when there is none. Returns the
 *  `look` (green "is-yes", yellow "is-unclear", or "" for grey) and the
 *  `text` that says it in words. */
export function substepStatus(report) {
  if (!report) return { look: "", text: "Niet gestart" };
  if (report.behind) return { look: "is-unclear", text: "Nieuwe informatie nog niet verwerkt" };
  const level = progressLevel(report.progress ?? "");
  if (!level) return { look: "is-yes", text: "Uitgewerkt" };
  return { look: level.id === "excellent" ? "is-yes" : "is-unclear", text: level.label };
}

/** The icon of a level: a circle that is a quarter, half or fully filled. */
export function progressIconHTML(level) {
  return `<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/>${level.part}</svg>`;
}
