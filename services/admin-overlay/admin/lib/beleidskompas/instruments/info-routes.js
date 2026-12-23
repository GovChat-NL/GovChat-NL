"use strict";

/** The endpoint an agent in n8n asks for the stored description of one instrument. */

const { HttpError } = require("../shared/errors");
const { requireToken } = require("../shared/internal-token");
const { createRoute } = require("../shared/route");

/** `getRepository` gives the instrument repository, or nothing while the database is not ready. */
function mount(app, { internalToken, getRepository }) {
  const route = createRoute(app, { requireAuth: requireToken(internalToken), get: getRepository, failure: "Looking up the instrument failed" });

  // The body has the `name` of the instrument. The answer is what
  // liveInstrumentInfo of the repository returns.
  route("post", "/api/beleidskompas/instruments/info", async (repository, req, res) => {
    const name = String(req.body?.name ?? "").trim();
    if (!name) throw new HttpError(400, "name is required");
    res.json(await repository.liveInstrumentInfo(name));
  });
}

module.exports = { mount };
