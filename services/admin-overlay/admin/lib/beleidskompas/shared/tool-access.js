"use strict";

const { HttpError } = require("./errors");

/** Lets a call of an agent's tool through only when the live template gives
 *  the step in `body` that tool (and the substep, if it has a choice of its
 *  own). `templates` is the template repository, `toolName` the key of the
 *  tool in tools.json. */
async function requireTool(templates, body, toolName) {
  if (!(await templates.liveToolAllowed(body?.step_id, body?.substep_id, toolName))) {
    throw new HttpError(403, "This tool is not available in this step or sub-step");
  }
}

module.exports = { requireTool };
