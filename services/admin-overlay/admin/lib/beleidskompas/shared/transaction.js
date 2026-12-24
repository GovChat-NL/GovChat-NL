"use strict";

const { transactions: sql } = require("../../../db/queries");

/** Runs `run` with a client of `pool` inside one transaction: commits when
 *  `run` returns and rolls back when it throws. */
async function inTransaction(pool, run) {
  const client = await pool.connect();
  try {
    await client.query(sql.begin);
    const result = await run(client);
    await client.query(sql.commit);
    return result;
  } catch (err) {
    await client.query(sql.rollback);
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { inTransaction };
