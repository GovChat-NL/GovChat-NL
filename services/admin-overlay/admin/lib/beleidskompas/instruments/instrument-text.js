"use strict";

/**
 * The description of an instrument (its sections) as plain text for a model.
 * Each section is its label and title on one line, marked with # for its
 * depth, then its pieces in order, then its sub-sections.
 */

const NO_DESCRIPTION = "Er is geen beschrijving van dit instrument opgeslagen.";

function pieceText(piece) {
  switch (piece.type) {
    case "text": return piece.text;
    case "list": return piece.items.map((item, i) => (piece.ordered ? `${i + 1}. ${item}` : `- ${item}`)).join("\n");
    case "table": return [piece.header, ...piece.rows].map((row) => row.join(" | ")).join("\n");
    case "image": return `[Afbeelding: ${piece.caption || piece.file}]`;
    case "note": return `Opmerking: ${piece.text}`;
    default: return "";
  }
}

function sectionsText(sections, depth) {
  return sections.flatMap((section) => [
    `${"#".repeat(depth)} ${[section.label, section.title].filter(Boolean).join(" ")}`,
    ...section.pieces.map(pieceText).filter(Boolean),
    ...sectionsText(section.sections || [], depth + 1),
  ]);
}

function instrumentText(sections) {
  return sections.length ? sectionsText(sections, 1).join("\n") : NO_DESCRIPTION;
}

module.exports = { instrumentText };
