"use strict";

// The browser reaches the Beleidskompas store only through nginx
// (nginx/librechat-overlay.conf), and only its /my endpoints.

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const conf = fs.readFileSync(path.join(__dirname, "../../../../nginx/librechat-overlay.conf"), "utf-8");
const locations = [...conf.matchAll(/^ {2}location (.+) \{$([\s\S]*?)^ {2}\}$/gm)].map(([, match, body]) => ({ match, body }));

test("the browser path for Beleidskompas maps only to /api/beleidskompas/my/", () => {
  const store = locations.filter((l) => l.match === "^~ /govchat-api/beleidskompas/");
  assert.equal(store.length, 1);
  assert.match(store[0].body, /^\s*rewrite \^\/govchat-api\/beleidskompas\/\(\.\*\)\$ \/api\/beleidskompas\/my\/\$1 break;$/m);
  assert.match(store[0].body, /^\s*proxy_pass http:\/\/\$govchat_admin_upstream;$/m);
});

test("a Beleidskompas path in other letter case ends in 404 instead of the general browser path", () => {
  const general = locations.filter((l) => l.match === "^~ /govchat-api/");
  assert.equal(general.length, 1);
  assert.match(general[0].body, /^ {4}location ~\* \^\/govchat-api\/beleidskompas\/ \{\n {6}return 404;\n {4}\}$/m);
});

test("no location sends the browser to a Beleidskompas store endpoint outside /my", () => {
  const targets = locations.flatMap(({ match, body }) => [...body.matchAll(/^\s*(?:rewrite \S+|proxy_pass) ([^\s;]+)/gm)].map(([, target]) => ({ match, target })));
  assert.ok(targets.some(({ target }) => target === "/api/beleidskompas/my/$1"));
  for (const { match, target } of targets) {
    if (/\/api\/beleidskompas/i.test(target)) assert.match(target, /^\/api\/beleidskompas\/my\//, `location ${match}`);
  }
});
