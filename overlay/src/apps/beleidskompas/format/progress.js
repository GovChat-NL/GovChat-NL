// The progress of a substep on the Beleidskompas screen, as a level.

// The levels of progress. A report holds a percentage
// ("**Voortgang:** 75%"); the page shows the level that percentage falls in,
// because a level says what it means and a number does not. `from` is the
// lowest percentage of a level, `filled` the number of filled blocks (of 3)
// under the step card, `hint` what to do next, shown after the level
// there, and `meaning` what the level says, in the tooltip of that line.
const PROGRESS_LEVELS = [
  {
    from: 90,
    id: "excellent",
    label: "Uitstekend",
    look: "is-yes",
    filled: 3,
    hint: "Je kunt door naar de volgende deelstap",
    meaning: "Uitstekend: er zijn geen of nauwelijks open vragen meer voor deze deelstap.",
  },
  {
    from: 75,
    id: "good",
    label: "Goed",
    look: "is-unclear",
    filled: 2,
    hint: "Beantwoord de open vragen onder Voortgang en werk opnieuw uit",
    meaning: "Goed: de belangrijkste informatie is er. Enkele open vragen kunnen de uitwerking nog verbeteren.",
  },
  {
    from: 0,
    id: "moderate",
    label: "Matig",
    look: "is-unclear",
    filled: 1,
    hint: "Beantwoord de open vragen onder Voortgang en werk opnieuw uit",
    meaning: "Matig: er ontbreekt nog veel informatie.",
  },
];

/** The level of a percentage from a report, or null without one. */
export function progressLevel(progress) {
  return progress === "" ? null : PROGRESS_LEVELS.find((level) => Number(progress) >= level.from);
}

/** The state of a substep. `report` is what the store says about its
 *  newest report (`{ progress, behind, isNew }`), or nothing when there is
 *  none. Returns `is`: "new" for a report the user did not open yet,
 *  "behind" for one to work out again, "ongoing" for one below Uitstekend,
 *  "done" for any other and "" without a report; the `look` of its block
 *  in the list of cases (green "is-yes", yellow "is-unclear", "" for
 *  grey); and the `text` that says it in words. */
export function substepStatus(report) {
  if (!report) return { is: "", look: "", text: "Niet gestart" };
  const level = progressLevel(report.progress ?? "");
  const is = report.isNew ? "new" : report.behind ? "behind" : level && level.id !== "excellent" ? "ongoing" : "done";
  return { is, look: is === "done" ? "is-yes" : "is-unclear", text: report.behind ? "Nieuwe informatie nog niet verwerkt" : level ? level.label : "Uitgewerkt" };
}
