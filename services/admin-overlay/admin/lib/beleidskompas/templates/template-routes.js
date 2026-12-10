"use strict";

/** The endpoints of the template editor: templates, their versions, the live
 *  version and the settings. */

const { HttpError } = require("../shared/errors");
const { createRoute } = require("../shared/route");

// A step id is a property name in the n8n expressions of the orchestrator, so no dash.
const STEP_ID = /^[a-z][a-z0-9_]{0,31}$/;

function mount(app, { requireAuth, getRepository, getService, normalizeFlow, defaultFlow, publishLive, afterDeploy = async () => {}, syncProblem = () => "" }) {
  const failure = "Template request failed";
  const repositoryRoute = createRoute(app, { requireAuth, get: getRepository, failure });
  const serviceRoute = createRoute(app, { requireAuth, get: getService, failure });
  const flow = (input) => {
    if (!input || typeof input !== "object" || !Array.isArray(input.steps) || !input.steps.length) throw new HttpError(400, "Een template heeft minstens één stap nodig");
    const stepIds = input.steps.map((step) => String(step?.id ?? "").trim());
    const badStep = stepIds.find((id) => !STEP_ID.test(id));
    if (badStep !== undefined) throw new HttpError(400, `Stap-id "${badStep}" is ongeldig: kleine letters, cijfers en _, beginnend met een letter, hoogstens 32 tekens`);
    const duplicateStep = stepIds.find((id, i) => stepIds.indexOf(id) !== i);
    if (duplicateStep) throw new HttpError(400, `Stap-id ${duplicateStep} wordt meer dan één keer gebruikt`);
    const normalized = normalizeFlow(input);
    // Reports and feedback are stored by substep id. The editor gives every substep one, so a
    // substep without an id comes from a hand-edited import.
    const ids = input.steps.flatMap((step) => (step?.substeps || []).map((sub) => String(sub?.id || "").trim()));
    if (ids.some((id) => !id)) throw new HttpError(400, "Elke substap heeft een id nodig");
    const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
    if (duplicate) throw new HttpError(400, `Substap-id ${duplicate} wordt meer dan één keer gebruikt`);
    return normalized;
  };

  repositoryRoute("get", "/api/beleidskompas/state", async (repository, req, res) => {
    res.json({ ok: true, state: { ...await repository.getState(), default_flow: defaultFlow(), workflow_sync_problem: syncProblem() } });
  });
  repositoryRoute("post", "/api/beleidskompas/templates", async (repository, req, res) => {
    const template = await repository.createTemplate(req.body?.name, flow(req.body?.flow ?? defaultFlow()));
    res.status(201).json({ ok: true, template });
  });
  repositoryRoute("post", "/api/beleidskompas/templates/:templateId/versions", async (repository, req, res) => {
    const version = await repository.saveVersion(req.params.templateId, flow(req.body?.flow), req.body?.note);
    res.status(201).json({ ok: true, version });
  });
  repositoryRoute("post", "/api/beleidskompas/templates/:templateId/versions/:versionId/deploy", async (repository, req, res) => {
    const live = await repository.deployVersion(req.params.templateId, req.params.versionId, publishLive);
    await afterDeploy(live); // After the commit; never throws.
    res.json({ ok: true, live });
  });
  repositoryRoute("delete", "/api/beleidskompas/templates/:templateId", async (repository, req, res) => {
    await repository.deleteTemplate(req.params.templateId);
    res.json({ ok: true });
  });
  repositoryRoute("post", "/api/beleidskompas/settings", async (repository, req, res) => {
    const input = req.body || {};
    const settings = {};
    if (Object.hasOwn(input, "retention_days")) {
      const days = Number(input.retention_days);
      if (!Number.isInteger(days) || days < 1) throw new HttpError(400, "Het aantal bewaardagen moet een positief geheel getal zijn");
      settings.retention_days = days;
    }
    for (const key of ["enforce_source_citation", "require_human_validation"]) {
      if (Object.hasOwn(input, key)) {
        if (typeof input[key] !== "boolean") throw new HttpError(400, `${key} must be a boolean`);
        settings[key] = input[key];
      }
    }
    if (Object.hasOwn(input, "default_model")) settings.default_model = String(input.default_model).trim() || "govchat-default";
    res.json({ ok: true, settings: await repository.saveSettings(settings) });
  });
  serviceRoute("get", "/api/beleidskompas/templates/:templateId/export", async (service, req, res) => {
    res.json(await service.exportTemplate(req.params.templateId, req.query.version));
  });
  serviceRoute("post", "/api/beleidskompas/import", async (service, req, res) => {
    const template = await service.importTemplate({ ...req.body, flow: flow(req.body?.flow) });
    res.status(201).json({ ok: true, template });
  });
}

module.exports = { mount };
