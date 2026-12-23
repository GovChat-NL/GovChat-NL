"use strict";

const { logActivity } = require("../shared/activity");

/** The endpoints of the template editor: templates, their versions, the live
 *  version and the settings. */

const { HttpError } = require("../shared/errors");
const { createRoute } = require("../shared/route");
const { TOOLS, checkTools } = require("./flow-tools");

function mount(app, { requireAuth, getRepository, getService, normalizeFlow, defaultFlow, publishLive }) {
  const failure = "Template request failed";
  const repositoryRoute = createRoute(app, { requireAuth, get: getRepository, failure });
  const serviceRoute = createRoute(app, { requireAuth, get: getService, failure });
  const flow = (input) => {
    if (!input || typeof input !== "object" || !Array.isArray(input.steps)) throw new HttpError(400, "A template flow with steps is required");
    const normalized = normalizeFlow(input);
    // Reports and feedback are stored by substep id. The editor gives every substep one, so a
    // substep without an id comes from a hand-edited import.
    const ids = input.steps.flatMap((step) => (step?.substeps || []).map((sub) => String(sub?.id || "").trim()));
    if (ids.some((id) => !id)) throw new HttpError(400, "Elke substap heeft een id nodig");
    const duplicate = ids.find((id, i) => ids.indexOf(id) !== i);
    if (duplicate) throw new HttpError(400, `Substap-id ${duplicate} wordt meer dan één keer gebruikt`);
    checkTools(input);
    return normalized;
  };

  repositoryRoute("get", "/api/beleidskompas/state", async (repository, req, res) => {
    res.json({ ok: true, state: { ...await repository.getState(), default_flow: defaultFlow(), tools: TOOLS } });
  });
  // A new template may come without an instrumentenkoffer. A new version has to bring the one of the
  // version, so a save can never drop it by leaving the lists out.
  const koffer = ({ instruments, image_ids } = {}, required = false) => {
    if (required && !(Array.isArray(instruments) && Array.isArray(image_ids))) throw new HttpError(400, "Een versie opslaan vereist de instrumenten en afbeeldingen van de versie");
    return { instruments: Array.isArray(instruments) ? instruments : [], image_ids: Array.isArray(image_ids) ? image_ids : [] };
  };

  // "Opslaan als nieuw template"; from_template_id is the template whose library the new one copies.
  serviceRoute("post", "/api/beleidskompas/templates", async (service, req, res) => {
    const template = await service.copyTemplate(req.body?.name, flow(req.body?.flow ?? defaultFlow()), req.body?.from_template_id, koffer(req.body));
    logActivity("template.created", "admin", { template_id: template.id });
    res.status(201).json({ ok: true, template });
  });
  repositoryRoute("post", "/api/beleidskompas/templates/:templateId/versions", async (repository, req, res) => {
    const version = await repository.saveVersion(req.params.templateId, flow(req.body?.flow), req.body?.note, koffer(req.body, true));
    logActivity("template.version_saved", "admin", { template_id: req.params.templateId, version_id: version.id });
    res.status(201).json({ ok: true, version });
  });
  repositoryRoute("post", "/api/beleidskompas/templates/:templateId/versions/:versionId/deploy", async (repository, req, res) => {
    const live = await repository.deployVersion(req.params.templateId, req.params.versionId, publishLive);
    logActivity("template.published", "admin", { template_id: req.params.templateId, version_id: req.params.versionId });
    res.json({ ok: true, live });
  });
  repositoryRoute("delete", "/api/beleidskompas/templates/:templateId", async (repository, req, res) => {
    await repository.deleteTemplate(req.params.templateId);
    logActivity("template.deleted", "admin", { template_id: req.params.templateId });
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
    if (Object.hasOwn(input, "search_result_count")) {
      const count = Number(input.search_result_count);
      if (!Number.isInteger(count) || count < 1 || count > 20) throw new HttpError(400, "Het aantal zoekresultaten moet een geheel getal van 1 tot en met 20 zijn");
      settings.search_result_count = count;
    }
    if (Object.hasOwn(input, "search_min_similarity")) {
      const similarity = Number(input.search_min_similarity);
      if (!(similarity >= 0 && similarity <= 1)) throw new HttpError(400, "De minimale overeenkomst moet een getal van 0 tot en met 1 zijn");
      settings.search_min_similarity = similarity;
    }
    if (Object.hasOwn(input, "section_max_length")) {
      const length = Number(input.section_max_length);
      if (!Number.isInteger(length) || length < 1) throw new HttpError(400, "De maximale lengte van een sectie moet een positief geheel getal zijn");
      settings.section_max_length = length;
    }
    if (Object.hasOwn(input, "default_model")) settings.default_model = String(input.default_model).trim() || "govchat-default";
    res.json({ ok: true, settings: await repository.saveSettings(settings) });
  });
  serviceRoute("get", "/api/beleidskompas/templates/:templateId/export", async (service, req, res) => {
    res.json(await service.exportTemplate(req.params.templateId, req.query.version));
  });
  serviceRoute("post", "/api/beleidskompas/import", async (service, req, res) => {
    const template = await service.importTemplate({ ...req.body, flow: flow(req.body?.flow), image_ids: [] });
    logActivity("template.created", "admin", { template_id: template.id });
    res.status(201).json({ ok: true, template });
  });
}

module.exports = { mount };
