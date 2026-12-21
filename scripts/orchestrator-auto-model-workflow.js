"use strict";

// Keuze Auto in de modelkiezer (docs/orchestrator-model-choice.md): het blok MODEL CHOICE in
// "Detect Image Messages" vraagt GovChat Admin welk LiteLLM-model bij de gekozen keuze hoort.
// Bij de keuze auto stuurt het blok kenmerken van het gesprek mee, zodat GovChat Admin het
// model kan kiezen. Dat zijn alleen getallen (lengtes, aantallen, of signaalwoorden
// voorkomen); de tekst van het gesprek gaat niet mee.
// Daarnaast gaat het gespreksnummer van LibreChat mee, zodat de chat onder het antwoord kan
// tonen welk model Auto koos. GovChat Admin onthoudt dat kort en alleen in het geheugen.
//
// De functie die de kenmerken berekent, staat in het beheerpaneel
// (services/admin-overlay/admin/lib/auto-model-signals.js) en wordt hier letterlijk in de
// workflow gezet. Wijzig je die functie, draai dan dit script opnieuw en commit het resultaat.
const { autoModelSignals } = require("../services/admin-overlay/admin/lib/auto-model-signals");
const { workflowFunctionSource } = require("./workflow-function-source");

const BLOCK_BEGIN = "// BEGIN MODEL CHOICE";
const BLOCK_END = "// END MODEL CHOICE";
const BLOCK = `${BLOCK_BEGIN}
// LibreChat Luna/Terra/Sol/Auto -> bridge ?model=<slot> -> GovChat Admin resolves the LiteLLM model
// (admin override > env > default; unknown/hidden/disabled -> default). Empty = env fallback
// in the chat model node, so an unreachable admin never blocks the conversation.
// Auto: GovChat Admin kiest het model op kenmerken van het gesprek. Alleen getallen en het
// gespreksnummer gaan mee, geen tekst. Gegenereerd door scripts/orchestrator-auto-model-workflow.js.
${workflowFunctionSource(autoModelSignals)}
let orchestratorModel = '';
try {
  const requestedSlot = String((isObj(raw.query) && raw.query.model) || '').trim().toLowerCase().slice(0, 32);
  let autoQuery = '';
  if (requestedSlot === 'auto') {
    const signals = autoModelSignals(messages);
    autoQuery = Object.keys(signals).map((key) => '&' + key + '=' + encodeURIComponent(String(signals[key]))).join('');
    const chat = String(payload.sessionId || '').trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(chat)) autoQuery += '&chat=' + chat;
  }
  const choice = await requestJson(overlayBaseUrl + '/api/internal/orchestrator/models?model=' + encodeURIComponent(requestedSlot) + autoQuery, {
    method: 'GET',
    timeoutMs: 5000,
    headers: { authorization: 'Bearer ' + promptToken, 'cache-control': 'no-store' },
  });
  const candidate = String((choice && choice.litellm_model) || '').trim();
  if (/^[A-Za-z0-9][A-Za-z0-9._:\\/-]{0,127}$/.test(candidate)) orchestratorModel = candidate;
} catch (_) {}
${BLOCK_END}`;

function applyAutoModel(workflow) {
  if (workflow.id !== "govchat-orchestrator-litellm") throw new Error("Alleen de GovChat-orkestrator mag worden aangepast");
  const detector = workflow.nodes.find((node) => node.id === "DetectImageMessages");
  if (!detector) throw new Error("Orkestratortemplate mist Detect Image Messages");
  const code = String(detector.parameters.jsCode || "");
  const begin = code.indexOf(BLOCK_BEGIN);
  const end = code.indexOf(BLOCK_END, begin);
  if (begin < 0 || end < 0) throw new Error("Blok MODEL CHOICE ontbreekt in Detect Image Messages; geen wijzigingen uitgevoerd");
  detector.parameters.jsCode = code.slice(0, begin) + BLOCK + code.slice(end + BLOCK_END.length);
  return workflow;
}

// Offline only: writes the repository export, never imports or publishes to n8n.
if (require.main === module) {
  const fs = require("node:fs"), path = require("node:path");
  const filename = path.resolve(__dirname, "../agents/n8n/workflows/algemeen/orchestrator-litellm.json");
  const data = JSON.parse(fs.readFileSync(filename, "utf8"));
  for (const workflow of Array.isArray(data) ? data : [data]) applyAutoModel(workflow);
  fs.writeFileSync(filename, JSON.stringify(data, null, 2) + "\n");
}

module.exports = { BLOCK, BLOCK_BEGIN, BLOCK_END, applyAutoModel };
