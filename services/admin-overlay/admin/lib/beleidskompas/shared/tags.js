"use strict";

/** The texts of `value` without spaces around them, each once and none
 *  empty. Anything other than an array gives no texts. */
function normalizeTags(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.map((v) => String(v || "").trim()).filter(Boolean))];
}

module.exports = { normalizeTags };
