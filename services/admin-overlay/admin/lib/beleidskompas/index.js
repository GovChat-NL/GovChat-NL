"use strict";

/**
 * Starts the Beleidskompas store in the admin service: mounts the endpoints
 * on `app`, opens the database and runs the migrations. `resolveUser(req)`
 * is the service's own check of the LibreChat login, for the endpoints the
 * page reads.
 *
 * Beleidskompas is one of the apps this service runs, so its database never
 * holds up the rest: the help, the start page, the crawler and the
 * transcription keep working without it. The endpoints are mounted at once
 * and answer 503 until the store is ready; the orchestrator then tells the
 * user that Beleidskompas cannot use its store.
 *
 * Without BELEIDSKOMPAS_DB_HOST there is no database and the endpoints
 * always answer 503. With a host, start keeps trying to reach the database
 * and run the migrations, waiting longer after each failure (up to a
 * minute), and logs every failure. A failing migration is retried the same
 * way: it is rolled back each time, so the store never runs on a broken
 * schema.
 *
 * Returns a promise for the store once it is ready, or for null without a
 * host. The promise never rejects. `deps` lets the tests replace the
 * database, the waiting and the log.
 */

const db = require("../../db/connection");
const { createCaseRepository } = require("./cases/case-repository");
const { HttpError } = require("./shared/errors");
const { createMigrationRepository } = require("./cases/case-migration");
const routes = require("./cases/case-routes");

// How long to wait before the next attempt to reach the database: after the
// first failure, the second, and so on. The last one repeats.
const RETRY_DELAYS_MS = [2000, 5000, 10000, 30000, 60000];

const REPOSITORY_FUNCTIONS = [...Object.keys(createCaseRepository(() => {})), "startMigration", "importMigration"];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Stands in for the repository until the database is ready. Every function
 *  passes the call on to the real repository, or answers 503 while there is
 *  none yet. */
function waitingRepository(current) {
  return Object.fromEntries(
    REPOSITORY_FUNCTIONS.map((name) => [
      name,
      (...args) => {
        const repository = current();
        if (!repository) throw new HttpError(503, "Beleidskompas store is not available");
        return repository[name](...args);
      },
    ]),
  );
}

/** Tries to run the migrations until it succeeds, and then returns the repository. */
async function connect(pool, { migrate, wait, log, delays }) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const applied = await migrate(pool);
      log.log(`[govchat-admin] Beleidskompas store ready (migrations applied: ${applied.length ? applied.join(", ") : "none"})`);
      const repositoryFor = (db) => createCaseRepository((sql, params) => db.query(sql, params));
      return { ...repositoryFor(pool), ...createMigrationRepository(pool, repositoryFor) };
    } catch (err) {
      const delay = delays[Math.min(attempt - 1, delays.length - 1)];
      log.error(
        `[govchat-admin] Beleidskompas store not available (attempt ${attempt}): ${err.message}. Trying again in ${Math.round(delay / 1000)} s.`,
      );
      await wait(delay);
    }
  }
}

/** `getLive` gives the live template for the orchestrator.
 *  `getCitations(caseId, numbers)` gives citations of a case, for an export.
 *  `getDocuments` gives the document repository, for the documents a user
 *  adds in a chat. `storeCitations` turns the references in the text of a
 *  report into citations. */
function start(app, { resolveUser, getLive, getDocuments, storeCitations, getCitations, onReady } = {}, env = process.env, deps = {}) {
  const { openPool = db.openPool, migrate = db.migrate, wait = sleep, log = console, delays = RETRY_DELAYS_MS } = deps;
  const internalToken = String(env.BELEIDSKOMPAS_STORE_TOKEN || "").trim();
  const pool = openPool(env);
  if (!pool) {
    routes.mount(app, { repository: null, internalToken, resolveUser, getLive, getDocuments, storeCitations, getCitations });
    log.log("[govchat-admin] Beleidskompas store disabled (BELEIDSKOMPAS_DB_HOST not set)");
    return Promise.resolve(null);
  }

  let repository = null;
  routes.mount(app, { repository: waitingRepository(() => repository), internalToken, resolveUser, getLive, getDocuments, storeCitations, getCitations });
  return connect(pool, { migrate, wait, log, delays }).then((ready) => {
    repository = ready;
    if (onReady) onReady(pool);
    return ready;
  });
}

module.exports = { start };
