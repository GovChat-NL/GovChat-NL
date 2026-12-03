"use strict";

// Postgres raises this code when an insert hits an existing primary key.
const UNIQUE_VIOLATION = "23505";

/** Runs `insert` again once when it collides with a number that another
 *  insert took in the meantime. The number is read and written in one
 *  statement, so a collision is rare and the second try gets the next
 *  number. */
async function withOneRetry(insert) {
  try {
    return await insert();
  } catch (err) {
    if (err && err.code === UNIQUE_VIOLATION) return insert();
    throw err;
  }
}

module.exports = { withOneRetry };
