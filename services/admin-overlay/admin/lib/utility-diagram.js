"use strict";

// Diagramtool: valideert de specificatie van een procesdiagram of beslisboom en geeft het
// markdownblok terug dat de chat tekent. Geen bronaanvragen, geen opslag en geen uitvoering
// van code: alleen controle en normalisatie.
const { ToolError } = require("./utility-common");
const { validateDiagramSpec, toMarkdown, isSpecProblem, KINDS, FENCE } = require("./diagram-spec");

const INSTRUCTION = "Neem het veld markdown exact en volledig over in je antwoord, op de plek waar het diagram moet staan. Wijzig het blok niet en herhaal de stappen niet als losse lijst, tenzij de gebruiker daarom vraagt. Noem kort welke aannames je hebt gedaan als de beschrijving onvolledig was.";

function diagramTool(body) {
  let spec;
  try { spec = validateDiagramSpec(body); } catch (error) {
    if (isSpecProblem(error)) throw new ToolError("INVALID_INPUT", error.message);
    throw error;
  }
  return { ok: true, tool: "diagram", stappen: spec.stappen.length, pijlen: spec.pijlen.length, markdown: toMarkdown(spec), instructie: INSTRUCTION };
}

module.exports = { diagramTool, INSTRUCTION, KINDS, FENCE };
