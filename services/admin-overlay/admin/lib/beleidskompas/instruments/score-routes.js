"use strict";

/** The endpoint an agent in n8n asks which instruments fit a case. */

const { requireToken } = require("../shared/internal-token");
const { createRoute } = require("../shared/route");
const { WEIGHTS, scoreInstruments } = require("./score");

/**
 * `getProfiles` gives the instrument profiles. The endpoint asks for the
 * profiles with every request, so a new profiles file is used without a
 * restart of the service.
 */
function mount(app, { internalToken, getProfiles }) {
  const route = createRoute(app, { requireAuth: requireToken(internalToken), get: getProfiles, failure: "Scoring the instruments failed" });

  // The body has the answers about the case, as scoreInstruments takes them.
  // The answer has:
  // - `instruments`: every instrument with its score, the best fit first
  // - `answers`: the answers about the case, as they were given
  // - `assumed_answers`: the answers the scoring assumed for the answers
  //   that were not given
  // - `weights`: how heavily the points for each answer count in the score
  //   of an instrument, in percent
  route("post", "/api/beleidskompas/instruments/score", async (profiles, req, res) => {
    const scored = scoreInstruments(profiles, req.body);
    res.json({
      answers: scored.answers,
      assumed_answers: scored.assumedAnswers,
      weights: WEIGHTS,
      instruments: scored.instruments,
    });
  });
}

module.exports = { mount };
