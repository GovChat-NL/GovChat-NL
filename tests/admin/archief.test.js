"use strict";
// Archief en bewaartermijnen (docs/archief.md): het pakket met MDTO-metagegevens,
// de instellingen die het paneel voor de opruimtaak publiceert, de verantwoording
// van vernietiging en de routes voor beheerders en medewerkers.
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const express = require("express");
const { unzipSync, strFromU8 } = require("fflate");
const { buildArchivePackage, informatieobjectXml, archiefvormerBron } = require("../../services/admin-overlay/admin/lib/archief-mdto");
const { createArchiefSettings } = require("../../services/admin-overlay/admin/lib/archief-settings");
const { createVernietigingLog } = require("../../services/admin-overlay/admin/lib/archief-vernietiging");
const { registerArchiefRoutes, conversationFiles } = require("../../services/admin-overlay/admin/lib/archief-routes");
const { exportSession } = require("../../services/admin-overlay/admin/lib/transcriptie-export");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "archief-"));
const ARCHIVE = { archiefvormer: "Provincie Voorbeeld", archiefvormerId: "00000001234567890000", selectielijst: "Selectielijst voorbeeld 2020", categorie: "1.2 Werkgegevens" };

function order(xml, names) {
  const positions = names.map(name => xml.indexOf(`<${name}>`));
  assert.ok(positions.every(p => p >= 0), `ontbrekend element in ${names.join(", ")}`);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, "elementen staan in de volgorde van het MDTO-schema");
}

test("pakket: bestanden met MDTO-metagegevens, checksum en een leesmij", () => {
  const out = buildArchivePackage({ id: "c-1", naam: 'Overleg <A&B> "x"', soort: "gesprek", omschrijving: "Proef", aangemaakt: "2026-12-01T10:00:00Z", gewijzigd: "2026-12-02T09:00:00Z" },
    [{ ext: "md", data: "# Overleg" }, { ext: "json", data: "{}" }], ARCHIVE, { now: () => new Date("2026-12-18T12:00:00Z") });
  assert.equal(out.type, "application/zip");
  assert.equal(out.filename, "Overleg A&B x (archief).zip");
  const files = unzipSync(new Uint8Array(out.body));
  assert.deepEqual(Object.keys(files).sort(), ["LEESMIJ.txt", "Overleg A&B x.json", "Overleg A&B x.json.mdto.xml", "Overleg A&B x.md", "Overleg A&B x.md.mdto.xml", "Overleg A&B x.mdto.xml"]);

  const io = strFromU8(files["Overleg A&B x.mdto.xml"]);
  assert.match(io, /<MDTO xmlns="https:\/\/www\.nationaalarchief\.nl\/mdto"/);
  order(io, ["identificatie", "naam", "aggregatieniveau", "omschrijving", "dekkingInTijd", "taal", "waardering", "informatiecategorie", "heeftRepresentatie", "archiefvormer", "beperkingGebruik"]);
  assert.match(io, /<naam>Overleg &lt;A&amp;B&gt; &quot;x&quot;<\/naam>/);
  assert.match(io, /<begripLabel>Nog niet bepaald<\/begripLabel>/, "GovChat-NL waardeert niet zelf");
  assert.match(io, /<begripLabel>1\.2 Werkgegevens<\/begripLabel>\s*<begripBegrippenlijst>\s*<verwijzingNaam>Selectielijst voorbeeld 2020/);
  assert.match(io, /<verwijzingNaam>Provincie Voorbeeld<\/verwijzingNaam>\s*<verwijzingIdentificatie>\s*<identificatieKenmerk>00000001234567890000<\/identificatieKenmerk>\s*<identificatieBron>OIN/);

  const bestand = strFromU8(files["Overleg A&B x.md.mdto.xml"]);
  order(bestand, ["identificatie", "naam", "omvang", "bestandsformaat", "checksum", "isRepresentatieVan"]);
  assert.match(bestand, /<omvang>9<\/omvang>/);
  assert.match(bestand, /<begripCode>fmt\/1149<\/begripCode>/);
  assert.match(bestand, new RegExp(`<checksumWaarde>${crypto.createHash("sha256").update("# Overleg").digest("hex")}</checksumWaarde>`));
  assert.match(strFromU8(files["LEESMIJ.txt"]), /documentmanagementsysteem \(DMS\)/);
});

test("pakket: zonder instellingen blijft de MDTO geldig en zegt wat er nog moet", () => {
  const xml = informatieobjectXml({ id: "x", naam: "x", soort: "gesprek" }, {});
  assert.doesNotMatch(xml, /informatiecategorie|dekkingInTijd/);
  assert.match(xml, /<archiefvormer>\s*<verwijzingNaam>Nog in te vullen door de organisatie<\/verwijzingNaam>\s*<\/archiefvormer>/);
  assert.equal(archiefvormerBron("https://identifier.overheid.nl/tooi/id/provincie/pv31"), "TOOI");
  assert.equal(archiefvormerBron("ABC"), "Organisatie");
});

test("transcriptie: de export 'archief' bevat Word, Markdown, JSON en metagegevens", async () => {
  const session = { id: "s1", title: "Teamoverleg", createdAt: "2026-12-01T10:00:00Z", durationMs: 60000, speakers: { A: "Voorzitter" },
    segments: [{ start: 0, end: 1000, speaker: "A", text: "Welkom." }], outputs: { notulen: { status: "done", label: "Notulen", text: "- Besluit: ja" } } };
  const out = await exportSession(session, "archief", { aiLabel: "AI", archive: ARCHIVE });
  assert.equal(out.type, "application/zip");
  const files = unzipSync(new Uint8Array(out.body));
  for (const name of ["Teamoverleg.docx", "Teamoverleg.md", "Teamoverleg.json", "Teamoverleg.mdto.xml", "Teamoverleg.docx.mdto.xml"]) assert.ok(files[name], name);
  const json = JSON.parse(strFromU8(files["Teamoverleg.json"]));
  assert.equal(json.transcriptie[0].spreker, "Voorzitter");
  assert.equal(json.uitwerkingen[0].label, "Notulen");
  assert.match(strFromU8(files["Teamoverleg.mdto.xml"]), /Transcriptie met notulen/);
});

test("instellingen: het paneel publiceert alleen eigen termijnen voor de opruimtaak", () => {
  const dir = tmp();
  const archiveDir = path.join(dir, "archief");
  // Een ongeldige waarde in .env houdt het paneel niet tegen, net als bij de opruimtaak.
  const settings = createArchiefSettings({ dataDir: dir, archiveDir, env: { GOVCHAT_CHAT_RETENTION_HOURS: "nul", GOVCHAT_UPLOAD_RETENTION_DAYS: "14" } });
  assert.equal(settings.values().chatsHours, 720);
  assert.equal(settings.values().uploadsDays, 14);
  settings.publish();
  const read = () => JSON.parse(fs.readFileSync(path.join(archiveDir, "instellingen.json"), "utf8"));
  assert.deepEqual(read().bewaartermijnen, {}, "zonder keuze gelden de omgevingsvariabelen van de opruimtaak");

  settings.save({ chatsHours: 48, categorie: "1.2 Werkgegevens" });
  assert.deepEqual(read().bewaartermijnen, { chatsHours: 48 });
  assert.equal(read().categorie, "1.2 Werkgegevens");
  assert.throws(() => settings.save({ uploadsDays: 0 }), /Bestanden die gebruikers uploaden/);
  assert.throws(() => settings.save({ archiefvormer: "<script>" }), /HTML/);
  settings.reset();
  assert.deepEqual(read().bewaartermijnen, {});
  assert.equal(settings.values().chatButton, true);
});

test("instellingen: als root geschreven krijgt het bestand de eigenaar van de gedeelde map", () => {
  const dir = tmp();
  const archiveDir = path.join(dir, "archief");
  fs.mkdirSync(archiveDir);
  const calls = [];
  // Het paneel draait als root, de opruimtaak als gebruiker 1000 die eigenaar is van de map.
  const ownership = { getuid: () => 0, statSync: () => ({ uid: 1000, gid: 1000 }),
    chownSync: (file, uid, gid) => calls.push({ exists: fs.existsSync(file), name: path.basename(file), uid, gid }) };
  const settings = createArchiefSettings({ dataDir: dir, archiveDir, env: {}, ownership });
  assert.equal(settings.publish(), true);
  assert.equal(calls.length, 1);
  assert.deepEqual({ exists: calls[0].exists, uid: calls[0].uid, gid: calls[0].gid }, { exists: true, uid: 1000, gid: 1000 });
  assert.match(calls[0].name, /^\.instellingen\.json-.*\.tmp$/, "de eigenaar wordt gezet voordat het bestand op zijn plek komt");
  settings.save({ chatsHours: 48 });
  assert.equal(calls.length, 2, "ook na opslaan in het paneel");

  // Niet als root: niets te wijzigen, en een mislukte wijziging houdt het publiceren niet tegen.
  const plain = createArchiefSettings({ dataDir: tmp(), archiveDir: path.join(tmp(), "a"), env: {}, ownership: { ...ownership, getuid: () => 1000, chownSync: () => assert.fail("niet als gewone gebruiker") } });
  assert.equal(plain.publish(), true);
  const failing = createArchiefSettings({ dataDir: tmp(), archiveDir: path.join(tmp(), "b"), env: {}, logger: { error() {} }, ownership: { ...ownership, chownSync: () => { throw new Error("EPERM"); } } });
  assert.equal(failing.publish(), true);
});

function writeLog(dir, records) {
  const folder = path.join(dir, "vernietiging");
  fs.mkdirSync(folder, { recursive: true });
  for (const record of records) fs.appendFileSync(path.join(folder, `${record.gestart.slice(0, 7)}.jsonl`), `${typeof record === "string" ? record : JSON.stringify(record)}\n`);
}
const part = (soort, aantal) => ({ soort, label: soort, termijn: "30 dagen", grens: "2026-11-18T11:00:00.000Z", aantal });
const round = (gestart, aantal, extra = {}) => ({ version: 1, ronde: `r-${gestart}`, gestart, afgerond: gestart, resultaat: "geslaagd", selectielijst: "S", categorie: "C", onderdelen: [part("gesprekken", aantal), part("uploads", 0)], ...extra });

test("verantwoording: maanden, rondes met vernietiging en een CSV zonder formules", () => {
  const dir = tmp();
  writeLog(dir, [round("2026-11-30T10:00:00.000Z", 2), round("2026-12-01T10:00:00.000Z", 0), round("2026-12-01T11:00:00.000Z", 5, { categorie: "=SOM(A1)" }),
    round("2026-12-01T12:00:00.000Z", 0, { resultaat: "mislukt", fout: "MongoError" })]);
  fs.appendFileSync(path.join(dir, "vernietiging", "2026-12.jsonl"), '{"version":1,"gestart":"kapot"\n');
  fs.writeFileSync(path.join(dir, "vernietiging", "notities.txt"), "genegeerd");
  const log = createVernietigingLog({ dir });
  const months = log.months();
  assert.deepEqual(months.map(m => [m.maand, m.rondes, m.mislukt, m.totaal]), [["2026-12", 3, 1, 5], ["2026-11", 1, 0, 2]]);
  assert.deepEqual(log.rounds().map(r => r.totaal), [0, 5], "alleen rondes met vernietiging of een fout, nieuwste eerst");
  assert.equal(log.rounds({ alles: true }).length, 3);
  assert.equal(log.lastRound().resultaat, "mislukt");
  const csv = log.csv("2026");
  assert.ok(csv.startsWith("\ufeffronde;gestart"));
  assert.equal(csv.trim().split("\r\n").length, 1 + 4 * 2);
  assert.match(csv, /;'=SOM\(A1\);/);
  assert.throws(() => log.csv("../x"), /Kies een jaar/);
  assert.equal(createVernietigingLog({ dir: "" }).months().length, 0);
});

function harness({ chatButton = true, conversation, messages, status = 200, admin = true } = {}) {
  const dir = tmp();
  const settings = createArchiefSettings({ dataDir: dir, archiveDir: dir, env: { GOVCHAT_ARCHIEF_KNOP: String(chatButton) } });
  writeLog(dir, [round("2026-12-01T10:00:00.000Z", 3)]);
  const audits = [];
  const app = express();
  registerArchiefRoutes(app, {
    settings, log: createVernietigingLog({ dir }),
    isAuthenticated: () => admin, requireAdminPage: (req, res, next) => next(), sendView: (res, name) => res.send(name),
    requireUser: (req, res, next) => (req.get("authorization") ? next() : res.status(401).json({ ok: false })),
    fetchLibreChat: async (req, endpoint) => {
      const body = endpoint.startsWith("/api/convos/") ? conversation : messages;
      return { ok: status === 200, status, json: async () => body };
    },
    audit: entry => audits.push(entry),
    now: () => Date.parse("2026-12-01T10:30:00Z"),
  });
  return new Promise(resolve => {
    const server = app.listen(0, () => resolve({ url: `http://127.0.0.1:${server.address().port}`, audits, close: () => server.close() }));
  });
}

test("routes: een medewerker downloadt een gesprek als pakket voor het archief", async () => {
  const conversation = { conversationId: "abc-1", title: "Vraag over subsidie", createdAt: "2026-12-01T10:00:00Z", updatedAt: "2026-12-01T10:05:00Z" };
  const messages = [
    { conversationId: "abc-1", sender: "GovChat", content: [{ type: "text", text: "Dat kan via het loket." }], createdAt: "2026-12-01T10:00:05Z" },
    { conversationId: "abc-1", isCreatedByUser: true, text: "Hoe vraag ik subsidie aan?", createdAt: "2026-12-01T10:00:00Z" },
  ];
  const h = await harness({ conversation, messages });
  try {
    assert.equal((await fetch(`${h.url}/api/archief/gesprek/abc-1`)).status, 401);
    assert.deepEqual(await (await fetch(`${h.url}/api/archief/config`, { headers: { authorization: "Bearer x" } })).json(), { ok: true, knop: true });
    const response = await fetch(`${h.url}/api/archief/gesprek/abc-1`, { headers: { authorization: "Bearer x" } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-disposition"), /Vraag%20over%20subsidie%20\(archief\)\.zip/);
    const files = unzipSync(new Uint8Array(await response.arrayBuffer()));
    const md = strFromU8(files["Vraag over subsidie.md"]);
    assert.ok(md.indexOf("Hoe vraag ik subsidie aan?") < md.indexOf("Dat kan via het loket."), "berichten op tijdsvolgorde");
    assert.match(strFromU8(files["Vraag over subsidie.mdto.xml"]), /<identificatieKenmerk>abc-1<\/identificatieKenmerk>/);
    assert.equal((await fetch(`${h.url}/api/archief/gesprek/new`, { headers: { authorization: "Bearer x" } })).status, 400);
  } finally { h.close(); }
});

test("routes: een gesprek van een ander of een uitgezette knop geeft niets terug", async () => {
  const other = await harness({ conversation: { conversationId: "iets-anders" }, messages: [] });
  try { assert.equal((await fetch(`${other.url}/api/archief/gesprek/abc-1`, { headers: { authorization: "Bearer x" } })).status, 404); } finally { other.close(); }
  const missing = await harness({ status: 404 });
  try { assert.equal((await fetch(`${missing.url}/api/archief/gesprek/abc-1`, { headers: { authorization: "Bearer x" } })).status, 404); } finally { missing.close(); }
  const off = await harness({ chatButton: false, conversation: { conversationId: "abc-1" }, messages: [] });
  try {
    assert.equal((await (await fetch(`${off.url}/api/archief/config`, { headers: { authorization: "Bearer x" } })).json()).knop, false);
    assert.equal((await fetch(`${off.url}/api/archief/gesprek/abc-1`, { headers: { authorization: "Bearer x" } })).status, 404);
  } finally { off.close(); }
});

test("routes: beheer leest instellingen en verantwoording; een download komt in het logboek", async () => {
  const h = await harness();
  try {
    const state = await (await fetch(`${h.url}/api/admin/archief`)).json();
    assert.equal(state.status.gedeeld, true);
    assert.equal(state.status.achter, false);
    assert.equal(state.maanden[0].totaal, 3);
    assert.ok(state.settings.find(row => row.key === "chatsHours"));
    const saved = await fetch(`${h.url}/api/admin/archief`, { method: "PUT", headers: { "content-type": "application/json", origin: h.url, "sec-fetch-site": "same-origin" }, body: JSON.stringify({ overrides: { promptsDays: 365 } }) });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).settings.find(row => row.key === "promptsDays").source, "admin");
    const cross = await fetch(`${h.url}/api/admin/archief`, { method: "PUT", headers: { "content-type": "application/json", origin: "https://elders.example", "sec-fetch-site": "cross-site" }, body: "{}" });
    assert.equal(cross.status, 403);
    const csv = await fetch(`${h.url}/api/admin/archief/vernietiging/download?periode=2026&format=csv`);
    assert.equal(csv.status, 200);
    assert.match(csv.headers.get("content-type"), /text\/csv/);
    assert.deepEqual(h.audits.map(entry => entry.event), ["verantwoording vernietiging gedownload"]);
    assert.equal((await fetch(`${h.url}/api/admin/archief/vernietiging/download?periode=foo`)).status, 400);
  } finally { h.close(); }
  const anonymous = await harness({ admin: false });
  try { assert.equal((await fetch(`${anonymous.url}/api/admin/archief`)).status, 401); } finally { anonymous.close(); }
});

test("gesprek: tekst uit onderdelen, zonder denkstappen", () => {
  const { json } = conversationFiles({ title: "T" }, [{ sender: "GovChat", content: [{ type: "think", think: "geheim" }, { type: "text", text: "Antwoord" }, { type: "image_url" }] }]);
  assert.equal(JSON.parse(json).berichten[0].tekst, "Antwoord\n[image_url]");
});
