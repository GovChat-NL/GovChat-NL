"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const defaultInstruments = require("../lib/beleidskompas/instruments/default-instruments.json");
const { checkInstrumentenkoffer } = require("../lib/beleidskompas/instruments/instrument-format");
const { mount } = require("../lib/beleidskompas/instruments/score-routes");

const TOKEN = "store-secret";

// The default instruments as liveProfiles of instrument-repository.js gives them.
const PROFILES = checkInstrumentenkoffer(defaultInstruments).instruments.map(({ instrument_id, name, category, profile }, index) => ({
  id: String(index + 1), has_description: index === 0, instrument_id, instrument: name, category, ...profile,
}));

/** Sends a request to the score endpoint as express would, and returns
 *  `{ status, body }` of the answer. `profiles` are what the live template
 *  has. */
async function post({ token, body, profiles = PROFILES, allowed: toolAllowed = true, checked = [] }) {
  let handlers;
  const repository = { liveProfiles: async () => profiles };
  const templates = { liveToolAllowed: async (...args) => { checked.push(args); return toolAllowed; } };
  mount({ post: (path, ...added) => { handlers = added; } }, { internalToken: TOKEN, getRepository: () => repository, getTemplates: () => templates });

  const answer = { status: 200, body: null };
  const res = {
    status(code) { answer.status = code; return res; },
    json(value) { answer.body = value; },
  };
  const req = { headers: token ? { authorization: `Bearer ${token}` } : {}, body };
  const [requireToken, run] = handlers;
  let allowed = false;
  requireToken(req, res, () => { allowed = true; });
  if (allowed) await run(req, res);
  return answer;
}

test("the score endpoint needs the store token and returns every instrument, the best fit first", async () => {
  const answers = { intervention_reasons: ["marktfalen"], role: "stimuleren", steering: "passief" };

  assert.equal((await post({ body: answers })).status, 401);

  const { status, body } = await post({ token: TOKEN, body: answers });
  const scores = body.instruments.map((instrument) => instrument.score);
  assert.equal(status, 200);
  assert.equal(body.instruments.length, PROFILES.length);
  // Each instrument carries the id and has_description of the live template.
  const first = body.instruments.find((instrument) => instrument.instrument_id === PROFILES[0].instrument_id);
  assert.deepEqual([first.id, first.has_description], ["1", true]);
  assert.ok(body.instruments.filter((instrument) => instrument !== first).every((instrument) => instrument.has_description === false));
  assert.deepEqual(body.instruments.slice(0, 3).map((instrument) => instrument.rank), [1, 2, 3]);
  // The answers come back as the scoring worked with them. An answer that was not given is left out or empty.
  assert.deepEqual(body.answers, { ...answers, legal_basis: undefined, stakeholders: [] });
  // The scoring assumes an answer about steering when that answer was not given.
  assert.deepEqual(body.assumed_answers, {});
  assert.deepEqual((await post({ token: TOKEN, body: { role: "stimuleren" } })).body.assumed_answers, { steering: "neutraal" });
  // The weights are percentages, one for each answer an instrument has points for.
  assert.deepEqual(Object.keys(body.weights).sort(), Object.keys(body.instruments[0].points).sort());
  assert.equal(Object.values(body.weights).reduce((sum, weight) => sum + weight, 0), 100);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));

  // A value the scoring does not know comes back with the values to choose from.
  const refused = await post({ token: TOKEN, body: { role: "loslaten" } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /role.*faciliteren/);
});

test("the score endpoint says so when the live template has no instruments", async () => {
  const { status, body } = await post({ token: TOKEN, body: { role: "stimuleren" }, profiles: [] });

  assert.equal(status, 409);
  assert.deepEqual(body, { error: "The live template has no instruments. An administrator adds them in the Instrumentenkoffer of the template." });
});

test("the score endpoint refuses a step that does not have the tool", async () => {
  const checked = [];
  const { status, body } = await post({ token: TOKEN, body: { step_id: "stap1", substep_id: "1.2", role: "stimuleren" }, allowed: false, checked });

  assert.equal(status, 403);
  assert.deepEqual(body, { error: "This tool is not available in this step or sub-step" });
  assert.deepEqual(checked, [["stap1", "1.2", "instrument_score"]]);
});
