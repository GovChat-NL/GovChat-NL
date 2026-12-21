"use strict";

/** The endpoints the Beleidskompas page reads the citations of a case
 *  from, and the file of a document a citation points to. */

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

/** `getRepository` gives the citation repository, `getDocuments` the
 *  document repository. */
function mount(app, { resolveUser, getRepository, getDocuments }) {
  const requireAuth = requireUser(resolveUser);
  const route = createRoute(app, { requireAuth, get: getRepository, failure: "Citation request failed" });
  const documentRoute = createRoute(app, { requireAuth, get: getDocuments, failure: "Document request failed" });

  route("get", "/api/beleidskompas/my/cases/:id/citations", async (repository, req, res) => {
    res.json({ citations: await repository.listCitations({ caseId: req.params.id, userId: req.userId }) });
  });

  // The file of a document, for the document viewer on the page.
  documentRoute("get", "/api/beleidskompas/my/cases/:id/documents/:docId/file", async (documents, req, res) => {
    const doc = await documents.getCaseFile({ caseId: req.params.id, userId: req.userId, documentId: req.params.docId });
    res.setHeader("Content-Type", doc.mime_type);
    res.setHeader("Content-Disposition", `attachment; filename="${encodeURIComponent(doc.filename)}"`);
    res.send(doc.content);
  });
}

module.exports = { mount, requireUser };
