// The configuration of the Beleidskompas screen: the steps and substeps from
// the published configuration, and how the published configuration (the
// app's entry in apps.json plus the step configuration) is merged.
//
// The published configuration is the live template of the admin. The prompt
// of a step is not public and never shows here.

/** `markers` is orchestrator-markers.json: how the page recognises a failure
 *  or a warning in an answer of the orchestrator. */
export function buildConfig(app, flowConfig, markers) {
  const cfg = {
    ...(app?.config && typeof app.config === "object" ? app.config : {}),
    ...(flowConfig && typeof flowConfig === "object" ? flowConfig : {}),
  };
  return {
    title: String(cfg.title || "").trim(),
    disclaimer: String(cfg.disclaimer || "").trim(),
    versionId: String(cfg.version_id || "").trim(),
    failureMarker: String(markers?.failure_marker || ""),
    warningMarker: String(markers?.warning_marker || ""),
    failureNoRetry: markers?.failure_no_retry || [],
    steps: buildSteps(cfg),
  };
}

/** The steps with their substeps from the published configuration, with the
 *  short description and the explanation (markdown) of each step. */
function buildSteps(cfg) {
  const steps = Array.isArray(cfg.steps) ? cfg.steps : [];
  if (!steps.some((step) => step && Array.isArray(step.substeps) && step.substeps.length)) {
    throw new Error("er staat geen template met stappen live");
  }
  return steps.map(shapeStep);
}

function shapeStep(step, idx) {
  const nr = Number(step.nr) || idx + 1;
  const substeps = Array.isArray(step.substeps) ? step.substeps : [];
  return {
    id: String(step.id),
    nr,
    title: String(step.title || "").trim(),
    // Same label rule as stepFromTemplate in agents/beleidskompas/template.js.
    substeps: substeps.map((s, i) => ({ id: String(s.id), label: `${nr}.${i + 1}`, title: String(s.title || "").trim() })),
    short: String(step.description || "").trim(),
    info: String(step.info || "").trim(),
  };
}
