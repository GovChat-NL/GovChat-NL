"use strict";

/** The endpoints of the instrumentenkoffer: those of the admin tab, and the
 *  two the Beleidskompas page reads the card of an instrument from. */

const { createRoute } = require("../shared/route");
const { requireUser } = require("../citations/citation-routes");
const { checkInstrumentenkoffer } = require("./instrument-format");

function sendImage(res, image) {
  res.setHeader("Content-Type", image.mime_type);
  res.setHeader("Content-Disposition", `inline; filename="${encodeURIComponent(image.filename)}"`);
  res.send(image.content);
}

/** `requireAuth` is the login of the admin UI, `resolveUser(req)` gives the
 *  LibreChat user of a request, or null. */
function mount(app, { requireAuth, resolveUser, getRepository }) {
  const failure = "Instrument request failed";
  const route = createRoute(app, { requireAuth, get: getRepository, failure });
  const userRoute = createRoute(app, { requireAuth: requireUser(resolveUser), get: getRepository, failure });

  route("get", "/api/beleidskompas/templates/:templateId/versions/:versionId/instruments", async (repository, req, res) => {
    await repository.requireVersion(req.params.templateId, req.params.versionId);
    res.json({ ok: true, instruments: await repository.versionInstruments(req.params.versionId) });
  });
  route("get", "/api/beleidskompas/templates/:templateId/versions/:versionId/instrument-images", async (repository, req, res) => {
    await repository.requireVersion(req.params.templateId, req.params.versionId);
    res.json({ ok: true, images: await repository.versionImages(req.params.versionId) });
  });
  route("get", "/api/beleidskompas/templates/:templateId/versions/:versionId/instruments/export", async (repository, req, res) => {
    await repository.requireVersion(req.params.templateId, req.params.versionId);
    const file = await repository.exportInstrumentenkoffer(req.params.versionId);
    res.setHeader("Content-Disposition", 'attachment; filename="instrumentenkoffer.json"');
    res.json(file);
  });
  route("post", "/api/beleidskompas/instruments/check", async (_repository, req, res) => {
    const { instruments } = checkInstrumentenkoffer({ instruments: req.body?.instruments || [] });
    res.json({ ok: true, instruments });
  });
  route("get", "/api/beleidskompas/instruments/:id", async (repository, req, res) => {
    res.json({ ok: true, instrument: await repository.getInstrument(req.params.id) });
  });

  route("post", "/api/beleidskompas/templates/:templateId/instrument-images", async (repository, req, res) => {
    res.status(201).json({ ok: true, image: await repository.uploadImage(req.params.templateId, req.body || {}) });
  });
  route("get", "/api/beleidskompas/instrument-images/:id/file", async (repository, req, res) => {
    sendImage(res, await repository.getImage(req.params.id));
  });

  userRoute("get", "/api/beleidskompas/my/instruments/:id", async (repository, req, res) => {
    res.json({ instrument: await repository.readInstrument(req.params.id) });
  });
  userRoute("get", "/api/beleidskompas/my/instrument-images/:id/file", async (repository, req, res) => {
    sendImage(res, await repository.getImage(req.params.id));
  });
}

module.exports = { mount };