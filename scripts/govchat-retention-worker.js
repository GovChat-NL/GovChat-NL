const path = require('node:path');
const { createRequire } = require('node:module');
const { startGovChatRetentionPolicy } = require('./govchat-retention-policy');
const { createUserDataProcessor } = require('./govchat-user-data');
const { startHeartbeat } = require('./govchat-heartbeat');

const DEFAULT_API_ROOT = '/app/api';

function loadLibreChatRuntime(apiRoot = process.env.GOVCHAT_LIBRECHAT_API_ROOT || DEFAULT_API_ROOT) {
  const resolvedApiRoot = path.resolve(apiRoot);
  const apiRequire = createRequire(path.join(resolvedApiRoot, 'package.json'));
  apiRequire('module-alias')({ base: resolvedApiRoot });

  const mongoose = apiRequire('mongoose');
  const { connectDb } = apiRequire(path.join(resolvedApiRoot, 'db'));
  const db = apiRequire(path.join(resolvedApiRoot, 'models'));
  const { getAppConfig } = apiRequire(path.join(resolvedApiRoot, 'server/services/Config'));
  const fileServices = apiRequire(path.join(resolvedApiRoot, 'server/services/Files/process'));
  const { initializeFileStorage } = apiRequire('@librechat/api');
  const { logger, runAsSystem } = apiRequire('@librechat/data-schemas');

  if (typeof initializeFileStorage !== 'function') {
    throw new Error('LibreChat initializeFileStorage export is unavailable; refusing to run retention');
  }
  if (typeof fileServices.processDeleteRequest !== 'function' || typeof fileServices.sweepExpiredFiles !== 'function') {
    throw new Error('LibreChat file deletion services are unavailable; refusing to run retention');
  }

  // Optional: reading files from S3, Azure or Firebase for an AVG export.
  let getStrategyFunctions = null;
  try {
    ({ getStrategyFunctions } = apiRequire(path.join(resolvedApiRoot, 'server/services/Files/strategies')));
  } catch {
    getStrategyFunctions = null;
  }

  return { connectDb, db, fileServices, getAppConfig, getStrategyFunctions, initializeFileStorage, logger, mongoose, runAsSystem };
}

/** Starts the AVG queue when the shared folder is configured (GOVCHAT_PRIVACY_DIR). */
function startUserDataRequests({ runtime, appConfig, env = process.env, createProcessor = createUserDataProcessor }) {
  const dir = String(env.GOVCHAT_PRIVACY_DIR || '').trim();
  if (!dir) return async () => {};
  const { db, fileServices, getAppConfig, getStrategyFunctions, logger, mongoose, runAsSystem } = runtime;
  const readStream = typeof getStrategyFunctions === 'function'
    ? async ({ file, userId, appConfig: config }) => {
      const { getDownloadStream } = getStrategyFunctions(file.source) || {};
      if (typeof getDownloadStream !== 'function') return null;
      return getDownloadStream({ user: { id: String(userId) }, config }, file.filepath);
    }
    : undefined;
  const processor = createProcessor({
    dir,
    mongoose,
    db,
    runAsSystem,
    loadAppConfig: async () => (await getAppConfig({ baseOnly: true })) ?? appConfig,
    processDeleteRequest: fileServices.processDeleteRequest,
    readStream,
    storage: {
      uploadsDir: env.GOVCHAT_UPLOADS_DIR || '/app/uploads',
      imagesDir: env.GOVCHAT_GENERATED_IMAGES_DIR || '/app/client/public/images',
    },
    logger,
  });
  return processor.start();
}

async function startRetentionWorker({
  runtime,
  loadRuntime = loadLibreChatRuntime,
  startPolicy = startGovChatRetentionPolicy,
  startRequests = startUserDataRequests,
  startBeat = startHeartbeat,
  processRef = process,
} = {}) {
  const initializedRuntime = runtime ?? loadRuntime();
  const { connectDb, db, getAppConfig, initializeFileStorage, logger, mongoose, runAsSystem } = initializedRuntime;
  let stopPolicy;
  let stopRequests = async () => {};
  try {
    await connectDb();
    const appConfig = await getAppConfig({ baseOnly: true });
    if (!appConfig) throw new Error('LibreChat base configuration is unavailable; refusing to run retention');
    initializeFileStorage(appConfig);

    stopPolicy = startPolicy({
      db,
      mongoose,
      runAsSystem,
      appConfig,
      loadAppConfig: getAppConfig,
      logger,
    });
    stopRequests = startRequests({ runtime: initializedRuntime, appConfig });
  } catch (error) {
    await mongoose.disconnect().catch((disconnectError) => {
      logger.error('[govchat-retention] Could not close MongoDB after startup failure', disconnectError);
    });
    throw error;
  }

  // Gezond zolang de verbinding met MongoDB open is (healthcheck in docker-compose.yml).
  const stopBeat = startBeat({ isHealthy: () => mongoose.connection?.readyState === 1, logger });

  let stopping;
  const stop = () => {
    if (stopping) return stopping;
    stopping = (async () => {
      stopBeat();
      processRef.removeListener('SIGTERM', onSigterm);
      processRef.removeListener('SIGINT', onSigint);
      try {
        await Promise.all([stopPolicy(), stopRequests()]);
      } finally {
        await mongoose.disconnect();
      }
      logger.info('[govchat-retention] Worker stopped cleanly');
    })();
    return stopping;
  };
  const onSigterm = () => {
    logger.info('[govchat-retention] SIGTERM received; draining current sweep');
    stop().catch((error) => {
      logger.error('[govchat-retention] Shutdown failed', error);
      processRef.exitCode = 1;
    });
  };
  const onSigint = () => {
    logger.info('[govchat-retention] SIGINT received; draining current sweep');
    stop().catch((error) => {
      logger.error('[govchat-retention] Shutdown failed', error);
      processRef.exitCode = 1;
    });
  };
  processRef.once('SIGTERM', onSigterm);
  processRef.once('SIGINT', onSigint);
  logger.info('[govchat-retention] Dedicated worker initialized');
  return stop;
}

if (require.main === module) {
  startRetentionWorker().catch((error) => {
    console.error('[govchat-retention] Worker startup failed; refusing to run without initialized LibreChat services', error);
    process.exitCode = 1;
  });
}

module.exports = { DEFAULT_API_ROOT, loadLibreChatRuntime, startRetentionWorker, startUserDataRequests };
