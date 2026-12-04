"use strict";

/** The endpoint the Beleidskompas page reads the citations of a case from. */

const { createRoute } = require("../shared/route");

/** Lets a request through when its user is logged in to LibreChat, and
 *  puts the id of that user on the request as `userId`. `resolveUser(req)`
 *  gives the user of a request, or null. */
function requireUser(resolveUser) {
  return (req, res, next) => {
    const user = resolveUser(req);
    const userId = String((user && user.id) || "").trim();
    if (!userId) return res.status(401).json({ error: "Unauthorized" });

    req.userId = userId;
    next();
  };
}

function mount(app, { resolveUser, getRepository }) {
  const route = createRoute(app, { requireAuth: requireUser(resolveUser), get: getRepository, failure: "Citation request failed" });

  route("get", "/api/beleidskompas/my/cases/:id/citations", async (repository, req, res) => {
    res.json({ citations: await repository.listCitations({ caseId: req.params.id, userId: req.userId }) });
  });
}

module.exports = { mount };
