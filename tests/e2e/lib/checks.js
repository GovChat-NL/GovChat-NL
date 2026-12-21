'use strict';
/**
 * Beoordeelt één beurt van een scenario. Alle controles zijn hard (geen model
 * dat meekijkt): tools, tekst en wat het nepmodel van de keten terugkreeg.
 */

function check(name, ok, detail = '') {
  return { check: name, ok: Boolean(ok), detail: ok ? '' : String(detail).slice(0, 300) };
}

/**
 * @param {object} turn       de beurt uit het scenariobestand
 * @param {object} result     samenvatting van het LibreChat-antwoord
 * @param {object[]} requests de verzoeken die het nepmodel voor deze beurt zag (leeg bij een echt model)
 * @param {'stub'|'model'} mode
 * @param {string} expectedText het antwoord dat het nepmodel moest geven (alleen bij stub)
 */
function evaluateTurn({ turn, result, requests = [], mode, expectedText = null }) {
  const expect = turn.expect || {};
  const checks = [];
  checks.push(check('antwoord compleet', result.completed, 'geen eindbericht ontvangen'));
  checks.push(check('geen foutmelding in het antwoord', result.errors.length === 0, result.errors.join(' | ')));

  const called = result.tools.map((tool) => tool.name);
  if (Array.isArray(expect.tools)) {
    const same = mode === 'stub'
      ? JSON.stringify(called) === JSON.stringify(expect.tools)
      : expect.tools.every((name) => called.includes(name));
    checks.push(check(`tools aangeroepen: ${expect.tools.join(', ') || 'geen'}`, same, `aangeroepen: ${called.join(', ') || 'geen'}`));
  }
  for (const name of expect.forbid || []) {
    checks.push(check(`tool niet aangeroepen: ${name}`, !called.includes(name), `aangeroepen: ${called.join(', ')}`));
  }
  for (const part of expect.answer_contains || []) {
    checks.push(check(`antwoord bevat "${part}"`, result.text.includes(part), result.text));
  }

  const specific = expect[mode] || {};
  if (specific.answer_pattern) {
    checks.push(check(`antwoord past op /${specific.answer_pattern}/`, new RegExp(specific.answer_pattern, 'i').test(result.text), result.text));
  }

  if (mode === 'stub') {
    const main = requests.filter((request) => !request.aside && !request.unsupported);
    const last = main[main.length - 1];
    checks.push(check('keten bereikte het model', main.length > 0, 'het nepmodel kreeg geen verzoek'));
    checks.push(check('keten gebruikte een bekende koppeling',
      requests.every((request) => !request.unsupported),
      requests.filter((request) => request.unsupported).map((request) => request.path).join(', ')));
    if (expectedText !== null) {
      checks.push(check('antwoord van het model komt ongewijzigd aan', result.text.trim() === expectedText.trim(), result.text));
    }
    const offered = last ? last.tools : [];
    for (const name of specific.tools_offered || []) {
      checks.push(check(`tool aangeboden aan het model: ${name}`, offered.includes(name), `aangeboden: ${offered.join(', ')}`));
    }
    const toolResults = last ? last.messages.filter((message) => message.role === 'tool').map((message) => message.content) : [];
    if (specific.tool_result_pattern) {
      const pattern = new RegExp(specific.tool_result_pattern, 'i');
      checks.push(check(`toolresultaat past op /${specific.tool_result_pattern}/`,
        toolResults.length > 0 && toolResults.every((content) => pattern.test(content)), toolResults.join(' | ') || 'geen toolresultaat'));
    }
    const history = last ? last.messages.map((message) => message.content).join('\n') : '';
    for (const part of specific.history_contains || []) {
      checks.push(check(`model kreeg eerdere beurt mee: "${part}"`, history.includes(part), 'niet gevonden in het verzoek aan het model'));
    }
    if (specific.system_prompt) {
      checks.push(check('model kreeg de systeemprompt', Boolean(last) && last.messages.some((message) => message.role === 'system' && message.content.length > 50), 'geen systeembericht'));
    }
  }
  return checks;
}

/** Controleert de vorm van een scenariobestand; geeft een lijst fouten. */
function validateScenario(scenario) {
  const errors = [];
  if (!scenario || typeof scenario !== 'object') return ['scenario is geen object'];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(scenario.id || '')) errors.push('id ontbreekt of heeft ongeldige tekens');
  if (typeof scenario.beschrijving !== 'string' || !scenario.beschrijving) errors.push('beschrijving ontbreekt');
  if (!Array.isArray(scenario.turns) || !scenario.turns.length) return [...errors, 'turns ontbreekt'];
  scenario.turns.forEach((turn, index) => {
    const where = `beurt ${index + 1}`;
    if (typeof turn.user !== 'string' || !turn.user) errors.push(`${where}: user ontbreekt`);
    const steps = turn.stub && turn.stub.steps;
    if (!Array.isArray(steps) || !steps.length) errors.push(`${where}: stub.steps ontbreekt`);
    else if (typeof steps[steps.length - 1].text !== 'string') errors.push(`${where}: de laatste stap moet tekst zijn`);
    if (!turn.expect || typeof turn.expect !== 'object') errors.push(`${where}: expect ontbreekt`);
    for (const mode of ['stub', 'model']) {
      const pattern = turn.expect && turn.expect[mode] && (turn.expect[mode].answer_pattern || turn.expect[mode].tool_result_pattern);
      if (pattern) { try { new RegExp(pattern); } catch { errors.push(`${where}: ongeldig patroon voor ${mode}`); } }
    }
  });
  return errors;
}

// Sommige scenario's halen echte gegevens op bij een openbare bron (CBS, wetten.overheid.nl,
// PDOK). Is die bron even onbereikbaar, dan zegt het hulpmiddel dat zelf met een van deze
// foutcodes. Alleen dan mag de run het scenario opnieuw proberen; elke andere fout telt meteen.
const SOURCE_DOWN = /\b(SOURCE_UNAVAILABLE|UPSTREAM_TIMEOUT)\b/;
function sourceWasUnavailable(result) {
  if (!result || result.ok) return false;
  return result.turns.some((turn) => turn.checks.some((item) => !item.ok && SOURCE_DOWN.test(String(item.detail || ''))));
}

module.exports = { evaluateTurn, validateScenario, sourceWasUnavailable };
