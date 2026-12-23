"use strict";

/** The endpoint an agent in n8n asks which instruments fit a case. */

const { HttpError } = require("../shared/errors");
const { requireToken } = require("../shared/internal-token");
const { createRoute } = require("../shared/route");
const { requireTool } = require("../shared/tool-access");
const { WEIGHTS, scoreInstruments } = require("./score");

/**
 * `getRepository` gives the instrument repository, or nothing while the
 * database is not ready. `getTemplates` gives the template repository, which
 * tells whether the step may use the tool. The endpoint reads the profiles of the live
 * template with every request, so a change in the instrumentenkoffer is
 * used at once.
 */
function mount(app, { internalToken, getRepository, getTemplates }) {
  const route = createRoute(app, { requireAuth: requireToken(internalToken), get: getRepository, failure: "Scoring the instruments failed" });

  // The body has the answers about the case, as scoreInstruments takes them.
  // The answer has:
  // - `instruments`: every instrument with its score, the best fit first
  // - `answers`: the answers about the case, as they were given
  // - `assumed_answers`: the answers the scoring assumed for the answers
  //   that were not given
  // - `weights`: how heavily the points for each answer count in the score
  //   of an instrument, in percent
  route("post", "/api/beleidskompas/instruments/score", async (repository, req, res) => {
    await requireTool(getTemplates(), req.body, "instrument_score");
    const profiles = await repository.liveProfiles();
    if (!profiles.length) {
      throw new HttpError(409, "The live template has no instruments. An administrator adds them in the Instrumentenkoffer of the template.");
    }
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
