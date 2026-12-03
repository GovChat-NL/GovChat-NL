"use strict";

const { HttpError } = require("./errors");

/** Whether `value` can be the id of a row. */
function isId(value) {
  const text = String(value ?? "");
  // An id is a whole number above zero, written without a leading zero.
  return /^[1-9]\d*$/.test(text) && Number.isSafeInteger(Number(text));
}

/** The id of a row as text, or a 400 when `value` is not such an id. */
function requireId(value) {
  if (!isId(value)) throw new HttpError(400, "Invalid id");
  return String(value);
}

module.exports = { isId, requireId };
