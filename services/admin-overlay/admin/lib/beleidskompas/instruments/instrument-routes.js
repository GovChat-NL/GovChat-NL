"use strict";

/** The endpoints of the instrumentenkoffer: those of the admin tab, and the
 *  two the Beleidskompas page reads the card of an instrument from. */

const { createRoute } = require("../shared/route");
const { requireUser } = require("../citations/citation-routes");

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

  route("get", "/api/beleidskompas/templates/:templateId/instruments", async (repository, req, res) => {
    res.json({ ok: true, instruments: await repository.listInstruments(req.params.templateId) });
  });
  route("post", "/api/beleidskompas/templates/:templateId/instruments", async (repository, req, res) => {
    res.status(201).json({ ok: true, instrument: await repository.addInstrument(req.params.templateId, req.body) });
  });
  route("put", "/api/beleidskompas/templates/:templateId/instruments/order", async (repository, req, res) => {
    await repository.setOrder(req.params.templateId, req.body?.ids);
    res.json({ ok: true });
  });
  route("post", "/api/beleidskompas/templates/:templateId/instruments/import", async (repository, req, res) => {
    res.json({ ok: true, ...await repository.importLibrary(req.params.templateId, req.body) });
  });
  route("get", "/api/beleidskompas/instruments/:id", async (repository, req, res) => {
    res.json({ ok: true, instrument: await repository.getInstrument(req.params.id) });
  });
  route("put", "/api/beleidskompas/instruments/:id", async (repository, req, res) => {
    res.json({ ok: true, instrument: await repository.replaceInstrument(req.params.id, req.body) });
  });
  route("delete", "/api/beleidskompas/instruments/:id", async (repository, req, res) => {
    await repository.removeInstrument(req.params.id);
    res.json({ ok: true });
  });

  route("get", "/api/beleidskompas/templates/:templateId/instrument-images", async (repository, req, res) => {
    res.json({ ok: true, images: await repository.listImages(req.params.templateId) });
  });
  route("post", "/api/beleidskompas/templates/:templateId/instrument-images", async (repository, req, res) => {
    res.status(201).json({ ok: true, image: await repository.uploadImage(req.params.templateId, req.body || {}) });
  });
  route("get", "/api/beleidskompas/instrument-images/:id/file", async (repository, req, res) => {
    sendImage(res, await repository.getImage(req.params.id));
  });
  route("delete", "/api/beleidskompas/instrument-images/:id", async (repository, req, res) => {
    await repository.removeImage(req.params.id);
    res.json({ ok: true });
  });

  userRoute("get", "/api/beleidskompas/my/instruments/:id", async (repository, req, res) => {
    res.json({ instrument: await repository.readInstrument(req.params.id) });
  });
  userRoute("get", "/api/beleidskompas/my/instrument-images/:id/file", async (repository, req, res) => {
    sendImage(res, await repository.getImage(req.params.id));
  });
}

module.exports = { mount };
