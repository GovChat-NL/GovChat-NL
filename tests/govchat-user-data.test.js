'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const {
  createUserDataProcessor,
  deleteUser,
  exportUser,
  inventory,
  localPath,
  sanitize,
  searchUsers,
  userModels,
} = require('../scripts/govchat-user-data');

// ── A tiny in-memory stand-in for mongoose, enough for the queries the module makes ──

class FakeObjectId {
  constructor(value) {
    if (!/^[a-f0-9]{24}$/i.test(String(value))) throw new Error('invalid ObjectId');
    this.value = String(value).toLowerCase();
    this._bsontype = 'ObjectId';
  }
  toString() { return this.value; }
  toHexString() { return this.value; }
}

const same = (a, b) => String(a) === String(b);
function matchValue(actual, condition) {
  if (condition instanceof RegExp) return typeof actual === 'string' && condition.test(actual);
  if (condition && typeof condition === 'object' && !(condition instanceof FakeObjectId) && '$in' in condition) {
    const list = Array.isArray(actual) ? actual : [actual];
    return list.some((item) => condition.$in.some((wanted) => same(item, wanted)));
  }
  if (Array.isArray(actual)) return actual.some((item) => same(item, condition));
  return actual !== undefined && same(actual, condition);
}
function matches(doc, filter) {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return condition.some((part) => matches(doc, part));
    return matchValue(doc[key], condition);
  });
}
class Query {
  constructor(docs) { this.docs = docs; }
  limit(n) { this.docs = this.docs.slice(0, n); return this; }
  select() { return this; }
  sort() { return this; }
  lean() { return this; }
  cursor() { return this.docs.map((doc) => ({ ...doc })); }
  then(resolve, reject) { return Promise.resolve(this.docs.map((doc) => ({ ...doc }))).then(resolve, reject); }
}
function fakeModel(name, paths, collection = `${name.toLowerCase()}s`) {
  const model = {
    docs: [],
    schema: { path: (p) => (paths.includes(p) ? {} : undefined) },
    collection: { collectionName: collection },
    find: (filter = {}) => new Query(model.docs.filter((doc) => matches(doc, filter))),
    findById: (id) => ({ lean: () => new Query(model.docs.filter((doc) => same(doc._id, id))).then((list) => list[0] ?? null) }),
    countDocuments: async (filter = {}) => model.docs.filter((doc) => matches(doc, filter)).length,
    exists: async (filter) => model.docs.some((doc) => matches(doc, filter)),
    deleteMany: async (filter) => {
      const before = model.docs.length;
      model.docs = model.docs.filter((doc) => !matches(doc, filter));
      return { deletedCount: before - model.docs.length };
    },
    deleteOne: async (filter) => {
      const index = model.docs.findIndex((doc) => matches(doc, filter));
      if (index >= 0) model.docs.splice(index, 1);
      return { deletedCount: index >= 0 ? 1 : 0 };
    },
    updateMany: async (filter, update) => {
      let modified = 0;
      for (const doc of model.docs.filter((item) => matches(item, filter))) {
        for (const [field, condition] of Object.entries(update.$pull)) {
          doc[field] = doc[field].filter((item) => !matchValue(item, condition));
        }
        modified += 1;
      }
      return { modifiedCount: modified };
    },
  };
  return model;
}

const ANNA = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const BOB = 'bbbbbbbbbbbbbbbbbbbbbbbb';

function makeWorld() {
  const models = {
    User: fakeModel('User', ['name', 'email', 'username']),
    Conversation: fakeModel('Conversation', ['user', 'conversationId', 'title']),
    Message: fakeModel('Message', ['user', 'conversationId', 'text']),
    File: fakeModel('File', ['user', 'file_id', 'filepath']),
    Key: fakeModel('Key', ['userId', 'value']),
    PromptGroup: fakeModel('PromptGroup', ['author', 'name']),
    AclEntry: fakeModel('AclEntry', ['principalType', 'principalId', 'grantedBy']),
    Group: fakeModel('Group', ['name', 'memberIds']),
    AccessRole: fakeModel('AccessRole', ['name', 'createdBy']),
    Banner: fakeModel('Banner', ['message']),
  };
  const mongoose = { models, Types: { ObjectId: FakeObjectId } };
  const oid = (value) => new FakeObjectId(value);
  models.User.docs.push(
    { _id: oid(ANNA), name: 'Anna Voorbeeld', email: 'anna@example.test', username: 'anna', password: 'hash', totpSecret: 'totp', provider: 'local', createdAt: new Date('2026-01-02') },
    { _id: oid(BOB), name: 'Bob Voorbeeld', email: 'bob@example.test', provider: 'openid' },
  );
  models.Conversation.docs.push({ _id: 'c1', conversationId: 'c1', user: ANNA, title: 'Vraag over verlof' }, { _id: 'c2', conversationId: 'c2', user: BOB, title: 'Van Bob' });
  models.Message.docs.push({ _id: 'm1', conversationId: 'c1', user: ANNA, text: 'Hoeveel verlofdagen heb ik?' }, { _id: 'm2', conversationId: 'c2', user: BOB, text: 'Bob' });
  models.File.docs.push({ _id: 'f1', user: oid(ANNA), file_id: 'file-1', filename: 'notitie.txt', filepath: `/uploads/${ANNA}/file-1__notitie.txt`, source: 'local' });
  models.Key.docs.push({ _id: 'k1', userId: oid(ANNA), name: 'openAI', value: 'versleutelde-sleutel' });
  models.PromptGroup.docs.push({ _id: 'p1', author: oid(ANNA), name: 'Mijn prompt' });
  models.AclEntry.docs.push({ _id: 'a1', principalType: 'user', principalId: oid(ANNA), grantedBy: oid(BOB) }, { _id: 'a2', principalType: 'group', principalId: oid(ANNA) });
  models.Group.docs.push({ _id: 'g1', name: 'Team', memberIds: [ANNA, BOB] });
  models.AccessRole.docs.push({ _id: 'r1', name: 'Eigen rol', createdBy: oid(ANNA) });
  return { mongoose, models };
}

function storage() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'govchat-avg-'));
  const uploadsDir = path.join(root, 'uploads');
  fs.mkdirSync(path.join(uploadsDir, ANNA), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, ANNA, 'file-1__notitie.txt'), 'inhoud van Anna');
  fs.mkdirSync(path.join(uploadsDir, BOB), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir, BOB, 'x.txt'), 'van Bob');
  return { root, uploadsDir, imagesDir: path.join(root, 'images') };
}

test('collections with an owner field are found from the schemas, the user model and unrelated models are not', () => {
  const { mongoose } = makeWorld();
  const names = userModels(mongoose).map((entry) => entry.name);
  assert.deepEqual(names, ['AccessRole', 'AclEntry', 'Conversation', 'File', 'Group', 'Key', 'Message', 'PromptGroup']);
});

test('search finds a user by exact e-mail address, by id and by part of the name', async () => {
  const { mongoose } = makeWorld();
  assert.deepEqual((await searchUsers({ mongoose, query: 'ANNA@example.test' })).map((u) => u.id), [ANNA]);
  assert.deepEqual((await searchUsers({ mongoose, query: 'anna@example' })).map((u) => u.id), []);
  assert.deepEqual((await searchUsers({ mongoose, query: BOB })).map((u) => u.id), [BOB]);
  assert.deepEqual((await searchUsers({ mongoose, query: 'voorbeeld' })).map((u) => u.id).sort(), [ANNA, BOB]);
  assert.deepEqual(await searchUsers({ mongoose, query: 'a' }), []);
  // A regex in the query is text, not a pattern.
  assert.deepEqual(await searchUsers({ mongoose, query: '.*' }), []);
});

test('inventory counts owned records, memberships, references and stored files', async () => {
  const { mongoose } = makeWorld();
  const store = storage();
  const found = await inventory({ mongoose, userId: ANNA, storageDirs: [store.uploadsDir] });
  assert.equal(found.user.email, 'anna@example.test');
  assert.deepEqual(found.owned.map((item) => `${item.model}:${item.count}`), ['AclEntry:1', 'Conversation:1', 'File:1', 'Key:1', 'Message:1', 'PromptGroup:1']);
  assert.deepEqual(found.memberships.map((item) => item.model), ['Group']);
  assert.deepEqual(found.references.map((item) => item.model), ['AccessRole']);
  assert.deepEqual(found.storage, [{ dir: 'uploads', files: 1 }]);
  await assert.rejects(inventory({ mongoose, userId: '../etc' }), /Ongeldige gebruiker/);
});

test('export holds the records and files of the user only, without passwords or key values', async () => {
  const { mongoose } = makeWorld();
  const store = storage();
  const resultDir = path.join(store.root, 'result');
  const result = await exportUser({ mongoose, userId: ANNA, resultDir, storage: store });
  assert.equal(result.found, true);
  assert.equal(result.account.password, undefined);
  assert.equal(result.account.totpSecret, undefined);
  assert.equal(result.account.email, 'anna@example.test');
  const all = fs.readdirSync(path.join(resultDir, 'collections')).map((name) => fs.readFileSync(path.join(resultDir, 'collections', name), 'utf8')).join('\n');
  assert.match(all, /Hoeveel verlofdagen/);
  assert.doesNotMatch(all, /Bob/);
  assert.doesNotMatch(all, /versleutelde-sleutel/);
  const keys = JSON.parse(fs.readFileSync(path.join(resultDir, 'collections', 'Key.json'), 'utf8'));
  assert.equal(keys[0].name, 'openAI');
  assert.match(keys[0].inhoud, /niet meegenomen/);
  assert.deepEqual(result.files.map((file) => file.path), ['bestanden/file-1-notitie.txt']);
  assert.equal(fs.readFileSync(path.join(resultDir, 'files', 'file-1-notitie.txt'), 'utf8'), 'inhoud van Anna');
  assert.deepEqual(await exportUser({ mongoose, userId: 'cccccccccccccccccccccccc', resultDir: path.join(store.root, 'r2'), storage: store }), { found: false });
});

test('a file path outside the storage is never read', () => {
  const store = { uploadsDir: '/data/uploads', imagesDir: '/data/images' };
  assert.equal(localPath(`/uploads/${ANNA}/a.txt`, store), `/data/uploads/${ANNA}/a.txt`);
  assert.equal(localPath('/uploads/../../etc/passwd', store), null);
  assert.equal(localPath('/etc/passwd', store), null);
  assert.equal(localPath('/images/x/../../secret', store), null);
});

test('sanitize drops secrets at any depth and makes ids readable', () => {
  const out = sanitize({ _id: new FakeObjectId(ANNA), nested: { refreshToken: 'x', ok: 1, list: [{ password: 'p', text: 't' }] }, __v: 3, at: new Date('2026-01-01T00:00:00Z') });
  assert.deepEqual(out, { _id: ANNA, nested: { ok: 1, list: [{ text: 't' }] }, at: '2026-01-01T00:00:00.000Z' });
});

test('delete removes everything of the user through LibreChat first, leaves others alone and verifies the result', async () => {
  const { mongoose, models } = makeWorld();
  const store = storage();
  const calls = [];
  const db = {
    deleteConvos: async (user, filter, options) => {
      calls.push(['deleteConvos', user, filter, options]);
      const ids = models.Conversation.docs.filter((doc) => doc.user === user).map((doc) => doc.conversationId);
      await models.Message.deleteMany({ conversationId: { $in: ids } });
      return models.Conversation.deleteMany({ user });
    },
    deletePromptGroup: async ({ _id }) => { calls.push(['deletePromptGroup', _id]); return models.PromptGroup.deleteMany({ _id }); },
  };
  const processDeleteRequest = async ({ req, files }) => {
    calls.push(['processDeleteRequest', req.user.id, files.map((file) => file.file_id)]);
    await models.File.deleteMany({ file_id: { $in: files.map((file) => file.file_id) } });
    return { failedFileIds: [] };
  };
  const result = await deleteUser({ mongoose, db, userId: ANNA, processDeleteRequest, storageDirs: [store.uploadsDir], logger: { error() {} } });
  assert.equal(result.complete, true, JSON.stringify(result));
  assert.deepEqual(calls.map((call) => call[0]), ['processDeleteRequest', 'deleteConvos', 'deletePromptGroup']);
  assert.deepEqual(result.remaining, []);
  assert.equal(models.User.docs.length, 1);
  assert.equal(models.Message.docs.length, 1);
  assert.equal(models.Message.docs[0].user, BOB);
  assert.deepEqual(models.Group.docs[0].memberIds, [BOB]);
  assert.deepEqual(models.AclEntry.docs.map((doc) => doc._id), ['a2'], 'a group principal with the same id is not the user');
  assert.equal(models.AccessRole.docs.length, 1, 'an organisation record that only names its maker stays');
  assert.deepEqual(result.references.map((item) => item.model), ['AccessRole']);
  assert.equal(fs.existsSync(path.join(store.uploadsDir, ANNA)), false);
  assert.equal(fs.existsSync(path.join(store.uploadsDir, BOB, 'x.txt')), true);
});

test('a failing step does not stop the rest, and the check reports what is left', async () => {
  const { mongoose } = makeWorld();
  const processDeleteRequest = async ({ files }) => ({ failedFileIds: files.map((file) => file.file_id) });
  // Keep the file record too, as LibreChat does when the storage refuses.
  mongoose.models.File.deleteMany = async () => ({ deletedCount: 0 });
  const result = await deleteUser({ mongoose, userId: ANNA, processDeleteRequest, logger: { error() {} } });
  assert.equal(result.complete, false);
  assert.deepEqual(result.remaining.map((item) => item.model), ['File']);
  assert.equal(result.steps.find((step) => step.step === 'bestanden uit de opslag').ok, false);
  assert.equal(mongoose.models.Conversation.docs.some((doc) => doc.user === ANNA), false);
});

test('the queue handles each request once, writes the result and ignores invalid requests', async () => {
  const { mongoose } = makeWorld();
  const store = storage();
  const dir = path.join(store.root, 'privacy');
  const warnings = [];
  const processor = createUserDataProcessor({ dir, mongoose, storage: store, logger: { info() {}, warn: (m) => warnings.push(m), error() {} } });
  await processor.tick();
  const requests = path.join(dir, 'requests');
  const id = '11111111-2222-4333-8444-555555555555';
  fs.writeFileSync(path.join(requests, `${id}.json`), JSON.stringify({ id, action: 'search', query: 'anna@example.test' }));
  fs.writeFileSync(path.join(requests, '99999999-2222-4333-8444-555555555555.json'), JSON.stringify({ id: '99999999-2222-4333-8444-555555555555', action: 'drop-database' }));
  await processor.tick();
  assert.deepEqual(fs.readdirSync(requests), []);
  const result = JSON.parse(fs.readFileSync(path.join(dir, 'results', id, 'result.json'), 'utf8'));
  assert.equal(result.ok, true);
  assert.deepEqual(result.users.map((u) => u.id), [ANNA]);
  assert.equal(fs.existsSync(path.join(dir, 'results', '99999999-2222-4333-8444-555555555555')), false);
  assert.equal(warnings.length, 1);
  assert.ok(Date.parse(JSON.parse(fs.readFileSync(path.join(dir, 'worker.json'), 'utf8')).at) > 0);
});

test('old results are cleaned up', async () => {
  const { mongoose } = makeWorld();
  const store = storage();
  const dir = path.join(store.root, 'privacy');
  let clock = Date.now();
  const processor = createUserDataProcessor({ dir, mongoose, storage: store, now: () => clock, resultTtlMs: 1000, logger: { info() {}, warn() {}, error() {} } });
  fs.mkdirSync(path.join(dir, 'results', 'old'), { recursive: true });
  const past = new Date(Date.now() - 5000);
  fs.utimesSync(path.join(dir, 'results', 'old'), past, past);
  clock += 10;
  await processor.tick();
  assert.equal(fs.existsSync(path.join(dir, 'results', 'old')), false);
});
