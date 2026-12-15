"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const { readInstrumentProfiles } = require("../lib/beleidskompas/instruments/instrument-profiles");
const { mount } = require("../lib/beleidskompas/instruments/score-routes");

const TOKEN = "store-secret";

/** Sends a request to the score endpoint as express would, and returns
 *  `{ status, body }` of the answer. */
async function post({ token, body }) {
  let handlers;
  mount({ post: (path, ...added) => { handlers = added; } }, { internalToken: TOKEN, getProfiles: readInstrumentProfiles });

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

test("the score endpoint needs the store token and returns the best fitting instruments", async () => {
  const answers = { intervention_reasons: ["marktfalen"], role: "stimuleren", steering: "passief" };

  assert.equal((await post({ body: answers })).status, 401);

  const { status, body } = await post({ token: TOKEN, body: answers });
  const scores = body.instruments.map((instrument) => instrument.score);
  assert.equal(status, 200);
  assert.equal(body.instrument_count, readInstrumentProfiles().length);
  assert.equal(body.instruments.length, 10);
  // The answers come back as the scoring worked with them. An answer that was not given is left out or empty.
  assert.deepEqual(body.answers, { ...answers, legal_basis: undefined, stakeholders: [] });
  // The scoring assumes an answer about steering when that answer was not given.
  assert.deepEqual(body.assumed_answers, {});
  assert.deepEqual((await post({ token: TOKEN, body: { role: "stimuleren" } })).body.assumed_answers, { steering: "neutraal" });
  // The weights are percentages, one for each answer an instrument has points for.
  assert.deepEqual(Object.keys(body.weights).sort(), Object.keys(body.instruments[0].points).sort());
  assert.equal(Object.values(body.weights).reduce((sum, weight) => sum + weight, 0), 100);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a));

  assert.equal((await post({ token: TOKEN, body: { ...answers, limit: 3 } })).body.instruments.length, 3);

  // A value the scoring does not know comes back with the values to choose from.
  const refused = await post({ token: TOKEN, body: { role: "loslaten" } });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /role.*faciliteren/);
});
