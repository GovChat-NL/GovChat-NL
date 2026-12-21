'use strict';
// Herkennen van mogelijke aanvallen (services/admin-overlay/admin/lib/attack-patterns.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { detectAttacks, findingsPerDay, LIMITS } = require(path.join(__dirname, '../../services/admin-overlay/admin/lib/attack-patterns.js'));

const NOW = Date.parse('2026-12-18T12:00:00Z');
const MIN = 60_000;
const at = (minutesAgo) => new Date(NOW - minutesAgo * MIN).toISOString();
// Verzonnen documentatie-adressen (RFC 5737) en plaatsen.
const PLACES = {
  '192.0.2.1': { kind: 'plaats', city: 'Voorbeeldstad', country: 'Nederland', countryCode: 'NL', lat: 52.1, lon: 5.1 },
  '198.51.100.7': { kind: 'plaats', city: 'Verweg', country: 'Brazilië', countryCode: 'BR', lat: -23.5, lon: -46.6 },
};
const locate = (ip) => PLACES[ip] || { kind: 'onbekend' };
const run = (input) => detectAttacks({ locate, now: NOW, from: NOW - 7 * 86_400_000, to: NOW, failedPerHour: 10, ...input });
const kinds = (result) => result.findings.map((f) => f.kind);

test('niets bijzonders geeft geen vondsten, wel de grenzen van wat te zien is', () => {
  const result = run({ audit: [
    { at: at(300), event: 'mislukte aanmelding', ip: '192.0.2.1' },
    { at: at(299), event: 'aanmelding', ip: '192.0.2.1', actor: 'Beheerder A' },
  ] });
  assert.deepEqual(result.findings, []);
  assert.ok(LIMITS.some(([title]) => title === 'IP-spoofing'));
});

test('veel mislukte pogingen vanaf één adres is wachtwoord raden, met adres en plaats', () => {
  const audit = Array.from({ length: 12 }, (_, i) => ({ at: at(60 - i * 3), event: 'mislukte aanmelding', ip: '198.51.100.7' }));
  const result = run({ audit });
  assert.deepEqual(kinds(result), ['wachtwoord-raden']);
  const finding = result.findings[0];
  assert.equal(finding.severity, 'waarschuwing');
  assert.equal(finding.address, '198.51.100.7');
  assert.equal(finding.place, 'Verweg, Brazilië');
  assert.match(finding.why, /12 mislukte aanmeldingen in 33 minuten/);
  assert.match(finding.advice, /Blokkeer/);
});

test('een geslaagde aanmelding na raden is ernstig', () => {
  const audit = Array.from({ length: 12 }, (_, i) => ({ at: at(40 - i * 3), event: 'mislukte aanmelding', ip: '198.51.100.7' }));
  audit.push({ at: at(2), event: 'aanmelding', ip: '198.51.100.7', actor: 'Beheerder B' });
  const result = run({ audit });
  assert.equal(result.findings[0].kind, 'gelukt-na-raden');
  assert.equal(result.findings[0].severity, 'ernstig');
  assert.equal(result.counts.ernstig, 1);
});

test('een paar pogingen vanaf veel adressen is verspreid raden', () => {
  const audit = Array.from({ length: 8 }, (_, i) => ({ at: at(50 - i * 5), event: 'mislukte aanmelding', ip: `203.0.113.${i + 1}` }));
  const result = run({ audit });
  assert.deepEqual(kinds(result), ['verspreid-raden']);
  assert.equal(result.findings[0].addresses, 8);
  assert.equal(result.findings[0].address, '');
});

test('verschillende accounts vanaf één adres en verkenning van buiten', () => {
  const audit = ['a', 'b', 'c'].map((name, i) => ({ at: at(30 - i), event: 'mislukte aanmelding', ip: '192.0.2.1', actor: `Account ${name}` }));
  for (let i = 0; i < 6; i++) audit.push({ at: at(20 - i), event: 'toegang geweigerd', ip: '198.51.100.7', route: `/pad-${i}` });
  const result = run({ audit });
  assert.deepEqual(kinds(result).sort(), ['veel-accounts', 'verkenning']);
  assert.equal(result.findings.find((f) => f.kind === 'verkenning').severity, 'let op');
});

test('onmogelijke reis en nieuw land voor dezelfde beheerder', () => {
  const audit = [
    { at: at(600), event: 'aanmelding', ip: '192.0.2.1', actor: 'Beheerder A' },
    { at: at(300), event: 'aanmelding', ip: '198.51.100.7', actor: 'Beheerder A' },
  ];
  const result = run({ audit });
  assert.deepEqual(kinds(result).sort(), ['nieuw-land', 'onmogelijke-reis']);
  assert.match(result.findings.find((f) => f.kind === 'onmogelijke-reis').why, /km verder/);
});

test('pieken op de chat en bij het filter, met het gemiddelde van de week ervoor', () => {
  const chatFailures = [];
  for (let i = 13; i >= 0; i--) {
    const day = new Date(NOW - i * 86_400_000).toISOString().slice(0, 10);
    chatFailures.push({ day, n: i === 1 ? 90 : 4, u: i === 1 ? 60 : 3 });
  }
  const errors = [];
  for (let i = 0; i < 9; i++) errors.push({ at: at(120 + i), code: 'CONTENT_FILTERED', part: 'vertaler' });
  errors.push({ at: at(3 * 1440), code: 'CONTENT_FILTERED', part: 'chat' });
  const result = run({ chatFailures, errors });
  assert.deepEqual(kinds(result).sort(), ['chat-piek', 'filter-piek']);
  const chat = result.findings.find((f) => f.kind === 'chat-piek');
  assert.equal(chat.count, 90);
  assert.equal(chat.address, '', 'voor de chat nooit een adres');
  const perDay = findingsPerDay(result.findings, chatFailures.map((r) => r.day));
  assert.equal(perDay.reduce((sum, d) => sum + d.waarschuwing + d['let op'] + d.ernstig, 0), 2);
});

test('vondsten buiten de periode tellen niet mee', () => {
  const audit = Array.from({ length: 12 }, (_, i) => ({ at: at(20 * 1440 + i), event: 'mislukte aanmelding', ip: '198.51.100.7' }));
  assert.deepEqual(run({ audit }).findings, []);
});

test('het gedeelde wachtwoord telt niet voor reizen en nieuwe landen', () => {
  const audit = [
    { at: at(600), event: 'aanmelding', ip: '192.0.2.1', actor: 'Gedeeld wachtwoord' },
    { at: at(300), event: 'aanmelding', ip: '198.51.100.7', actor: 'Gedeeld wachtwoord' },
  ];
  assert.deepEqual(run({ audit }).findings, []);
});

test('het signaal Mogelijke aanvallen volgt de ernstigste vondst', () => {
  const { computeSignals } = require(path.join(__dirname, '../../services/admin-overlay/admin/lib/security-signals.js'));
  const settings = { failedLoginsPerHour: 10, errorsPerHour: 0, filterBlocksPerDay: 0, costFactor: 0 };
  const audit = Array.from({ length: 12 }, (_, i) => ({ at: at(60 - i * 3), event: 'mislukte aanmelding', ip: '198.51.100.7' }));
  const signal = computeSignals({ settings, now: NOW, attacks: run({ audit, from: NOW - 86_400_000 }) }).find((s) => s.id === 'aanvallen');
  assert.equal(signal.state, 'waarschuwing');
  assert.match(signal.detail, /Wachtwoord raden.*Verweg, Brazilië.*blokkeert zelf niets/);
  const quiet = computeSignals({ settings, now: NOW, attacks: run({ audit: [] }) }).find((s) => s.id === 'aanvallen');
  assert.equal(quiet.state, 'ok');
});
