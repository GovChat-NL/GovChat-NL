"use strict";

const crypto = require("node:crypto");
const { ToolError, bodyObject, createSourceClient } = require("./utility-common");
const { newsTool } = require("./utility-news");
const { holidaysTool } = require("./utility-holidays");
const { timeTool } = require("./utility-time");
const { chartTool } = require("./utility-chart");
const { diagramTool } = require("./utility-diagram");
const { cbsStatlineTool } = require("./utility-cbs-statline");
const { wettenTool, createWettenClient } = require("./utility-wetten");
const { pdokTool } = require("./utility-pdok");
const { createWettenIndex } = require("./wetten-index");
const { omgevingsloketTool } = require("./utility-omgevingsloket");
const { bekendmakingenTool } = require("./utility-bekendmakingen");
const { overheidsorganisatiesTool } = require("./utility-overheidsorganisaties");
const { algoritmeregisterTool } = require("./utility-algoritmeregister");
const { rdwTool } = require("./utility-rdw");
const { KOPPELING_TOOLS } = require("./koppelingen-services");
const { lokaleRegelgevingTool, createLokaleRegelgevingClient } = require("./utility-lokale-regelgeving");
const TOOLS = ["nos_news", "l1_news", "holidays", "time", "chart", "diagram", "wetten", "pdok", "bekendmakingen", "omgevingsloket", "cbs_statline", "lokale_regelgeving", "overheidsorganisaties", "algoritmeregister", "rdw", ...KOPPELING_TOOLS];

function errorBody(error) {
  return { ok: false, error: { code: error.code || "INTERNAL_ERROR", message: error instanceof ToolError ? error.message : "Utility tool failed" } };
}
function safeTokenEqual(supplied, expected) {
  if (typeof supplied !== "string" || !supplied || !expected) return false;
  // Fixed-length digests avoid token-length-dependent comparison and timingSafeEqual exceptions.
  return crypto.timingSafeEqual(crypto.createHash("sha256").update(supplied).digest(), crypto.createHash("sha256").update(expected).digest());
}
function createUtilityHandler({ readConfig, token, extractToken = (req) => req.get("authorization")?.replace(/^Bearer /i, ""), client = createSourceClient(), wettenClient = createWettenClient(), lokaleRegelgevingClient = createLokaleRegelgevingClient(), wettenIndex = createWettenIndex(), now = () => Date.now(), omgevingsloket = null, cbsStatline = null, koppelingen = {} }) {
  return async function utilityHandler(req, res) {
    try {
      if (!token) throw new ToolError("AUTH_NOT_CONFIGURED", "Internal authentication token is not configured", 503);
      if (!safeTokenEqual(extractToken(req), token)) throw new ToolError("UNAUTHORIZED", "Unauthorized", 401);
      const tool = req.params.tool;
      if (!TOOLS.includes(tool)) throw new ToolError("UNKNOWN_TOOL", "Unknown utility tool", 404);
      let config;
      try { config = readConfig(); } catch { throw new ToolError("CONFIG_UNAVAILABLE", "Tool policy is unavailable or invalid", 503); }
      if (config?.tools?.[tool] !== true) throw new ToolError("TOOL_DISABLED", "Utility tool is disabled", 403);
      bodyObject(req.body);
      // Externe koppelingen: elke bron heeft een eigen dienst met de instellingen uit config.koppelingen.
      if (KOPPELING_TOOLS.includes(tool)) {
        const service = koppelingen[tool];
        if (!service) throw new ToolError("SOURCE_NOT_CONFIGURED", "Deze koppeling is niet beschikbaar", 503);
        return res.json(await service.run(req.body, config.koppelingen[tool]));
      }
      const result = tool === "lokale_regelgeving" ? await lokaleRegelgevingTool(req.body, config, lokaleRegelgevingClient, { now }) : tool === "overheidsorganisaties" ? await overheidsorganisatiesTool(req.body, client) : tool === "algoritmeregister" ? await algoritmeregisterTool(req.body, client) : tool === "rdw" ? await rdwTool(req.body, client) : tool === "cbs_statline" ? await cbsStatlineTool(req.body, cbsStatline) : tool === "omgevingsloket" ? await omgevingsloketTool(req.body, config, omgevingsloket) : tool === "wetten" ? await wettenTool(req.body, config, wettenClient, { now, index: wettenIndex }) : tool === "chart" ? chartTool(req.body) : tool === "diagram" ? diagramTool(req.body) : tool === "pdok" ? await pdokTool(req.body, client) : tool === "time" ? timeTool(req.body, config, { now }) : tool === "holidays" ? await holidaysTool(req.body, config, client, { now }) : tool === "bekendmakingen" ? await bekendmakingenTool(req.body, config, client, { now }) : await newsTool(tool, req.body, client);
      return res.json(result);
    } catch (error) { return res.status(error.status || 500).json(errorBody(error)); }
  };
}

module.exports = { TOOLS, createUtilityHandler, safeTokenEqual };
