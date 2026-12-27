const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  cutoffDate,
  isOlderThan,
  makeDistributedLock,
  purgeConversations,
  purgeGeneratedImages,
  readArchiveSettings,
  readRetentionConfig,
  recordDestruction,
  reportParts,
  runRetentionSweep,
  shouldExpirePromptGroup,
} = require('../scripts/govchat-retention-policy');

test('distributed retention lock excludes concurrent workers and only releases its owner lease', async () => {
  let lease;
  const released = [];
  const collection = {
    async findOneAndUpdate(_filter, update) {
      if (lease && lease.leaseUntil > new Date()) return null;
      lease = { _id: 'global', ...update.$set };
      return { ...lease };
    },
    async deleteOne(filter) {
      released.push(filter);
      if (lease?.owner === filter.owner) lease = undefined;
    },
  };
  const mongoose = { connection: { collection: () => collection } };
  const workerA = makeDistributedLock(mongoose);
  const workerB = makeDistributedLock(mongoose);
  const now = new Date();

  assert.equal(await workerA.acquire(now, 60_000), true);
  assert.equal(await workerB.acquire(now, 60_000), false);
  await workerB.release();
  assert.equal(lease.owner != null, true, 'a non-owner cannot remove the current lease');
  await workerA.release();
  assert.equal(lease, undefined);
  assert.equal(released.length, 2);
  assert.notEqual(released[0].owner, released[1].owner);
});

test('retention settings are independent, defaulted, and reject invalid values safely', () => {
  const config = readRetentionConfig({
    GOVCHAT_CHAT_RETENTION_HOURS: '480',
    GOVCHAT_UPLOAD_RETENTION_DAYS: '30',
    GOVCHAT_PROMPT_RETENTION_DAYS: '730',
    GOVCHAT_GENERATED_IMAGE_RETENTION_DAYS: '14',
    GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES: '15',
  });
  assert.deepEqual(config, {
    chatsHours: 480,
    uploadsDays: 30,
    promptsDays: 730,
    imagesDays: 14,
    sweepIntervalMinutes: 15,
  });

  const warnings = [];
  const defaults = readRetentionConfig({ GOVCHAT_UPLOAD_RETENTION_DAYS: '-1' }, {
    warn: (message) => warnings.push(message),
  });
  assert.equal(defaults.chatsHours, 720);
  assert.equal(defaults.uploadsDays, 30);
  assert.equal(defaults.promptsDays, 730);
  assert.equal(warnings.length, 1);

  const capped = readRetentionConfig({
    GOVCHAT_CHAT_RETENTION_HOURS: '2',
    GOVCHAT_RETENTION_SWEEP_INTERVAL_MINUTES: '100',
  }, { warn: (message) => warnings.push(message) });
  assert.equal(capped.sweepIntervalMinutes, 60);
});

test('cutoff comparison expires exactly-at-cutoff records and keeps newer records', () => {
  const now = new Date('2026-10-30T00:00:00.000Z');
  const cutoff = cutoffDate(now, 30);
  assert.equal(cutoff.toISOString(), '2026-09-30T00:00:00.000Z');
  assert.equal(
    cutoffDate(now, 30, 60).toISOString(),
    '2026-09-30T01:00:00.000Z',
    'the sweep margin makes the cutoff early enough to avoid exceeding max age between runs',
  );
  assert.equal(isOlderThan(cutoff, cutoff), true);
  assert.equal(isOlderThan(new Date(cutoff.getTime() + 1), cutoff), false);
  assert.equal(isOlderThan('not-a-date', cutoff), false);
});

test('prompt expiration uses age fallback and excludes source-managed Langfuse groups', () => {
  const cutoff = new Date('2025-01-01T00:00:00.000Z');
  assert.equal(shouldExpirePromptGroup({ createdAt: new Date('2024-01-01') }, cutoff), true);
  assert.equal(
    shouldExpirePromptGroup({ updatedAt: new Date('2025-02-01'), createdAt: new Date('2020-01-01') }, cutoff),
    false,
  );
  assert.equal(
    shouldExpirePromptGroup({ source: 'langfuse', createdAt: new Date('2020-01-01') }, cutoff),
    false,
  );
  assert.equal(shouldExpirePromptGroup({ createdAt: null }, cutoff), false);
});

test('generated image sweep physically unlinks only aged GovChat-generated images', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'govchat-retention-'));
  const oldImage = path.join(directory, 'generated-1000000000-abc123.png');
  const newImage = path.join(directory, `generated-${Date.now()}-def456.png`);
  const unrelated = path.join(directory, 'user-upload.png');
  await Promise.all([oldImage, newImage, unrelated].map((file) => fs.writeFile(file, 'data')));
  const oldDate = new Date('2020-01-01T00:00:00.000Z');
  await fs.utimes(oldImage, oldDate, oldDate);
  await fs.utimes(unrelated, oldDate, oldDate);

  try {
    assert.equal(await purgeGeneratedImages({
      directory,
      retentionDays: 30,
      now: new Date('2026-10-30T00:00:00.000Z'),
      logger: { info() {} },
    }), 1);
    await assert.rejects(fs.access(oldImage));
    await fs.access(newImage);
    await fs.access(unrelated);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

test('conversation cleanup keys off latest message and deletes associated files before the chat cascade', async () => {
  const cutoff = new Date('2026-09-30T00:00:00.000Z');
  const conversations = [
    { _id: 'a', conversationId: 'expired', user: 'user-1', createdAt: new Date('2026-01-01') },
    { _id: 'b', conversationId: 'active', user: 'user-2', createdAt: new Date('2026-01-01') },
    { _id: 'c', conversationId: 'parent', user: 'user-3', createdAt: new Date('2026-01-01') },
  ];
  const messages = {
    expired: new Date('2026-09-29T00:00:00.000Z'),
    active: new Date('2026-10-01T00:00:00.000Z'),
    parent: new Date('2026-09-01T00:00:00.000Z'),
    child: new Date('2026-10-02T00:00:00.000Z'),
  };
  const query = (value) => ({
    sort() { return this; },
    limit() { return this; },
    select() { return this; },
    lean: async () => value,
  });
  const Conversation = {
    find(filter) {
      if (filter['subagentThread.parentConversationId']) {
        const parents = filter['subagentThread.parentConversationId'].$in;
        return query(parents.includes('parent') ? [{ conversationId: 'child' }] : []);
      }
      const after = filter._id?.$gt;
      const createdBefore = filter.$or.find((part) => part.createdAt?.$lte)?.createdAt.$lte;
      return query(conversations.filter((item) => item.createdAt <= createdBefore && (!after || item._id > after)));
    },
  };
  const Message = {
    findOne({ conversationId }) {
      return {
        sort() { return this; },
        select() { return this; },
        lean: async () => (messages[conversationId] ? { createdAt: messages[conversationId] } : null),
      };
    },
    exists({ conversationId, createdAt }) {
      const ids = conversationId.$in;
      return Promise.resolve(ids.some((id) => messages[id] > createdAt.$gt));
    },
  };
  const events = [];
  const db = {
    getFiles: async ({ conversationId }, sort, select, limit, options) => {
      const ids = conversationId.$in;
      // LibreChat v0.9.0 leaves files in Trash out unless asked; retention must ask.
      assert.deepEqual([sort, select, limit, options], [null, null, null, { includeTrashed: true }]);
      return ids.includes('expired') ? [{ file_id: 'file-1', source: 'local' }] : [];
    },
    deleteConvos: async (userId, filter, options) => {
      await options.beforeDelete([filter.conversationId]);
      events.push(`conversation:${filter.conversationId}`);
      return { deletedCount: 1 };
    },
  };
  const SharedLink = {
    find: () => ({ select: () => ({ lean: async () => [] }) }),
  };
  const AclEntry = { deleteMany: async () => ({}) };

  const deleted = await purgeConversations({
    db,
    mongoose: { models: { Conversation, Message, SharedLink, AclEntry } },
    appConfig: {},
    processDeleteRequest: async ({ files }) => {
      assert.deepEqual(files.map((file) => file.file_id), ['file-1']);
      events.push('file:file-1');
      return { deletedFileIds: ['file-1'], failedFileIds: [] };
    },
    cutoff,
    logger: { info() {} },
  });

  assert.equal(deleted, 1);
  assert.deepEqual(events, ['file:file-1', 'conversation:expired']);
});

test('terms chosen in the admin panel override the environment; a missing file falls back, a broken one destroys nothing', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'govchat-archief-'));
  const quiet = { warn() {} };
  const file = path.join(dir, 'instellingen.json');
  assert.equal(await readArchiveSettings('', quiet), null);
  assert.equal(await readArchiveSettings(dir, quiet), null);
  // Een bestand dat er is maar niet klopt, mag niet ongemerkt naar de omgevingsvariabelen terugvallen:
  // die kunnen korter zijn dan de termijn die in het paneel is gekozen.
  const unreadable = { name: 'ArchiveSettingsUnreadable' };
  await fs.writeFile(file, '{kapot');
  await assert.rejects(readArchiveSettings(dir, quiet), unreadable);
  await fs.writeFile(file, JSON.stringify({ version: 2, bewaartermijnen: { chatsHours: 48 } }));
  await assert.rejects(readArchiveSettings(dir, quiet), unreadable);
  for (const bewaartermijnen of [{ chatsHours: 48, uploadsDays: 0 }, { promptsDays: 'veel' }, { imagesDays: 1.5 }, [48]]) {
    await fs.writeFile(file, JSON.stringify({ version: 1, bewaartermijnen }));
    await assert.rejects(readArchiveSettings(dir, quiet), unreadable);
  }
  await fs.writeFile(file, JSON.stringify({
    version: 1,
    bewaartermijnen: { chatsHours: 48 },
    selectielijst: 'Selectielijst voorbeeld',
    categorie: '1.2',
  }));
  const archive = await readArchiveSettings(dir, quiet);
  assert.deepEqual(archive.overrides, { GOVCHAT_CHAT_RETENTION_HOURS: '48' });
  assert.equal(archive.selectielijst, 'Selectielijst voorbeeld');
  const config = readRetentionConfig({ GOVCHAT_CHAT_RETENTION_HOURS: '720', GOVCHAT_UPLOAD_RETENTION_DAYS: '14' }, quiet, archive.overrides);
  assert.equal(config.chatsHours, 48);
  assert.equal(config.uploadsDays, 14);
  assert.equal(config.sweepIntervalMinutes, 60);
  // Zonder keuzes in het paneel publiceert het een bestand zonder termijnen.
  await fs.writeFile(file, JSON.stringify({ version: 1, bewaartermijnen: {}, selectielijst: '', categorie: '' }));
  assert.deepEqual((await readArchiveSettings(dir, quiet)).overrides, {});
});

test('every sweep returns counts per kind, and the round is appended to the monthly destruction report', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'govchat-archief-'));
  const now = new Date('2026-12-18T10:00:00.000Z');
  const config = readRetentionConfig({}, { warn() {} });
  const parts = reportParts(config, now);
  assert.deepEqual(parts.map((part) => part.soort), ['gesprekken', 'uploads', 'prompts', 'afbeeldingen']);
  assert.equal(parts[0].grens, cutoffDate(now, 30, 60).toISOString());

  const previous = process.env.GOVCHAT_GENERATED_IMAGES_DIR;
  process.env.GOVCHAT_GENERATED_IMAGES_DIR = path.join(dir, 'geen-afbeeldingen');
  try {
    const empty = { find: () => ({ sort: () => ({ limit: () => ({ select: () => ({ lean: async () => [] }) }) }) }) };
    const result = await runRetentionSweep({
      db: {},
      mongoose: { models: { Conversation: empty, Message: empty, File: empty, PromptGroup: empty } },
      runAsSystem: (fn) => fn(),
      appConfig: {},
      fileServices: { sweepExpiredFiles: async () => ({ deleted: 4, scanned: 4 }) },
      processDeleteRequest: async () => ({}),
      config,
      logger: { info() {} },
      now,
    });
    assert.deepEqual(result.map((part) => part.aantal), [0, 4, 0, 0]);
  } finally {
    if (previous === undefined) delete process.env.GOVCHAT_GENERATED_IMAGES_DIR;
    else process.env.GOVCHAT_GENERATED_IMAGES_DIR = previous;
  }

  const record = { version: 1, ronde: 'r1', gestart: now.toISOString(), afgerond: now.toISOString(), resultaat: 'geslaagd', onderdelen: parts };
  assert.equal(await recordDestruction({ directory: '', record }), false);
  assert.equal(await recordDestruction({ directory: dir, record }), true);
  assert.equal(await recordDestruction({ directory: dir, record: { ...record, ronde: 'r2' } }), true);
  const lines = (await fs.readFile(path.join(dir, 'vernietiging', '2026-12.jsonl'), 'utf8')).trim().split('\n');
  assert.deepEqual(lines.map((line) => JSON.parse(line).ronde), ['r1', 'r2']);
  assert.doesNotMatch(lines[0], /title|user|text/, 'only counts and terms, no content');
});
