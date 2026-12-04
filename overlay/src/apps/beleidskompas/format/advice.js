// Reading the structure of a report: its sections, verdicts, progress and
// disclaimer. Does not touch the page.

import { withoutMarkers } from "./citations.js";
import { progressLevel } from "./progress.js";

/** A report has a fixed structure (composeAnswerText in
 *  agents/beleidskompas/shared.js): an optional demo warning, then "## "
 *  sections, of which public and provincial interest start with
 *  "Oordeel: ...", and after a "---" line the disclaimer. It is taken apart
 *  here so the step card can show the verdicts as badges instead of one
 *  block of text. Returns null when the text does not have that structure
 *  (an error message, for example). */
export function parseAdvice(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;

  let body = raw;
  let disclaimer = "";
  const sepIdx = body.lastIndexOf("\n---\n");
  if (sepIdx > -1) {
    disclaimer = body.slice(sepIdx + 5).trim();
    body = body.slice(0, sepIdx);
  }

  const intro = [];
  const sections = [];
  let current = null;
  body.split("\n").forEach((line) => {
    const heading = /^#{2,6}\s*(.+)$/.exec(line);
    if (heading) {
      // A heading is shown as plain text, without markers.
      current = { heading: withoutMarkers(heading[1]).trim(), lines: [] };
      sections.push(current);
      return;
    }
    (current ? current.lines : intro).push(line);
  });
  if (!sections.length) return null;

  const introText = intro.join("\n").trim();
  return {
    isDemo: introText.startsWith("⚠️"),
    disclaimer,
    // "**Voortgang:** 75%" in the report: how far the substep is, shown as a pill next to the title.
    progress: (/^\**Voortgang:?\**\s*(\d{1,3})\s*%/im.exec(body) || [])[1] || "",
    sections: sections.map((s) => {
      let sectionText = s.lines.join("\n").trim();
      const verdictMatch = /^\**Oordeel:?\**\s*(.+)$/im.exec(sectionText);
      if (verdictMatch) sectionText = sectionText.replace(verdictMatch[0], "").trim();
      // The percentage in the Voortgang section is not shown: its level is.
      const progressMatch = /^\**Voortgang:?\**\s*(\d{1,3})\s*%.*$/im.exec(sectionText);
      if (progressMatch) sectionText = sectionText.replace(progressMatch[0], "").trim();
      return {
        heading: s.heading,
        text: sectionText,
        // The verdict is shown as a badge, without bold and markers.
        verdict: verdictMatch ? withoutMarkers(verdictMatch[1].replaceAll("*", "")).trim() : "",
        level: progressMatch ? progressLevel(progressMatch[1]) : null,
      };
    }),
  };
}

export function verdictClass(verdict) {
  const v = String(verdict || "").toLowerCase();
  if (v.startsWith("ja")) return "is-yes";
  if (v.startsWith("nee")) return "is-no";
  return "is-unclear";
}
