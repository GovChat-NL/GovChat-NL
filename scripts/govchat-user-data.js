'use strict';
/**
 * AVG-verzoeken in LibreChat: alle gegevens van één gebruiker zoeken,
 * exporteren of verwijderen, en daarna controleren dat er niets over is.
 *
 * Draait in de werker `govchat-retention` (zelfde vastgezette LibreChat-image,
 * geen HTTP-poort). Het beheerpaneel zet een verzoek als JSON-bestand in een
 * gedeelde map; deze module pakt het op en schrijft het resultaat terug.
 *
 *   <map>/requests/<id>.json      verzoek van het beheerpaneel
 *   <map>/results/<id>/result.json  uitkomst
 *   <map>/results/<id>/collections/<Model>.json  export per collectie
 *   <map>/results/<id>/files/...  geüploade bestanden (export)
 *
 * Welke collecties gebruikersgegevens bevatten, leidt de module af uit de
 * schema's van LibreChat: elk model met een eigenaarveld (zie OWNER_PATHS)
 * telt mee. Zo valt een collectie die een nieuwe LibreChat-versie toevoegt
 * vanzelf onder export, verwijdering en controle. Zie docs/avg-verzoeken.md.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');

// Velden die aangeven dat een record van de gebruiker is.
const OWNER_PATHS = Object.freeze(['user', 'userId', 'author', 'ownerId']);
// Velden die alleen naar de gebruiker verwijzen (wie iets aanmaakte of toekende).
// Het record zelf is van de organisatie en blijft staan; de verwijzing wordt gemeld.
const REFERENCE_PATHS = Object.freeze(['createdBy', 'updatedBy', 'grantedBy']);
// Lijsten met leden: de gebruiker wordt eruit gehaald.
const MEMBER_PATHS = Object.freeze(['memberIds']);
// Inhoud die nooit in een export hoort, op welk niveau ook.
const SECRET_KEYS = /^(password|salt|hash|totpSecret|backupCodes|refreshToken|refreshTokenHash|accessToken|idToken|apiKey|secret|clientSecret|emailTokens|usernameTokens|tokenHash|codeVerifier|credentials?)$/i;
// Collecties met sleutels of sessies: alleen dat het record bestaat, niet de waarde.
const METADATA_ONLY = new Set(['Key', 'PluginAuth', 'Token', 'Session', 'Passkey', 'AgentApiKey',
  'RefreshTokenBridge', 'OpenIDRefreshFlight', 'SkillSyncCredential']);
const METADATA_FIELDS = ['_id', 'name', 'type', 'identifier', 'provider', 'pluginKey', 'authField', 'createdAt', 'updatedAt', 'expiresAt', 'lastUsedAt'];
const ID_RE = /^[a-f0-9]{24}$/i;
const REQUEST_RE = /^[a-f0-9-]{36}$/;
const ACTIONS = new Set(['search', 'inventory', 'export', 'delete']);
const BATCH = 500;

function objectIdOf(mongoose, value) {
  try { return new mongoose.Types.ObjectId(String(value)); } catch { return null; }
}

/** Alle waarden waaronder LibreChat deze gebruiker opslaat: als tekst en als ObjectId. */
function idValues(mongoose, userId) {
  const objectId = objectIdOf(mongoose, userId);
  return objectId ? [String(userId), objectId] : [String(userId)];
}

/**
 * Per model: de filters waarmee records van de gebruiker te vinden zijn.
 * `owned` (record is van de gebruiker), `references` (record verwijst naar de gebruiker)
 * en `members` (gebruiker staat in een ledenlijst).
 */
function userModels(mongoose) {
  const result = [];
  for (const [name, model] of Object.entries(mongoose.models || {}).sort(([a], [b]) => a.localeCompare(b))) {
    if (name === 'User' || !model?.schema) continue;
    const has = (p) => Boolean(model.schema.path(p));
    const owner = OWNER_PATHS.filter(has);
    const principal = has('principalId') && has('principalType');
    const references = REFERENCE_PATHS.filter(has);
    const members = MEMBER_PATHS.filter(has);
    if (!owner.length && !principal && !references.length && !members.length) continue;
    result.push({ name, model, owner, principal, references, members });
  }
  return result;
}

function ownedFilter(entry, ids) {
  const parts = entry.owner.map((field) => ({ [field]: { $in: ids } }));
  if (entry.principal) parts.push({ principalType: 'user', principalId: { $in: ids } });
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : { $or: parts };
}

function referenceFilter(fields, ids) {
  const parts = fields.map((field) => ({ [field]: { $in: ids } }));
  if (!parts.length) return null;
  return parts.length === 1 ? parts[0] : { $or: parts };
}

/** Haalt geheimen weg en maakt ObjectId's, datums en buffers leesbaar. */
function sanitize(value, depth = 0) {
  if (value == null || depth > 40) return value ?? null;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `[${value.length} bytes]`;
  if (typeof value === 'object' && value._bsontype === 'ObjectId') return String(value);
  if (typeof value === 'object' && typeof value.toHexString === 'function') return value.toHexString();
  if (Array.isArray(value)) return value.map((item) => sanitize(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (key === '__v' || SECRET_KEYS.test(key)) continue;
      out[key] = sanitize(item, depth + 1);
    }
    return out;
  }
  return value;
}

function exportRecord(modelName, doc) {
  if (!METADATA_ONLY.has(modelName)) return sanitize(doc);
  const out = {};
  for (const field of METADATA_FIELDS) if (doc[field] !== undefined) out[field] = sanitize(doc[field]);
  out.inhoud = 'niet meegenomen: sleutel of sessiegegeven';
  return out;
}

function publicUser(user) {
  return {
    id: String(user._id),
    name: String(user.name || ''),
    username: String(user.username || ''),
    email: String(user.email || ''),
    provider: String(user.provider || ''),
    role: String(user.role || ''),
    createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
  };
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function searchUsers({ mongoose, query }) {
  const User = mongoose.models.User;
  if (!User) throw new Error('LibreChat User-model ontbreekt');
  const text = String(query || '').trim().slice(0, 200);
  if (text.length < 2) return [];
  let filter;
  if (ID_RE.test(text)) filter = { _id: objectIdOf(mongoose, text) };
  else if (text.includes('@')) filter = { email: new RegExp(`^${escapeRegex(text)}$`, 'i') };
  else {
    const part = new RegExp(escapeRegex(text), 'i');
    filter = { $or: [{ name: part }, { username: part }, { email: part }] };
  }
  const users = await User.find(filter).limit(10).select('_id name username email provider role createdAt').lean();
  return users.map(publicUser);
}

async function findUser(mongoose, userId) {
  if (!ID_RE.test(String(userId || ''))) {
    const error = new Error('Ongeldige gebruiker');
    error.code = 'INVALID_USER';
    throw error;
  }
  const User = mongoose.models.User;
  if (!User) throw new Error('LibreChat User-model ontbreekt');
  return User.findById(userId).lean();
}

/** Aantallen per collectie, en de mappen in de bestandsopslag. */
async function inventory({ mongoose, userId, storageDirs = [] }) {
  const ids = idValues(mongoose, userId);
  const user = await findUser(mongoose, userId);
  const owned = [];
  const references = [];
  const memberships = [];
  for (const entry of userModels(mongoose)) {
    const collection = entry.model.collection?.collectionName || '';
    const own = ownedFilter(entry, ids);
    if (own) {
      const count = await entry.model.countDocuments(own);
      if (count) owned.push({ model: entry.name, collection, count });
    }
    for (const [list, fields] of [[references, entry.references], [memberships, entry.members]]) {
      const filter = referenceFilter(fields, ids);
      if (!filter) continue;
      const count = await entry.model.countDocuments(filter);
      if (count) list.push({ model: entry.name, collection, count, fields });
    }
  }
  const storage = [];
  for (const dir of storageDirs) {
    const target = path.join(dir, String(userId));
    const files = await countFiles(target);
    if (files) storage.push({ dir: path.basename(dir), files });
  }
  return { user: user ? publicUser(user) : null, owned, references, memberships, storage };
}

async function countFiles(dir) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  let total = 0;
  for (const entry of entries) {
    if (entry.isDirectory()) total += await countFiles(path.join(dir, entry.name));
    else total += 1;
  }
  return total;
}

/** Schrijft een JSON-array record voor record, zodat een grote collectie niet in het geheugen hoeft. */
async function writeCollection(file, cursor, mapper) {
  const handle = await fsp.open(file, 'wx', 0o600);
  let count = 0;
  try {
    await handle.write('[\n');
    for await (const doc of cursor) {
      await handle.write(`${count ? ',\n' : ''}${JSON.stringify(mapper(doc))}`);
      count += 1;
    }
    await handle.write('\n]\n');
  } finally {
    await handle.close();
  }
  return count;
}

function safeName(value, fallback) {
  const name = String(value || '').replace(/[\\/\x00-\x1f\x7f]/g, '_').replace(/^\.+/, '').slice(0, 120);
  return name || fallback;
}

/** Zoekt een lokaal opgeslagen bestand op; geeft null als het pad buiten de opslag valt. */
function localPath(filepath, { uploadsDir, imagesDir }) {
  const value = String(filepath || '');
  for (const [prefix, root] of [['/uploads/', uploadsDir], ['/images/', imagesDir]]) {
    if (!root || !value.startsWith(prefix)) continue;
    const target = path.resolve(root, value.slice(prefix.length));
    if (target.startsWith(path.resolve(root) + path.sep)) return target;
  }
  return null;
}

async function copyStream(stream, target, maxBytes) {
  const handle = await fsp.open(target, 'wx', 0o600);
  let written = 0;
  try {
    for await (const chunk of stream) {
      written += chunk.length;
      if (written > maxBytes) throw new Error('bestand te groot voor de export');
      await handle.write(chunk);
    }
  } catch (error) {
    await handle.close().catch(() => {});
    await fsp.rm(target, { force: true });
    throw error;
  }
  await handle.close();
  return written;
}

async function exportFiles({ mongoose, ids, userId, targetDir, storage, readStream, maxFileBytes, appConfig }) {
  const File = mongoose.models.File;
  const listed = [];
  if (!File) return listed;
  await fsp.mkdir(targetDir, { recursive: true, mode: 0o700 });
  const files = await File.find({ user: { $in: ids } }).select('file_id filename filepath source bytes type').lean();
  for (const file of files) {
    const name = `${safeName(file.file_id, crypto.randomUUID())}-${safeName(file.filename, 'bestand')}`;
    const entry = { file_id: String(file.file_id || ''), filename: String(file.filename || ''), bytes: Number(file.bytes || 0), source: String(file.source || 'local') };
    try {
      let stream = null;
      const local = (!file.source || file.source === 'local') ? localPath(file.filepath, storage) : null;
      if (local) stream = fs.createReadStream(local);
      else if (readStream) stream = await readStream({ file, userId, appConfig });
      if (!stream) throw new Error('opslag niet leesbaar vanuit de werker');
      await copyStream(stream, path.join(targetDir, name), maxFileBytes);
      entry.path = `bestanden/${name}`;
    } catch (error) {
      entry.niet_meegenomen = String(error.message || error).slice(0, 200);
    }
    listed.push(entry);
  }
  return listed;
}

async function exportUser({ mongoose, userId, resultDir, storage, readStream, appConfig, maxFileBytes = 200 * 1024 * 1024 }) {
  const ids = idValues(mongoose, userId);
  const user = await findUser(mongoose, userId);
  if (!user) return { found: false };
  const collectionsDir = path.join(resultDir, 'collections');
  await fsp.mkdir(collectionsDir, { recursive: true, mode: 0o700 });
  const collections = [];
  for (const entry of userModels(mongoose)) {
    const filter = ownedFilter(entry, ids);
    if (!filter || !(await entry.model.countDocuments(filter))) continue;
    const cursor = entry.model.find(filter).sort({ _id: 1 }).lean().cursor();
    const count = await writeCollection(path.join(collectionsDir, `${entry.name}.json`), cursor, (doc) => exportRecord(entry.name, doc));
    collections.push({ model: entry.name, collection: entry.model.collection?.collectionName || '', count, file: `collections/${entry.name}.json` });
  }
  const files = await exportFiles({ mongoose, ids, userId, targetDir: path.join(resultDir, 'files'), storage, readStream, maxFileBytes, appConfig });
  return { found: true, user: publicUser(user), account: sanitize(user), collections, files };
}

/**
 * Verwijdert alles van de gebruiker. Eerst via de functies van LibreChat
 * (bestanden uit de opslag, gesprekken met hun berichten en zoekindex,
 * promptgroepen met versies en rechten), daarna alle overige records met een
 * eigenaarveld, dan het account en de eigen mappen in de bestandsopslag.
 * Een stap die mislukt, stopt de rest niet; de controle achteraf telt wat over is.
 */
async function deleteUser({ mongoose, db = {}, userId, appConfig, processDeleteRequest, storageDirs = [], logger = console }) {
  const ids = idValues(mongoose, userId);
  const steps = [];
  const step = async (name, action) => {
    try {
      const count = Number(await action() || 0);
      // Only steps that removed something are reported; an empty collection is no news.
      if (count) steps.push({ step: name, ok: true, count });
    } catch (error) {
      logger.error?.(`[govchat-avg] Stap "${name}" mislukt`, error);
      steps.push({ step: name, ok: false, error: String(error.message || error).slice(0, 300) });
    }
  };
  const models = mongoose.models;

  if (models.File && typeof processDeleteRequest === 'function') {
    await step('bestanden uit de opslag', async () => {
      let removed = 0;
      for (;;) {
        const files = await models.File.find({ user: { $in: ids } }).limit(BATCH).lean();
        if (!files.length) break;
        const result = await processDeleteRequest({ req: { user: { id: String(userId) }, config: appConfig, body: {} }, files });
        const failed = new Set((result?.failedFileIds || []).map(String));
        removed += files.length - failed.size;
        if (failed.size) throw new Error(`${failed.size} bestand(en) konden niet uit de opslag worden verwijderd`);
        if (files.length < BATCH) break;
      }
      return removed;
    });
  }
  if (models.Conversation && typeof db.deleteConvos === 'function') {
    await step('gesprekken en berichten', async () => {
      if (!(await models.Conversation.exists({ user: String(userId) }))) return 0;
      const result = await db.deleteConvos(String(userId), {}, { allowEmpty: true });
      return result?.deletedCount ?? 0;
    });
  }
  if (models.PromptGroup && typeof db.deletePromptGroup === 'function') {
    await step('prompts', async () => {
      const groups = await models.PromptGroup.find({ author: { $in: ids } }).select('_id').lean();
      for (const group of groups) await db.deletePromptGroup({ _id: String(group._id) });
      return groups.length;
    });
  }
  for (const entry of userModels(mongoose)) {
    const filter = ownedFilter(entry, ids);
    if (filter) {
      await step(`collectie ${entry.name}`, async () => (await entry.model.deleteMany(filter))?.deletedCount ?? 0);
    }
    for (const field of entry.members) {
      await step(`lidmaatschap ${entry.name}`, async () => (await entry.model.updateMany({ [field]: { $in: ids } }, { $pull: { [field]: { $in: ids } } }))?.modifiedCount ?? 0);
    }
  }
  if (models.User) {
    await step('account', async () => (await models.User.deleteOne({ _id: objectIdOf(mongoose, userId) }))?.deletedCount ?? 0);
  }
  await step('mappen in de bestandsopslag', async () => {
    let removed = 0;
    for (const dir of storageDirs) {
      const target = path.join(dir, String(userId));
      if (fs.existsSync(target)) {
        await fsp.rm(target, { recursive: true, force: true });
        removed += 1;
      }
    }
    return removed;
  });
  const check = await verifyDeleted({ mongoose, userId, storageDirs });
  return { steps, ...check };
}

/** Telt wat er na verwijdering nog over is. `complete` is alleen waar als er niets van de gebruiker over is. */
async function verifyDeleted({ mongoose, userId, storageDirs = [] }) {
  const found = await inventory({ mongoose, userId, storageDirs });
  const remaining = [...found.owned];
  if (found.user) remaining.unshift({ model: 'User', collection: 'users', count: 1 });
  return {
    complete: remaining.length === 0 && found.storage.length === 0 && found.memberships.length === 0,
    remaining,
    memberships: found.memberships,
    storage: found.storage,
    references: found.references,
  };
}

// ── Wachtrij in de gedeelde map ─────────────────────────────────────

async function writeJsonAtomic(file, value) {
  const temporary = `${file}.${crypto.randomUUID()}.tmp`;
  await fsp.writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
  await fsp.rename(temporary, file);
}

function readRequest(text) {
  const request = JSON.parse(text);
  if (!request || typeof request !== 'object' || !REQUEST_RE.test(String(request.id)) || !ACTIONS.has(request.action)) {
    throw new Error('Ongeldig verzoek');
  }
  if (request.action !== 'search' && !ID_RE.test(String(request.userId || ''))) throw new Error('Ongeldige gebruiker');
  return request;
}

function createUserDataProcessor({
  dir,
  mongoose,
  db,
  runAsSystem = (fn) => fn(),
  loadAppConfig = async () => ({}),
  processDeleteRequest,
  readStream,
  storage = {},
  logger = console,
  now = () => Date.now(),
  pollMs = 2000,
  resultTtlMs = 60 * 60 * 1000,
}) {
  const requestsDir = path.join(dir, 'requests');
  const resultsDir = path.join(dir, 'results');
  const storageDirs = [storage.uploadsDir, storage.imagesDir].filter(Boolean);
  let busy = false;
  let timer = null;
  let inFlight = null;
  let lastBeat = 0;

  // Laat het beheerpaneel zien dat de werker draait.
  async function heartbeat() {
    if (now() - lastBeat < 30_000) return;
    lastBeat = now();
    await writeJsonAtomic(path.join(dir, 'worker.json'), { at: new Date(now()).toISOString() });
  }

  async function handle(request) {
    const resultDir = path.join(resultsDir, request.id);
    await fsp.mkdir(resultDir, { recursive: true, mode: 0o700 });
    const base = { id: request.id, action: request.action, startedAt: new Date(now()).toISOString() };
    let outcome;
    try {
      const appConfig = await loadAppConfig();
      outcome = await runAsSystem(async () => {
        if (request.action === 'search') return { users: await searchUsers({ mongoose, query: request.query }) };
        if (request.action === 'inventory') return inventory({ mongoose, userId: request.userId, storageDirs });
        if (request.action === 'export') return exportUser({ mongoose, userId: request.userId, resultDir, storage, readStream, appConfig });
        return deleteUser({ mongoose, db, userId: request.userId, appConfig, processDeleteRequest, storageDirs, logger });
      });
      outcome = { ok: true, ...outcome };
    } catch (error) {
      logger.error?.(`[govchat-avg] Verzoek ${request.action} mislukt`, error);
      outcome = { ok: false, error: { code: error.code || 'FAILED', message: String(error.message || error).slice(0, 300) } };
    }
    await writeJsonAtomic(path.join(resultDir, 'result.json'), { ...base, ...outcome, finishedAt: new Date(now()).toISOString() });
    if (request.action === 'delete') {
      logger.info?.(`[govchat-avg] Verwijderverzoek afgehandeld: ${outcome.ok && outcome.complete ? 'volledig' : 'niet volledig'}`);
    }
  }

  async function cleanup() {
    let names = [];
    try { names = await fsp.readdir(resultsDir); } catch { return; }
    for (const name of names) {
      const target = path.join(resultsDir, name);
      try {
        const stat = await fsp.stat(target);
        if (now() - stat.mtimeMs > resultTtlMs) await fsp.rm(target, { recursive: true, force: true });
      } catch { /* al weg */ }
    }
  }

  /** Eén ronde: verzoeken op volgorde van binnenkomst afhandelen. */
  async function tick() {
    if (busy) return inFlight;
    busy = true;
    inFlight = (async () => {
      try {
        await fsp.mkdir(requestsDir, { recursive: true, mode: 0o700 });
        await fsp.mkdir(resultsDir, { recursive: true, mode: 0o700 });
        await heartbeat();
        const names = (await fsp.readdir(requestsDir)).filter((name) => /^[a-f0-9-]{36}\.json$/.test(name)).sort();
        const requests = [];
        for (const name of names) {
          const file = path.join(requestsDir, name);
          try {
            // Eén bestandshandle voor tijdstip en inhoud, zodat beide van hetzelfde bestand komen.
            const handle = await fsp.open(file, 'r');
            try {
              const stat = await handle.stat();
              requests.push({ file, at: stat.mtimeMs, request: readRequest(await handle.readFile('utf8')) });
            } finally {
              await handle.close();
            }
          } catch (error) {
            logger.warn?.(`[govchat-avg] Verzoek ${name} overgeslagen: ${error.message}`);
            await fsp.rm(file, { force: true });
          }
        }
        requests.sort((a, b) => a.at - b.at);
        for (const item of requests) {
          // Eerst weghalen: een verzoek wordt nooit twee keer uitgevoerd, ook niet na een herstart.
          await fsp.rm(item.file, { force: true });
          await handle(item.request);
        }
        await cleanup();
      } catch (error) {
        logger.error?.('[govchat-avg] Wachtrij kon niet worden gelezen', error);
      } finally {
        busy = false;
      }
    })();
    return inFlight;
  }

  function start() {
    timer = setInterval(() => { tick(); }, pollMs);
    timer.unref?.();
    logger.info?.(`[govchat-avg] Klaar voor AVG-verzoeken uit ${dir}`);
    return async () => {
      clearInterval(timer);
      await inFlight;
    };
  }

  return { tick, start, handle };
}

module.exports = {
  MEMBER_PATHS,
  OWNER_PATHS,
  REFERENCE_PATHS,
  createUserDataProcessor,
  deleteUser,
  exportUser,
  exportRecord,
  inventory,
  localPath,
  sanitize,
  searchUsers,
  userModels,
  verifyDeleted,
};
