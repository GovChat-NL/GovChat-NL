// Unit tests for the preliminary text from the browser. Run with `node --test` in this folder.
import test from "node:test";
import assert from "node:assert/strict";
import { LivePreview, PreviewLines, localStatus, installLocal, speechLang, coverage } from "../preview.js";

function result(text, isFinal) { const r = [{ transcript: text }]; r.isFinal = isFinal; return r; }

class FakeRecognition {
  static instances = [];
  static status = "available";
  static async available(opts) { FakeRecognition.lastAvailable = opts; return FakeRecognition.status; }
  static async install(opts) { FakeRecognition.lastInstall = opts; return true; }
  constructor() { FakeRecognition.instances.push(this); this.started = false; }
  start(track) { this.started = true; this.track = track; }
  abort() { this.started = false; }
}

test("only on-device recognition is asked for", async () => {
  assert.equal(await localStatus("nl-NL", FakeRecognition), "available");
  assert.deepEqual(FakeRecognition.lastAvailable, { langs: ["nl-NL"], processLocally: true });
  assert.equal(await installLocal("nl-NL", FakeRecognition), true);
  assert.equal(FakeRecognition.lastInstall.processLocally, true);
  assert.equal(await localStatus("nl-NL", null), "unsupported", "Safari has no on-device check, so no preview");
  assert.equal(await localStatus("nl-NL", function Old() {}), "unsupported", "browsers before 139 have no available()");
  assert.equal(speechLang("nl"), "nl-NL"); assert.equal(speechLang("auto"), "nl-NL"); assert.equal(speechLang("en"), "en-US");
});

test("recogniser runs locally on the recording track and restarts after silence", async () => {
  FakeRecognition.instances = [];
  let now = 1000;
  const track = { kind: "audio" };
  const p = new LivePreview({ lang: "nl-NL", track, timeline: () => now, Impl: FakeRecognition });
  p.start();
  const rec = FakeRecognition.instances[0];
  assert.equal(rec.processLocally, true);
  assert.equal(rec.lang, "nl-NL"); assert.equal(rec.continuous, true); assert.equal(rec.track, track);
  rec.onresult({ resultIndex: 0, results: [result("goedemorgen", false)] });
  now = 2500;
  rec.onresult({ resultIndex: 0, results: [result("goedemorgen allemaal", true)] });
  assert.deepEqual(p.lines.lines(), [{ atMs: 1000, text: "goedemorgen allemaal" }], "line keeps the time it was first heard");
  rec.onend();
  await new Promise(r => setTimeout(r, 300));
  assert.equal(FakeRecognition.instances.length, 2, "started again");
  p.stop();
  FakeRecognition.instances[1].onend();
  await new Promise(r => setTimeout(r, 300));
  assert.equal(FakeRecognition.instances.length, 2, "no restart after stop");
});

test("a missing language pack stops the preview instead of using the cloud", () => {
  FakeRecognition.instances = [];
  const p = new LivePreview({ lang: "nl-NL", timeline: () => 0, Impl: FakeRecognition });
  let reason = "";
  p.addEventListener("unavailable", e => { reason = e.detail.reason; });
  p.start();
  FakeRecognition.instances[0].onerror({ error: "language-not-supported" });
  FakeRecognition.instances[0].onend();
  assert.equal(reason, "language-not-supported");
  assert.equal(p.running, false);
  assert.equal(FakeRecognition.instances.length, 1);
});

test("lines disappear once the server has transcribed that moment", () => {
  const lines = new PreviewLines();
  lines.final = [{ atMs: 1000, text: "a" }, { atMs: 7000, text: "b" }, { atMs: 15000, text: "c" }];
  const covered = coverage([
    { startMs: 0, durationMs: 5000, done: true },
    { startMs: 6000, durationMs: 5000, done: false },
    { startMs: 12000, durationMs: 5000, done: true },
  ]);
  lines.prune(covered);
  assert.deepEqual(lines.lines().map(l => l.text), ["b"], "only the line in the chunk still waiting stays");
  assert.equal(coverage([{ startMs: 0, durationMs: 4000, done: true }])(5500), false, "after the last transcribed chunk");
  assert.equal(coverage([{ startMs: 0, durationMs: 4000, done: true }, { startMs: 9000, durationMs: 4000, done: true }])(6000), true, "a silent stretch between chunks");
});
