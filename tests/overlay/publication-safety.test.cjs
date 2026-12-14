'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');

test('public Versimpelaar guides contain no operational hosts, private evidence links or retired acceptance references', () => {
  for (const file of ['README.md', 'docs/versimpelaar.md', 'docs/versimpelaar-api.md']) {
    const text = fs.readFileSync(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, /[\w.-]+\.(?:prvlimburg\.nl|elest\.io|elestio\.[a-z.]+)/i, `${file}: operational host`);
    assert.doesNotMatch(text, /\/opt\/app\/|(?:\.\.\/)*runtime\/|file:\/\//i, `${file}: private runtime evidence`);
    assert.doesNotMatch(text, /versimpelaar-(?:live-mapping|streamlined-ui|upload-and-ui-fixes)-acceptance\.md/i, `${file}: deployment-only report reference`);
    for (const match of text.matchAll(/https?:\/\/[^\s<>"'`]+/g)) {
      const url = new URL(match[0]);
      assert.equal(url.username + url.password, '', `${file}: URL credentials`);
      if (file === 'README.md') continue; // Existing public project/upstream links are expected.
      assert.ok(['localhost', '127.0.0.1', 'n8n', 'chat-api', 'litellm'].includes(url.hostname)
        || /(?:^example\.(?:com|org|net)$|\.(?:invalid|test)$)/.test(url.hostname), `${file}: use relative routes or portable example URLs`);
    }
  }
});
