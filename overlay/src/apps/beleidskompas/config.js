// The configuration of the Beleidskompas screen: the steps and substeps from
// the published configuration (else steps.json), the default texts around them, and how the published
// configuration (the app's entry in apps.json plus the step configuration)
// is merged with those.

// The short description of each step, shown on the card, the overview and
// in the step's explanation. The description in the published configuration
// replaces it; the explanation behind the info button comes only from the
// published configuration (the step's info). The prompt of a step is not
// public and never shows here. The steps themselves come from the published
// configuration, else steps.json.
//
// TODO: revisit these texts: whether they belong with the step list in
// steps.json (one file for everything the page knows about a step), or
// come from the admin environment like the rest, so nothing stays here.
const DEFAULT_STEP_TEXTS = {
  stap1: {
    short: "Bepaal probleem, publiek belang en provinciale legitimiteit.",
  },
  stap2: {
    short: "Kies passende rol(len): regulerend, regisserend, stimulerend, faciliterend.",
  },
  stap3: {
    short: "Weeg en vergelijk instrumenten met score en argumentatie.",
  },
  stap4: {
    short: "Adviseer sturing, toezicht, beheersing en verantwoording.",
  },
};

/** `stepsData` is steps.json: the steps with their substeps, generated from
 *  the step definitions in agents/beleidskompas/ (one list for the page and
 *  the workflows). It is the fallback when the published configuration
 *  carries no steps; the texts around the steps are optional. */
export function buildConfig(app, flowConfig, stepsData) {
  const cfg = {
    ...(app?.config && typeof app.config === "object" ? app.config : {}),
    ...(flowConfig && typeof flowConfig === "object" ? flowConfig : {}),
  };
  return {
    title: String(cfg.title || "").trim(),
    disclaimer: String(cfg.disclaimer || "").trim(),
    versionId: String(cfg.version_id || "").trim(),
    failureMarker: String(stepsData?.failure_marker || ""),
    warningMarker: String(stepsData?.warning_marker || ""),
    failureNoRetry: stepsData?.failure_no_retry || [],
    steps: buildSteps(cfg, stepsData),
  };
}

/** The steps with their substeps from the published configuration when it
 *  carries them (the admin's live template), otherwise from steps.json; the
 *  short description from the published configuration when it has one,
 *  otherwise from DEFAULT_STEP_TEXTS; the explanation (markdown) from the
 *  published configuration. */
function buildSteps(cfg, stepsData) {
  const configured = Array.isArray(cfg.steps) ? cfg.steps : [];
  if (configured.some((c) => c && Array.isArray(c.substeps) && c.substeps.length)) {
    return configured.map((step, idx) => shapeStep(step, idx, step));
  }
  const defined = Array.isArray(stepsData?.steps) ? stepsData.steps : [];
  if (!defined.length) throw new Error("steps.json ontbreekt of bevat geen stappen");
  return defined.map((step, idx) => {
    const id = String(step.id);
    const own = configured.find((c) => c && String(c.id || "").trim() === id) || configured[idx] || {};
    return shapeStep(step, idx, own);
  });
}

/** `step` gives id, nr, title and substeps; `own` the description and the info. */
function shapeStep(step, idx, own) {
  const id = String(step.id);
  const nr = Number(step.nr) || idx + 1;
  const texts = DEFAULT_STEP_TEXTS[id] || { short: "" };
  const substeps = Array.isArray(step.substeps) ? step.substeps : [];
  return {
    id,
    nr,
    title: String(step.title || "").trim(),
    // Same label rule as stepFromTemplate in agents/beleidskompas/template.js.
    substeps: substeps.map((s, i) => ({ id: String(s.id), label: `${nr}.${i + 1}`, title: String(s.title || "").trim() })),
    short: String(own.description || "").trim() || texts.short,
    info: String(own.info || "").trim(),
  };
}
