// Unit tests for format/email.js. Run with `node --test` in this folder (or
// `make test-beleidskompas` from the repository root).

import test from "node:test";
import assert from "node:assert/strict";

import { emailIn } from "../format/email.js";

test("emailIn finds the address in the referral to the kennisteam", () => {
  assert.equal(emailIn("Je kunt contact opnemen met het kennisteam: email123@email.com"), "email123@email.com");
  assert.equal(emailIn("Je kunt contact opnemen met kennis.team+bk@provincie-limburg.nl."), "kennis.team+bk@provincie-limburg.nl");
  assert.equal(emailIn("Geen adres hier."), "");
});
