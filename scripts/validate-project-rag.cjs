'use strict';
// Run inside LibreChat with its supported short-lived RAG service-token helper.
// This is NOT an application login or a browser/auth bypass. No Mongo records.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const installed = createRequire('/app/package.json');
const axios = installed('axios');
const FormData = installed('form-data');
const { generateShortLivedToken } = installed('@librechat/api');

async function main() {
  const base = 'http://projects-rag-router:8000';
  const owners = [crypto.randomBytes(12).toString('hex'), crypto.randomBytes(12).toString('hex')];
  const files = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  const bodies = ['Project Amber: het onderzoeksbudget is 41723 euro; code AMBER-41723.',
    'Project Violet: de vergaderlocatie is Zwolle; code VIOLET-ZWOLLE.',
    'Private project Green: de toegangscode is GREEN-90218.'];
  const ownerFor = [owners[0], owners[0], owners[1]];
  const names = files.map(() => 'govchat-rag-acceptance.txt');
  const fixtures = process.env.PROJECTS_RAG_FIXTURES_DIR;
  if (fixtures) {
    assert.equal(JSON.parse(fs.readFileSync(path.join(fixtures, 'manifest.json'))).synthetic_only, true);
    for (const name of ['digital.pdf', 'beleid.docx']) {
      files.push(crypto.randomUUID());
      ownerFor.push(owners[0]);
      names.push(name);
      bodies.push(fs.readFileSync(path.join(fixtures, name)));
    }
  }
  const headers = owner => ({ Authorization: `Bearer ${generateShortLivedToken(owner)}` });
  const checks = [];
  const request = async (method, route, data, owner) => axios({ method, url: base + route,
    data, headers: owner ? headers(owner) : {}, timeout: 90000, validateStatus: () => true });
  try {
    assert.equal((await request('get', '/health')).status, 200);
    assert.equal((await request('post', '/query', { file_id: files[0], query: 'budget' })).status, 401);
    checks.push('unauthenticated query rejected');
    for (let i = 0; i < files.length; i++) {
      const form = new FormData();
      form.append('file_id', files[i]);
      form.append('file', Buffer.from(bodies[i]), { filename: names[i] });
      const response = await axios.post(base + '/embed', form, { headers: { ...form.getHeaders(), ...headers(ownerFor[i]) },
        timeout: 90000, validateStatus: () => true });
      assert.equal(response.status, 200, 'real embedding upload must succeed');
    }
    checks.push(`${files.length} documents actually embedded`);
    if (fixtures) {
      for (let i = 3; i < files.length; i++) {
        const response = await request('post', '/query', { file_id: files[i], query: 'financiele verantwoording 2026', k: 4 }, owners[0]);
        assert.equal(response.status, 200);
        assert.ok(response.data.some(([doc]) => doc.page_content.includes('2026')));
      }
      checks.push('digital PDF and DOCX native RAG embeddings retrieved');
    }
    const own = await request('post', '/query_multiple', { file_ids: [files[0]], query: 'Wat is het onderzoeksbudget?', k: 4 }, owners[0]);
    assert.equal(own.status, 200);
    assert.ok(own.data.some(([doc]) => doc.page_content.includes('AMBER-41723')));
    assert.ok(own.data.every(([doc]) => doc.metadata.file_id === files[0]));
    checks.push('semantic retrieval and project file allowlist');
    const outside = await request('post', '/query_multiple', { file_ids: [files[0]], query: 'VIOLET-ZWOLLE vergaderlocatie', k: 4 }, owners[0]);
    assert.equal(outside.status, 200);
    assert.ok(outside.data.every(([doc]) => !doc.page_content.includes('VIOLET-ZWOLLE')));
    checks.push('same-owner other-project document excluded');
    const foreign = await request('post', '/query', { file_id: files[2], query: 'GREEN-90218', k: 4 }, owners[0]);
    assert.equal(foreign.status, 200);
    assert.deepEqual(foreign.data, []);
    checks.push('other-owner document excluded before ranking');
    const mixed = await request('post', '/query_multiple', { file_ids: [files[0], files[2]], query: 'toegangscode', k: 4 }, owners[0]);
    assert.equal(mixed.status, 200);
    assert.ok(mixed.data.every(([doc]) => doc.metadata.file_id === files[0]));
    checks.push('mixed-owner file list does not widen authorization');
    const forbiddenDelete = await request('delete', '/documents', [files[2]], owners[0]);
    assert.equal(forbiddenDelete.status, 404);
    checks.push('foreign deletion rejected');
  } finally {
    for (let i = 0; i < files.length; i++) {
      const response = await request('delete', '/documents', [files[i]], ownerFor[i]);
      assert.ok([200, 404].includes(response.status), 'cleanup must be confirmed');
      const verify = await request('post', '/query', { file_id: files[i], query: 'cleanup', k: 4 }, ownerFor[i]);
      assert.equal(verify.status, 200);
      assert.deepEqual(verify.data, [], 'no acceptance vectors may remain');
    }
    checks.push('test vectors deleted and absence verified');
  }
  console.log(JSON.stringify({ ok: true, scope: 'native RAG service, not browser E2E', checks }));
  process.exit(0);
}
main().catch(error => {
  // Axios errors may carry credentials; never dump error objects or request config.
  console.error(JSON.stringify({ ok: false, type: error.name, frames: String(error.stack).split('\n').slice(1, 5), status: error.response?.status, code: error.code,
    assertion: error.code === 'ERR_ASSERTION' ? error.message : undefined }));
  process.exit(1);
});
