'use strict';

// Algemene antwoordregels van de orkestrator, los van één tool:
// - bij een verwijzing die op meer dan één onderdeel kan slaan eerst kort controleren;
// - bij een opdracht die niet (helemaal) kan, nooit alleen "dat kan niet" zeggen, maar het
//   dichtstbijzijnde nuttige doen. Een bijgevoegd document is daarbij geen afbeelding.
// De regels staan in de technische laag, zodat een eigen organisatieprompt ze niet wegneemt.
// Ze gelden ook voor het directe antwoord op een bijgevoegde afbeelding (vision).

const MARKER = '[ANTWOORDREGELS]';
const RULE = `${MARKER} Dubbelzinnige verwijzing: verwijst de gebruiker naar een nummer of onderdeel, zoals “punt 5”, “die laatste” of “het tweede”, dat in het gesprek op meer dan één plek of nummeringsniveau kan slaan (bijvoorbeeld onderdeel 5 van een document en fase 5 in een lijst binnen dat onderdeel), en verschilt het antwoord daardoor wezenlijk, kies dan niet stilzwijgend één betekenis. Stel één korte controlevraag die de mogelijkheden noemt, bijvoorbeeld: “Bedoel je onderdeel 5 als geheel, of fase 5 daarbinnen?” Is één betekenis duidelijk het waarschijnlijkst, dan mag je die beantwoorden, maar zeg dan in één zin welke betekenis je hebt aangenomen. Opdracht die je niet of niet helemaal kunt uitvoeren: antwoord nooit alleen met een melding dat iets niet kan, niet beschikbaar is of uitgeschakeld is. Zeg in één zin precies wat je niet kunt en doe meteen het dichtstbijzijnde nuttige: lever de inhoud in de chat, geef een lijst met de verschillen of wijzigingen, beschrijf hoe de gebruiker het zelf doet, of stel één gerichte verduidelijkingsvraag. Een bijgevoegd document (PDF, Word-bestand of tekst) is geen afbeelding. Een verzoek om tekst in een document te markeren, te kleuren, te vergelijken of aan te passen is een tekstopdracht: gebruik daarvoor geen afbeeldingstool en noem afbeeldingen maken of bewerken niet als reden. Je kunt een bijgevoegd bestand niet zelf wijzigen of opgemaakt terugsturen, en in de chat kun je geen kleur aanbrengen. Geef dan de gevraagde verschillen of wijzigingen als overzicht, met de betreffende passages letterlijk en vetgedrukt, en leg in één zin uit hoe de gebruiker ze in Word zelf markeert (tabblad Start, knop Tekstmarkeringskleur).`;

// Zoals scripts/apply-settings-visibility.js: een letterlijke tekst die in code wordt gezet,
// kan geen script of regel afsluiten.
function jsLiteral(value) {
  return JSON.stringify(value).replace(/[<>\/\u2028\u2029]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function wrapSystemMessage(system, rule) {
  if (!system.startsWith('={{') || !system.endsWith('}}')) throw new Error('Onbekende systeemprompt van de orkestrator');
  return `={{ (() => { const message = (${system.slice(3, -2).trim()}); const marker = message.match(/\\n\\[govchat-stream-id:[^\\]]+\\]$/); const rule = ${jsLiteral(' ' + rule)}; return marker ? message.slice(0, -marker[0].length) + rule + marker[0] : message + rule; })() }}`;
}

const VISION_PROMPT = "messages: [{ role: 'system', content: orchestratorPrompt }, ...normalizedMessages]";
const VISION_PROMPT_WITH_RULES = `messages: [{ role: 'system', content: orchestratorPrompt + ${jsLiteral('\n\n' + RULE)} }, ...normalizedMessages]`;

function applyAnswerRules(workflow) {
  const agent = workflow.nodes.find(node => node.id === 'AIAgentOrchestrator');
  const detector = workflow.nodes.find(node => node.id === 'DetectImageMessages');
  if (!agent || !detector) throw new Error('Orkestratortemplate mist vereiste nodes');
  const options = agent.parameters.options ||= {};
  const system = String(options.systemMessage || '');
  if (system.includes(MARKER) && !system.includes(RULE)) throw new Error('Andere versie van de antwoordregels gevonden; werk de generator bij');
  if (!system.includes(RULE)) options.systemMessage = wrapSystemMessage(system, RULE);
  const code = String(detector.parameters.jsCode || '');
  if (!code.includes(VISION_PROMPT_WITH_RULES)) {
    if (!code.includes(VISION_PROMPT)) throw new Error('Onbekende vision-aanroep in Detect Image Messages');
    detector.parameters.jsCode = code.replace(VISION_PROMPT, VISION_PROMPT_WITH_RULES);
  }
  return require('./internal-orchestrator-workflow').syncAgents(workflow);
}

module.exports = { MARKER, RULE, applyAnswerRules };

// Offline: past alleen de export in de repository aan, nooit een draaiende n8n.
if (require.main === module) {
  const fs = require('node:fs'), path = require('node:path');
  const filename = path.resolve(__dirname, '../agents/n8n/workflows/algemeen/orchestrator-litellm.json');
  const source = fs.readFileSync(filename, 'utf8');
  const data = JSON.parse(source);
  const workflow = Array.isArray(data) ? data[0] : data;
  const order = new Map(workflow.nodes.map((node, index) => [node.id, index]));
  const connectionOrder = Object.keys(workflow.connections || {});
  require('./orchestrator-image-edit-workflow').applyOrchestratorImageEdits(workflow);
  // Zelfde volgorde als de migratie bij het opstarten van n8n (n8n/bootstrap.js), zodat
  // de export en de geïnstalleerde workflow gelijk blijven.
  require('./internal-orchestrator-workflow').applyInternalWorkflows(data);
  require('./orchestrator-manual-workflow').applyManualTool(workflow);
  require('./internal-orchestrator-workflow').syncAgents(workflow);
  // De migratie zet nodes opnieuw neer; houd de volgorde van de export voor een leesbare diff.
  const rank = node => order.has(node.id) ? order.get(node.id) : order.size;
  workflow.nodes.sort((a, b) => rank(a) - rank(b));
  const connections = workflow.connections;
  workflow.connections = {};
  for (const name of [...connectionOrder, ...Object.keys(connections)]) if (name in connections) workflow.connections[name] = connections[name];
  fs.writeFileSync(filename, JSON.stringify(data, null, 2) + (source.endsWith('\n') ? '\n' : ''));
}

