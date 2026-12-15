"use strict";

// Grafiektool: valideert een grafiekspecificatie en geeft het markdownblok terug dat de chat tekent.
// Geen bronaanvragen, geen opslag en geen uitvoering van code: alleen controle en normalisatie.
const { ToolError } = require("./utility-common");
const { validateChartSpec, toMarkdown, isSpecProblem, TYPES, FENCE } = require("./chart-spec");

const INSTRUCTION = "Neem het veld markdown exact en volledig over in je antwoord, op de plek waar de grafiek moet staan. Wijzig het blok niet en herhaal de cijfers niet als losse tabel, tenzij de gebruiker daarom vraagt.";

function chartTool(body) {
  let spec;
  try { spec = validateChartSpec(body); } catch (error) {
    if (isSpecProblem(error)) throw new ToolError("INVALID_INPUT", error.message);
    throw error;
  }
  return { ok: true, tool: "chart", type: spec.type, markdown: toMarkdown(spec), instructie: INSTRUCTION };
}

module.exports = { chartTool, INSTRUCTION, TYPES, FENCE };
