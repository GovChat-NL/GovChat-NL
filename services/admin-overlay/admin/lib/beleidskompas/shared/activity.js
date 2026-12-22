"use strict";

// Callers pass identifiers only. Each line is a separate Docker stdout event.
function logActivity(action, role, fields) {
  console.log(JSON.stringify({ app: "beleidskompas", timestamp: new Date().toISOString(), action, actor_role: role, ...fields }));
}

module.exports = { logActivity };
