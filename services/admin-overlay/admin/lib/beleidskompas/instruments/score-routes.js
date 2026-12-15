"use strict";

/** The endpoint an agent in n8n asks which instruments fit a case. */

const { HttpError } = require("../shared/errors");
const { requireToken } = require("../shared/internal-token");
const { createRoute } = require("../shared/route");
const { WEIGHTS, checkAnswers, scoreInstruments } = require("./score");

// How many instruments the endpoint returns when the request does not ask
// for a number. An agent reads every instrument the endpoint returns, and
// the instruments far down the order do not fit the case.
const DEFAULT_LIMIT = 10;

/**
 * `getProfiles` gives the instrument profiles. The endpoint asks for the
 * profiles with every request, so a new profiles file is used without a
 * restart of the service.
 */
function mount(app, { internalToken, getProfiles }) {
  const route = createRoute(app, { requireAuth: requireToken(internalToken), get: getProfiles, failure: "Scoring the instruments failed" });

  // The body has the answers about the case, as scoreInstruments takes them,
  // and optionally `limit`: how many instruments to return. The answer has:
  // - `instruments`: the best fitting instruments
  // - `answers`: the answers about the case the scores are calculated with
  // - `weights`: how heavily the points for each answer count in the score
  //   of an instrument, in percent
  route("post", "/api/beleidskompas/instruments/score", async (profiles, req, res) => {
    const { limit = DEFAULT_LIMIT, ...answers } = req.body || {};
    if (!Number.isInteger(limit) || limit < 1) throw new HttpError(400, "limit must be a whole number of 1 or more");

    const checkedAnswers = checkAnswers(answers);
    const instruments = scoreInstruments(profiles, checkedAnswers);
    res.json({ instrument_count: instruments.length, answers: checkedAnswers, weights: WEIGHTS, instruments: instruments.slice(0, limit) });
  });
}

module.exports = { mount };
