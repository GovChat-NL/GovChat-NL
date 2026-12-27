'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createLimitsStore, createLimitCounters, createUsageLimits, environmentSettings, validateSettings, publicSettings, refusalMessage, personalLimits,
  LimitConfigError, QUESTIONS, IMAGES, modelKind, COUNTERS_FILE } = require('../../services/admin-overlay/admin/lib/usage-limits');

// Verzonnen groepen en personen; geen echte gegevens.
const GRIFFIE = '11111111-2222-3333-4444-555555555555', STAF = '66666666-7777-8888-9999-000000000000';
const at = iso => Date.parse(iso);
const member = (id, groups = [], email = '') => ({ id, email, ids: new Set(groups) });

function setup(t, settings, { env = {}, start = '2026-03-10T09:00:00Z' } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'limieten-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const clock = { now: at(start) };
  const store = createLimitsStore({ dataDir: root, env });
  if (settings) store.save(settings);
  const counters = createLimitCounters({ dataDir: root, now: () => clock.now, saveDelayMs: 0, logger: { error() {}, warn() {} } });
  const limits = createUsageLimits({ store, counters, modelLabels: () => ({ sol: 'Sol' }), now: () => clock.now, logger: { error() {} } });
  return { root, clock, store, counters, limits };
}

test('zonder instellingen staat alles uit en wordt niemand geweigerd of geteld', t => {
  const { limits, store } = setup(t);
  assert.equal(store.read().enabled, false);
  for (let i = 0; i < 5; i += 1) assert.deepEqual(limits.consume(member('gebruiker-een')), { allowed: true, enforced: false });
  assert.equal(limits.overview().total[QUESTIONS]?.month || 0, 0);
});

test('de daglimiet weigert de vraag erna en begint de volgende dag (Nederlandse tijd) opnieuw', t => {
  const { limits, clock } = setup(t, { enabled: true, user: { questions: { day: 2 } } }, { start: '2026-03-10T21:00:00Z' });
  const who = member('gebruiker-een');
  assert.equal(limits.consume(who).remaining.day, 1);
  assert.equal(limits.consume(who).allowed, true);
  const refused = limits.consume(who);
  assert.equal(refused.allowed, false);
  assert.equal(refused.code, 'LIMIT_REACHED');
  assert.equal(refused.scope, 'day');
  assert.equal(refused.message, 'Je hebt je limiet van 2 vragen per dag bereikt. Morgen kun je weer verder.');
  // 22:30 UTC is nog dezelfde dag in Nederland, 23:30 UTC is de volgende.
  clock.now = at('2026-03-10T22:30:00Z');
  assert.equal(limits.consume(who).allowed, false);
  clock.now = at('2026-03-10T23:30:00Z');
  assert.equal(limits.consume(who).allowed, true);
  assert.equal(limits.consume(member('gebruiker-twee')).allowed, true, 'een ander heeft zijn eigen teller');
});

test('de maandlimiet geldt de hele maand en begint de eerste van de volgende maand opnieuw', t => {
  const { limits, clock } = setup(t, { enabled: true, user: { questions: { month: 3 } } });
  const who = member('gebruiker-een');
  for (let i = 0; i < 3; i += 1) { assert.equal(limits.consume(who).allowed, true); clock.now += 86_400_000; }
  const refused = limits.consume(who);
  assert.equal(refused.scope, 'month');
  assert.match(refused.message, /limiet van 3 vragen per maand bereikt\. Vanaf 1 april kun je weer verder\./);
  clock.now = at('2026-04-01T08:00:00Z');
  assert.equal(limits.consume(who).allowed, true);
  const history = limits.overview().history;
  assert.equal(history.length, 1);
  assert.equal(history[0].month, '2026-03');
  assert.equal(history[0].total[QUESTIONS], 3);
  assert.equal(history[0].users, 1);
});

test('uitzondering per e-mailadres gaat voor de groep, de ruimste groep voor de standaard, en 0 is geen limiet', () => {
  const settings = validateSettings({ enabled: true, user: { questions: { day: 5, month: 50 } },
    groups: [{ id: GRIFFIE, name: 'Griffie', user: { questions: { day: 20 } } }, { id: STAF, name: 'Staf', user: { questions: { day: 0, month: 500 } } }],
    users: [{ email: 'Test.Persoon@Voorbeeld.example', user: { questions: { day: 1 } } }] });
  assert.deepEqual(pick(personalLimits(settings, member('a'), QUESTIONS)), { day: 5, month: 50 });
  assert.deepEqual(pick(personalLimits(settings, member('a', [GRIFFIE]), QUESTIONS)), { day: 20, month: 50 });
  assert.deepEqual(pick(personalLimits(settings, member('a', [GRIFFIE, STAF]), QUESTIONS)), { day: 0, month: 500 });
  assert.deepEqual(pick(personalLimits(settings, member('a', [GRIFFIE, STAF], 'test.persoon@voorbeeld.example'), QUESTIONS)), { day: 1, month: 500 });
  function pick(limits) { return { day: limits.day, month: limits.month }; }
});

test('een maandlimiet voor de groep samen houdt elk lid tegen, en alleen de leden', t => {
  const { limits } = setup(t, { enabled: true, groups: [{ id: GRIFFIE, name: 'Griffie', total: { questions: 2 } }] });
  assert.equal(limits.consume(member('lid-een-0001', [GRIFFIE])).allowed, true);
  assert.equal(limits.consume(member('lid-twee-0002', [GRIFFIE])).allowed, true);
  const refused = limits.consume(member('lid-drie-0003', [GRIFFIE, STAF]));
  assert.equal(refused.scope, 'group');
  assert.equal(refused.message, 'De limiet van 2 vragen per maand voor de groep Griffie is bereikt. Vanaf 1 april kunnen jullie weer verder.');
  assert.equal(limits.consume(member('buitenstaander', [STAF])).allowed, true);
  const group = limits.overview().groups[0];
  assert.equal(group.state, 'op');
  assert.deepEqual(group.rows, [{ kind: QUESTIONS, used: 2, usedToday: 2, limit: 2, percent: 100, state: 'op' }]);
});

test('afbeeldingen en modellen hebben elk een eigen teller en een eigen melding', t => {
  const { limits } = setup(t, { enabled: true, message: 'Vragen? Mail de servicedesk.', user: { questions: { day: 10 }, images: { day: 1 }, models: { sol: { month: 1 } } } });
  const who = member('gebruiker-een');
  assert.equal(limits.consume(who, IMAGES).allowed, true);
  assert.equal(limits.consume(who, IMAGES).message, 'Je hebt je limiet van 1 afbeelding per dag bereikt. Morgen kun je weer afbeeldingen maken. Vragen? Mail de servicedesk.');
  assert.equal(limits.consume(who, modelKind('sol')).allowed, true);
  assert.equal(limits.consume(who, modelKind('sol')).message,
    'Je hebt je limiet van 1 vraag aan Sol per maand bereikt. Vanaf 1 april kun je Sol weer gebruiken. Kies tot die tijd een ander model. Vragen? Mail de servicedesk.');
  assert.equal(limits.consume(who, modelKind('luna')).allowed, true, 'een ander model heeft geen limiet');
  assert.equal(limits.consume(who).allowed, true, 'gewone vragen tellen apart');
  assert.deepEqual(limits.consume(who, 'onbekend'), { allowed: true, enforced: false });
});

test('peek telt niets en refund geeft een getelde vraag terug', t => {
  const { limits } = setup(t, { enabled: true, user: { questions: { day: 1 } }, groups: [{ id: GRIFFIE, name: 'Griffie', total: { questions: 10 } }] });
  const who = member('gebruiker-een', [GRIFFIE]);
  for (let i = 0; i < 3; i += 1) assert.equal(limits.peek(who).allowed, true);
  assert.equal(limits.consume(who).allowed, true);
  assert.equal(limits.peek(who).allowed, false);
  assert.equal(limits.overview().refused.month, 0, 'kijken telt niet als weigering');
  limits.refund(who, QUESTIONS);
  assert.equal(limits.overview().groups[0].rows[0].used, 0);
  assert.equal(limits.consume(who).allowed, true);
  limits.refund(who, QUESTIONS); limits.refund(who, QUESTIONS);
  assert.equal(limits.overview().total[QUESTIONS]?.month || 0, 0, 'de teller gaat niet onder nul');
});

test('op schijf staat geen gebruikers-id of e-mailadres, en de tellers overleven een herstart', t => {
  const { root, limits, counters, clock, store } = setup(t, { enabled: true, user: { questions: { day: 2 } } });
  const who = member('gebruiker-geheim-9981', [], 'test.persoon@voorbeeld.example');
  limits.consume(who); counters.flush();
  const raw = fs.readFileSync(path.join(root, 'private', COUNTERS_FILE), 'utf8');
  assert.doesNotMatch(raw, /gebruiker-geheim-9981|voorbeeld\.example/);
  const again = createUsageLimits({ store, counters: createLimitCounters({ dataDir: root, now: () => clock.now, saveDelayMs: 0 }), now: () => clock.now });
  assert.equal(again.consume(who).allowed, true);
  assert.equal(again.consume(who).allowed, false);
});

test('kapotte opslag houdt niemand tegen', t => {
  const { root, limits, counters } = setup(t, { enabled: true, user: { questions: { day: 1 } } });
  const who = member('gebruiker-een');
  limits.consume(who);
  assert.equal(limits.consume(who).allowed, false);
  fs.writeFileSync(path.join(root, 'private', 'usage-limits.json'), '{kapot');
  const store = createLimitsStore({ dataDir: root, env: {} });
  const broken = createUsageLimits({ store, counters, logger: { error() {} } });
  assert.deepEqual(broken.consume(who), { allowed: true, enforced: false });
  assert.throws(() => store.read(), LimitConfigError);
});

test('omgevingsvariabelen zijn de standaard en het beheerpaneel wint', t => {
  const env = { GOVCHAT_LIMITS_ENABLED: 'true', GOVCHAT_LIMITS_USER_DAILY: '40', GOVCHAT_LIMITS_USER_MONTHLY: '600', GOVCHAT_LIMITS_IMAGES_DAILY: '5',
    GOVCHAT_LIMITS_MODELS: '{"sol":{"day":10}}', GOVCHAT_LIMITS_GROUPS: JSON.stringify([{ id: GRIFFIE, name: 'Griffie', total: { questions: 1000 } }]),
    GOVCHAT_LIMITS_WARN_PERCENT: '70', GOVCHAT_LIMITS_MESSAGE: 'Bel de servicedesk.' };
  const fromEnv = environmentSettings(env);
  assert.equal(fromEnv.source, 'environment');
  assert.deepEqual(publicSettings(fromEnv), { enabled: true, warnPercent: 70, message: 'Bel de servicedesk.',
    user: { questions: { day: 40, month: 600 }, images: { day: 5 }, models: { sol: { day: 10 } } },
    groups: [{ id: GRIFFIE, name: 'Griffie', user: {}, total: { questions: 1000 } }], users: [] });
  assert.equal(environmentSettings({}).source, 'default');
  assert.equal(environmentSettings({}).enabled, false);
  const { store } = setup(t, null, { env });
  assert.equal(store.describe().source, 'environment');
  const saved = store.save({ enabled: true, user: { questions: { day: 3 } } });
  assert.equal(saved.source, 'admin');
  assert.equal(store.read().user.questions.day, 3);
  assert.equal(store.read().groups.length, 0, 'het paneel vervangt de serverinstellingen in hun geheel');
  assert.equal(store.reset().source, 'environment');
  assert.equal(store.read().user.questions.day, 40);
  assert.equal(store.environment().user.questions.month, 600);
});

test('foute serverinstellingen geven een duidelijke fout en geen limiet', () => {
  for (const env of [{ GOVCHAT_LIMITS_USER_DAILY: 'veel' }, { GOVCHAT_LIMITS_GROUPS: '[{' }, { GOVCHAT_LIMITS_MODELS: '{"onbekend":{"day":1}}' }, { GOVCHAT_LIMITS_WARN_PERCENT: '140' }]) {
    assert.throws(() => environmentSettings(env), error => error instanceof LimitConfigError && error.status === 503 && /GOVCHAT_LIMITS_/.test(error.message), JSON.stringify(env));
  }
});

test('ongeldige invoer wordt geweigerd', () => {
  const bad = [
    { onbekend: 1 }, { enabled: 'misschien' }, { user: { questions: { day: -1 } } }, { user: { questions: { week: 5 } } }, { user: { questions: { day: 1.5 } } },
    { user: { models: { gpt: { day: 1 } } } }, { groups: [{ id: '', name: 'Leeg' }] }, { groups: [{ id: GRIFFIE, name: 'A' }, { id: GRIFFIE, name: 'B' }] },
    { users: [{ email: 'geen-adres' }] }, { users: [{ email: 'a@voorbeeld.example' }, { email: 'A@voorbeeld.example' }] }, { message: 'x'.repeat(2000) }, { warnPercent: 101 },
  ];
  for (const value of bad) assert.throws(() => validateSettings(value), LimitConfigError, JSON.stringify(value));
  assert.equal(validateSettings({}).enabled, false);
});

test('de melding schrijft getallen en enkelvoud zoals een gebruiker ze leest', () => {
  assert.equal(refusalMessage({ kind: QUESTIONS, scope: 'month', limit: 1500, month: '2026-12' }), 'Je hebt je limiet van 1.500 vragen per maand bereikt. Vanaf 1 januari kun je weer verder.');
  assert.equal(refusalMessage({ kind: IMAGES, scope: 'group', limit: 20, month: '2026-01' }), 'De limiet van 20 afbeeldingen per maand voor je groep is bereikt. Vanaf 1 februari kunnen jullie weer afbeeldingen maken.');
  assert.equal(refusalMessage({ kind: QUESTIONS, scope: 'day', limit: 1, month: '2026-01' }), 'Je hebt je limiet van 1 vraag per dag bereikt. Morgen kun je weer verder.');
});

test('signalering: een groep die zijn maandlimiet nadert of bereikt geeft een signaal en één melding', t => {
  const { computeSignals } = require('../../services/admin-overlay/admin/lib/security-signals');
  const { createAlertRules } = require('../../services/admin-overlay/admin/lib/alert-rules');
  const { limits } = setup(t, { enabled: true, warnPercent: 50, groups: [{ id: GRIFFIE, name: 'Griffie', total: { questions: 4, images: 1 } }, { id: STAF, name: 'Staf', total: { questions: 100 } }] });
  const thresholds = { failedLoginsPerHour: 3, errorsPerHour: 2, filterBlocksPerDay: 2, costFactor: 3 };
  const signal = () => computeSignals({ limits: limits.overview(), settings: thresholds, now: at('2026-03-10T09:00:00Z') }).find(item => item.id === 'limieten');
  assert.equal(computeSignals({ settings: thresholds, now: at('2026-03-10T09:00:00Z') }).some(item => item.id === 'limieten'), false, 'zonder limieten geen signaal');
  assert.equal(signal().state, 'ok');
  assert.match(signal().detail, /Geen groep zit op 50% of meer/);
  const lid = member('lid-een-0001', [GRIFFIE]);
  limits.consume(lid); limits.consume(lid);
  assert.equal(signal().state, 'waarschuwing');
  assert.equal(signal().detail, 'Griffie: 2 van 4 vragen (50%).');
  limits.consume(lid, IMAGES);
  const full = signal();
  assert.equal(full.state, 'ernstig');
  assert.deepEqual(full.items, [`${GRIFFIE}:images:op`, `${GRIFFIE}:questions:bijna`]);
  assert.doesNotMatch(JSON.stringify(full), /lid-een-0001/);

  const raised = [];
  const rules = createAlertRules({ alerts: { raise: async input => { raised.push(input); return input; } }, audit: { all: () => [] }, geoLookup: { lookup: () => ({ kind: 'onbekend' }) },
    settings: { values: () => ({ enabled: true, recipients: ['beheer@example.org'], minSeverity: 'waarschuwing', cooldownMinutes: 60 }) }, now: () => at('2026-03-10T09:00:00Z') });
  rules.onSignals([full]);
  assert.equal(raised.length, 1);
  assert.equal(raised[0].rule, 'limieten');
  assert.equal(raised[0].once, true);
  assert.equal(raised[0].title, 'Een groep heeft zijn maandlimiet bereikt');
  assert.match(raised[0].text, /Griffie: 1 van 1 afbeeldingen \(100%\).*Zie Limieten in GovChat Admin\./);
  rules.onSignals([signal()]);
  assert.equal(raised[1].key, raised[0].key, 'dezelfde stand geeft dezelfde sleutel, dus geen tweede melding');
});
