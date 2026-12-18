// Unit test for the App Launcher's tile destinations. Run with `node --test`
// in this folder (or `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { appHrefFromPage } from "../../../shared/app-launcher.js";

test("a tile leads to its own page, to the chat with ?app=<id>, or nowhere on the page itself", () => {
  const here = "/beleidskompas/";
  assert.equal(appHrefFromPage({ id: "chat", target: "navigate", url: "/c/new" }, here), "/c/new");
  assert.equal(appHrefFromPage({ id: "beleidskompas", target: "navigate", url: here }, here), null);
  assert.equal(appHrefFromPage({ id: "afbeelding-generator", target: "imagegen", url: "/govchat-api/image-jobs" }, here), "/c/new?app=afbeelding-generator");
  assert.equal(appHrefFromPage({ id: "extern", url: "https://example.org/" }, here), "https://example.org/");
});
