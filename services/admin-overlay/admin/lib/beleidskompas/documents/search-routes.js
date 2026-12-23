"use strict";

/** The endpoints an agent in n8n searches with: the documents of its step
 *  and, with `case_id`, the documents the user added in that chat. With the
 *  second it reads the section around a chunk it found. */

const { createRoute } = require("../shared/route");
const { requireToken } = require("../shared/internal-token");
const { requireTool } = require("../shared/tool-access");

function mount(app, { internalToken, getSearch, getTemplates }) {
  const route = createRoute(app, { requireAuth: requireToken(internalToken), get: getSearch, failure: "Search request failed" });

  route("post", "/api/beleidskompas/search", async (search, req, res) => {
    await requireTool(getTemplates(), req.body, "document_search");
    res.json(await search.searchStep(req.body?.step_id, req.body?.question, req.body?.case_id, req.body?.substep_id));
  });
  route("post", "/api/beleidskompas/section", async (search, req, res) => {
    await requireTool(getTemplates(), req.body, "document_section");
    res.json(await search.readSection(req.body?.step_id, req.body?.chunk_id, req.body?.case_id, req.body?.substep_id));
  });
}

module.exports = { mount };
