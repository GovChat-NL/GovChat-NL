"use strict";

/**
 * Scores how well each policy instrument fits a case, with the scoring of
 * the Instrumentenkiezer.
 *
 * A case is described by five answers. A profile is what the
 * instrumentenkoffer of the live template says about one instrument, and
 * liveProfiles of instrument-repository.js reads the profiles.
 *
 * For each answer an instrument gets points from 0 to 100. The points say
 * how well the profile of the instrument fits that answer. The score of the
 * instrument is the weighted average of the five.
 */

const { HttpError } = require("../shared/errors");
const { INTERVENTION_REASONS, LEGAL_BASES, ROLES, STAKEHOLDERS } = require("./instrument-format");

// =====================================================================
// The rules of the scoring
// =====================================================================

// How heavily the points for each answer count in the score, in percent.
const WEIGHTS = { steering: 30, role: 24, intervention_reasons: 22, legal_basis: 14, stakeholders: 10 };

// How heavy each role is, as a number from 0 to 100. Every role in ROLES
// has a number.
const ROLE_LEVELS = { faciliteren: 20, stimuleren: 45, regisseren: 70, reguleren: 95 };

// How active each answer about steering is, as a number from 0 to 100.
// `steering` in a profile is the same kind of number for an instrument.
const STEERING_LEVELS = { zeer_passief: 0, passief: 25, neutraal: 50, actief: 75, zeer_actief: 100 };

const LEGAL_BASIS_POINTS = {
  same: 100,
  // The case has both legal bases and the instrument has one of the two.
  caseHasBoth: 85,
  // The instrument has both legal bases and the case has one of the two.
  instrumentHasBoth: 80,
  different: 25,
};

// The points of an instrument that is meant for none of the chosen
// stakeholders. The stakeholders alone then never push an instrument far down.
const LOWEST_STAKEHOLDERS_POINTS = 35;

// The points for an answer that was not given. Every instrument gets the
// same points, so that answer does not change the order.
const POINTS_WITHOUT_ANSWER = 60;
const POINTS_WITHOUT_ROLE = 50;

// The answer about steering the scoring assumes when that answer was not
// given. It gives each instrument its own points, so unlike the points
// above it does change the order.
const STEERING_WITHOUT_ANSWER = "neutraal";

// =====================================================================
// The points for each of the five answers
// =====================================================================

/** 100 points for two equal numbers, and one point less for every point of
 *  difference between the two. */
function pointsForDifference(level, otherLevel) {
  return 100 - Math.abs(level - otherLevel);
}

/** The profile has the points for each reason. More than one chosen reason
 *  gives the average. */
function interventionReasonsPoints(chosenReasons, profile) {
  if (!chosenReasons.length) return POINTS_WITHOUT_ANSWER;

  const total = chosenReasons.reduce((sum, reason) => sum + profile.intervention_reasons[reason], 0);
  return Math.round(total / chosenReasons.length);
}

/**
 * The points for the role the province takes in the case.
 *
 * ROLE_LEVELS gives every role a number. The points are 100 minus the
 * difference between the number of the chosen role and the number of the
 * role of the instrument.
 *
 * Example: the case has "regisseren", which is 70. The instrument has
 * "stimuleren", which is 45. The difference is 25, so the points are 75.
 *
 * An instrument with two roles gets the points of its nearest role.
 */
function rolePoints(chosenRole, profile) {
  if (!chosenRole) return POINTS_WITHOUT_ROLE;

  const pointsForEachRole = profile.roles.map((role) => pointsForDifference(ROLE_LEVELS[chosenRole], ROLE_LEVELS[role]));
  return Math.max(...pointsForEachRole);
}

/**
 * The points for how actively the province wants to steer in the case.
 *
 * STEERING_LEVELS gives every answer about steering a number. A profile
 * has such a number for the instrument, in `steering`. The points are 100
 * minus the difference between the two numbers.
 *
 * Example: the case has "passief", which is 25. The instrument has 38. The
 * difference is 13, so the points are 87.
 */
function steeringPoints(chosenSteering, profile) {
  return pointsForDifference(STEERING_LEVELS[chosenSteering], profile.steering);
}

/** The same legal basis gives the most points. A case or an instrument
 *  with both legal bases still fits for the larger part. */
function legalBasisPoints(chosenBasis, profile) {
  if (!chosenBasis) return POINTS_WITHOUT_ANSWER;

  if (chosenBasis === profile.legal_basis) return LEGAL_BASIS_POINTS.same;
  if (chosenBasis === "beide") return LEGAL_BASIS_POINTS.caseHasBoth;
  if (profile.legal_basis === "beide") return LEGAL_BASIS_POINTS.instrumentHasBoth;
  return LEGAL_BASIS_POINTS.different;
}

/** 100 points when the instrument is meant for all chosen stakeholders, and
 *  fewer points for a smaller share of the chosen stakeholders. */
function stakeholdersPoints(chosenStakeholders, profile) {
  if (!chosenStakeholders.length) return POINTS_WITHOUT_ANSWER;

  const reached = chosenStakeholders.filter((stakeholder) => profile.stakeholders.includes(stakeholder));
  const share = reached.length / chosenStakeholders.length;

  // Every instrument starts with the lowest points. The share decides how
  // much of the rest up to 100 is added. With 35 as the lowest points:
  // - none of the chosen stakeholders gives 35 + 0 * 65 = 35
  // - half of the chosen stakeholders gives 35 + 0.5 * 65 = 67.5, rounded to 68
  // - all chosen stakeholders give 35 + 1 * 65 = 100
  return Math.round(LOWEST_STAKEHOLDERS_POINTS + share * (100 - LOWEST_STAKEHOLDERS_POINTS));
}

// =====================================================================
// From the points to the score
// =====================================================================

function weightedAverage(points) {
  const total = Object.entries(WEIGHTS).reduce((sum, [answer, weight]) => sum + points[answer] * weight, 0);
  return Math.round(total / 100);
}

function scoreInstrument(profile, answers) {
  const points = {
    intervention_reasons: interventionReasonsPoints(answers.intervention_reasons, profile),
    role: rolePoints(answers.role, profile),
    steering: steeringPoints(answers.steering, profile),
    legal_basis: legalBasisPoints(answers.legal_basis, profile),
    stakeholders: stakeholdersPoints(answers.stakeholders, profile),
  };

  return {
    id: profile.id,
    has_description: profile.has_description,
    instrument_id: profile.instrument_id,
    instrument: profile.instrument,
    category: profile.category,
    score: weightedAverage(points),
    points,
  };
}

/** An answer as a list: no value, one value or a list of values. */
function listOf(answer) {
  return [].concat(answer ?? []);
}

/** The five answers in the form the scoring works with. An answer that was
 *  not given is left out, or is an empty list. Throws when an answer has a
 *  value the scoring does not know. */
function checkAnswers(answers) {
  // The values the scoring knows for each answer.
  const knownValues = {
    intervention_reasons: INTERVENTION_REASONS,
    role: ROLES,
    steering: Object.keys(STEERING_LEVELS),
    legal_basis: LEGAL_BASES,
    stakeholders: STAKEHOLDERS,
  };

  for (const [answer, known] of Object.entries(knownValues)) {
    const unknown = listOf(answers[answer]).filter((value) => !known.includes(value));
    if (unknown.length) {
      throw new HttpError(400, `Unknown value for ${answer}: ${unknown.join(", ")}. Choose from: ${known.join(", ")}`);
    }
  }

  return {
    intervention_reasons: listOf(answers.intervention_reasons),
    role: answers.role,
    steering: answers.steering,
    legal_basis: answers.legal_basis,
    stakeholders: listOf(answers.stakeholders),
  };
}

/**
 * The instruments with their score for a case, the best fit first.
 *
 * `answers` describes the case. Every answer may be left out.
 * - `intervention_reasons`: why the government should intervene, one or more of INTERVENTION_REASONS
 * - `role`: the role the province takes, one of ROLES
 * - `steering`: how actively the province wants to steer, one of the answers in STEERING_LEVELS
 * - `legal_basis`: one of LEGAL_BASES
 * - `stakeholders`: one or more of STAKEHOLDERS
 *
 * Returns `{ answers, assumedAnswers, instruments }`.
 * - `answers` are the five answers as they were given. An answer that was
 *   not given is left out, or is an empty list.
 * - `assumedAnswers` are the answers the scoring assumed for the answers
 *   that were not given. That is the answer about steering, or none.
 * - `instruments` has for each instrument `{ rank, id, has_description, instrument_id, instrument, category, score, points }`.
 *   `id` and `has_description` come from the profile as they are. `rank`
 *   is the place of the instrument in the order, and the best fit has 1. Instruments with the same score keep the order of `profiles`.
 *   `score` is from 0 to 100. `points` has the points for each of the five
 *   answers, which say why the instrument fits or does not.
 */
function scoreInstruments(profiles, answers = {}) {
  const checkedAnswers = checkAnswers(answers);

  const assumedAnswers = checkedAnswers.steering ? {} : { steering: STEERING_WITHOUT_ANSWER };
  const usedAnswers = { ...checkedAnswers, ...assumedAnswers };
  const instruments = profiles
    .map((profile) => scoreInstrument(profile, usedAnswers))
    .sort((a, b) => b.score - a.score)
    .map((instrument, index) => ({ rank: index + 1, ...instrument }));

  return { answers: checkedAnswers, assumedAnswers, instruments };
}

module.exports = { WEIGHTS, scoreInstruments };
