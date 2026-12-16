'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const context = vm.createContext({});
vm.runInContext(read('overlay/src/shared/tour-content.js').replace(/^export /gm, '') +
  '\nthis.api = { TOUR_MODES, TOUR_STEPS, TOUR_DONE, QUIZ_QUESTIONS, QUIZ_INTRO, CONTENT_LIMITS, parseTourConfig, shouldAutoStart, shouldShowNew, parseProgress, mergeProgress, unseenSteps, seenAfterTour, fillText, placePopover, defaultContent, resolveContent };', context);
const { TOUR_MODES, TOUR_STEPS, TOUR_DONE, QUIZ_QUESTIONS, QUIZ_INTRO, CONTENT_LIMITS, parseTourConfig, shouldAutoStart, shouldShowNew, parseProgress, mergeProgress, unseenSteps, seenAfterTour, fillText, placePopover, defaultContent, resolveContent } = context.api;
const plain = value => JSON.parse(JSON.stringify(value));

test('the frontend accepts exactly the modes the admin service publishes', () => {
  const { MODE_CHOICES } = require('../../services/admin-overlay/admin/lib/tour');
  assert.deepEqual(plain(TOUR_MODES), MODE_CHOICES.map(choice => choice.value));
});

test('anything but a complete, valid publication turns the tour off', () => {
  assert.deepEqual(plain(parseTourConfig({ version: 1, mode: 'on-request', quiz: false, sources: {} })), { mode: 'on-request', quiz: false, content: plain(defaultContent()) });
  for (const value of [null, undefined, [], 'first-use', {}, { version: 2, mode: 'first-use', quiz: true }, { version: 1, mode: 'always', quiz: true }, { version: 1, mode: 'first-use', quiz: 'true' }]) {
    assert.deepEqual(plain(parseTourConfig(value)), { mode: 'off', quiz: false }, JSON.stringify(value));
  }
});

test('the tour starts by itself only on first use and only when that can be remembered', () => {
  const first = { mode: 'first-use', quiz: true };
  assert.equal(shouldAutoStart(first, { available: true, done: false }), true);
  assert.equal(shouldAutoStart(first, { available: true, done: true }), false);
  assert.equal(shouldAutoStart(first, { available: false, done: false }), false);
  assert.equal(shouldAutoStart(first, null), false);
  assert.equal(shouldAutoStart({ mode: 'on-request', quiz: true }, { available: true, done: false }), false);
  assert.equal(shouldAutoStart({ mode: 'off', quiz: true }, { available: true, done: false }), false);
});

test('progress from the server and from the browser add up; anything invalid is dropped', () => {
  assert.deepEqual(plain(parseProgress(null)), { done: false, seen: [] });
  assert.deepEqual(plain(parseProgress({ done: 'true', seen: ['apps', 'apps', 'Fout', 7, '<x>', 'welkom'] })), { done: false, seen: ['apps', 'welkom'] });
  assert.deepEqual(plain(mergeProgress({ done: true, seen: ['welkom'] }, { done: false, seen: ['apps'] })), { done: true, seen: ['apps', 'welkom'] });
  assert.deepEqual(plain(mergeProgress(null, null)), { done: false, seen: [] });
});

test('someone who had the tour gets only steps that are new for them and in view now', () => {
  const first = { mode: 'first-use', quiz: true };
  assert.equal(shouldShowNew(first, { available: true, done: true }), true);
  assert.equal(shouldShowNew(first, { available: true, done: false }), false, 'a first visit gets the whole tour');
  assert.equal(shouldShowNew(first, { available: false, done: true }), false);
  assert.equal(shouldShowNew({ mode: 'on-request', quiz: true }, { available: true, done: true }), false);
  const visible = ids => step => ids.includes(step.id);
  const ids = steps => plain(steps.map(step => step.id));
  // The microphone was off during the tour and is on now; the apps are still not there.
  const had = { done: true, seen: ['welkom', 'invoer', 'bijlage', 'model', 'nieuw', 'gesprekken', 'handleiding', 'account'] };
  assert.deepEqual(ids(unseenSteps(TOUR_STEPS, had, visible(['invoer', 'microfoon', 'model']))), ['microfoon']);
  assert.deepEqual(ids(unseenSteps(TOUR_STEPS, had, visible(['invoer']))), []);
  // A step added in a later version is new for everyone who can see its button.
  const extended = [...TOUR_STEPS, { id: 'nieuwe-functie', title: 'x', text: 'y', targets: ['#x'] }];
  assert.deepEqual(ids(unseenSteps(extended, { ...had, seen: [...had.seen, 'microfoon', 'apps'] }, () => true)), ['nieuwe-functie']);
  // The welcome step has no button and never comes on its own.
  assert.deepEqual(ids(unseenSteps(TOUR_STEPS, { done: true, seen: [] }, () => false)), []);
});

test('after the whole tour, parts missing only because of the layout count as had; features that are off do not', () => {
  const shown = ['welkom', 'invoer', 'bijlage', 'klaar'];
  const seen = plain(seenAfterTour(TOUR_STEPS, shown, step => ['invoer', 'bijlage', 'model'].includes(step.id), true));
  for (const id of [...shown, 'model', 'nieuw', 'gesprekken', 'account']) assert.ok(seen.includes(id), id);
  for (const id of ['microfoon', 'apps', 'handleiding']) assert.ok(!seen.includes(id), id);
  // A short tour of new steps marks only those.
  assert.deepEqual(plain(seenAfterTour(TOUR_STEPS, ['microfoon'], () => true, false)), ['microfoon']);
  assert.deepEqual(plain(TOUR_STEPS.filter(step => step.layout).map(step => step.id)), ['nieuw', 'gesprekken', 'account']);
});

test('step ids fit what the server stores', () => {
  const { validateProgress } = require('../../services/admin-overlay/admin/lib/tour-progress');
  const ids = [...TOUR_STEPS, TOUR_DONE].map(step => step.id);
  assert.deepEqual(validateProgress({ done: true, seen: ids }).seen, [...ids].sort());
});

test('steps are complete, unique and point at one part of the chat each', () => {
  const ids = TOUR_STEPS.map(step => step.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.equal(TOUR_STEPS[0].targets, undefined, 'the welcome step has no target');
  for (const step of [...TOUR_STEPS, TOUR_DONE]) {
    assert.ok(step.title.length > 3 && step.title.length <= 60, step.id);
    assert.ok(step.text.length > 20 && step.text.length <= 320, step.id);
    assert.doesNotMatch(step.title + step.text, /[<>]/, step.id);
  }
  for (const step of TOUR_STEPS.slice(1)) assert.ok(Array.isArray(step.targets) && step.targets.length > 0, step.id);
  for (const wanted of ['#prompt-textarea', '[data-testid="model-selector-button"]', '#gc-launcher-btn', '#gc-header-manual-btn', '[data-testid="nav-user"]']) {
    assert.ok(TOUR_STEPS.some(step => step.targets?.includes(wanted)), wanted);
  }
});

test('every check question has exactly one right answer and an explanation for each answer', () => {
  assert.ok(QUIZ_QUESTIONS.length >= 3);
  const positions = new Set();
  for (const question of QUIZ_QUESTIONS) {
    assert.match(question.question, /\?$/);
    assert.equal(question.answers.length, 3, question.id);
    assert.equal(question.answers.filter(answer => answer.correct).length, 1, question.id);
    positions.add(question.answers.findIndex(answer => answer.correct));
    for (const answer of question.answers) {
      assert.ok(answer.text.length > 5 && answer.why.length > 20, question.id);
      assert.match(answer.why, answer.correct ? /^Klopt\./ : /^Nee\./, question.id);
      assert.doesNotMatch(answer.text + answer.why, /[<>]/, question.id);
    }
  }
  assert.ok(positions.size > 1, 'the right answer is not always in the same place');
});

test('texts carry the installation name and mention the questions only when they are on', () => {
  assert.equal(fillText('Welkom bij {{APP_NAME}}', '  Voorbeeldchat  '), 'Welkom bij Voorbeeldchat');
  assert.equal(fillText('Welkom bij {{APP_NAME}}', ''), 'Welkom bij de chat');
  assert.match(QUIZ_INTRO, /vragen over werken met AI/);
  assert.doesNotMatch(fillText(TOUR_STEPS[0].text, 'X'), /vragen|\{\{/);
});

test('the explanation stays in view next to its target', () => {
  const viewport = { width: 1360, height: 900 }, size = { width: 352, height: 220 };
  const place = target => plain(placePopover(target, size, viewport));
  assert.equal(place(null).side, 'center');
  assert.equal(place({ left: 380, top: 8, width: 85, height: 36 }).side, 'bottom');
  assert.equal(place({ left: 8, top: 856, width: 36, height: 36 }).side, 'top');
  assert.equal(place({ left: 47, top: 0, width: 319, height: 900 }).side, 'right');
  assert.equal(place({ left: 1000, top: 0, width: 360, height: 900 }).side, 'left');
  assert.equal(place({ left: 0, top: 0, width: 1360, height: 900 }).side, 'over');
  for (const target of [null, { left: 1316, top: 8, width: 36, height: 36 }, { left: -20, top: 880, width: 30, height: 30 }, { left: 0, top: 0, width: 1360, height: 900 }]) {
    const spot = place(target);
    assert.ok(spot.left >= 12 && spot.left + size.width <= viewport.width - 12, JSON.stringify(spot));
    assert.ok(spot.top >= 12 && spot.top + size.height <= viewport.height - 12, JSON.stringify(spot));
  }
  const phone = plain(placePopover({ left: 56, top: 8, width: 85, height: 36 }, { width: 366, height: 260 }, { width: 390, height: 844 }));
  assert.deepEqual(phone, { side: 'bottom', left: 12, top: 58 });
});

test('the default texts are the same in the chat and in the admin panel', () => {
  const admin = require('../../services/admin-overlay/admin/lib/tour-content');
  assert.deepEqual(plain(defaultContent()), admin.DEFAULT_CONTENT);
  assert.deepEqual(plain(CONTENT_LIMITS), { ...admin.LIMITS });
  assert.deepEqual(plain(TOUR_STEPS.map(step => step.id)), [...admin.STEP_IDS]);
  assert.deepEqual(admin.validateContent(admin.DEFAULT_CONTENT), admin.DEFAULT_CONTENT);
});

test('own texts apply only as one complete, valid set; anything else falls back to the defaults', () => {
  const fallback = plain(defaultContent());
  const own = plain(defaultContent());
  own.steps.invoer = { title: 'Vraag het hier', text: 'Typ je vraag. Volg de regels van gemeente Voorbeeld.' };
  own.quizIntro = 'Daarna volgt één vraag.';
  own.questions = [{ question: 'Mag dit?', answers: [{ text: 'Ja', correct: false, why: 'Nee, niet zomaar.' }, { text: 'Eerst nagaan', correct: true, why: 'Klopt, ga het eerst na.' }] }];
  assert.deepEqual(plain(resolveContent(own)), own);
  assert.deepEqual(plain(parseTourConfig({ version: 1, mode: 'first-use', quiz: true, content: own }).content), own);
  const broken = change => { const copy = plain(own); change(copy); return plain(resolveContent(copy)); };
  for (const change of [
    copy => { copy.steps.onbekend = { title: 'Iets', text: 'Iets anders' }; copy.steps.model = 'tekst'; },
    copy => { copy.steps.model.title = ''; },
    copy => { copy.steps.model.text = 'x'.repeat(401); },
    copy => { copy.steps.model.text = 'regel een\nregel twee'; },
    copy => { copy.done = null; },
    copy => { copy.quizIntro = 5; },
    copy => { copy.questions = []; },
    copy => { copy.questions = Array.from({ length: 9 }, () => copy.questions[0]); },
    copy => { copy.questions[0].answers[0].correct = true; },
    copy => { copy.questions[0].answers[1].correct = false; },
    copy => { copy.questions[0].answers = [copy.questions[0].answers[1]]; },
    copy => { copy.questions[0].answers[0].why = undefined; },
  ]) assert.deepEqual(broken(change), fallback);
  for (const value of [null, undefined, 'tekst', [], {}]) assert.deepEqual(plain(resolveContent(value)), fallback);
  // A step added after the texts were saved gets its default text; the other own texts stay.
  const older = plain(own); delete older.steps.model;
  const resolved = plain(resolveContent(older));
  assert.deepEqual(resolved.steps.model, fallback.steps.model);
  assert.deepEqual(resolved.steps.invoer, own.steps.invoer);
  assert.equal(resolved.quizIntro, own.quizIntro);
  // Markup in own texts is harmless: it is kept as text and the page never writes HTML.
  const markup = plain(own); markup.steps.invoer.title = '<img src=x onerror=alert(1)>';
  assert.equal(plain(resolveContent(markup)).steps.invoer.title, '<img src=x onerror=alert(1)>');
});

test('the chat overlay loads the tour, lets it go before the manual and cleans it up on sign-out', () => {
  const overlay = read('overlay/src/overlay.js');
  assert.match(overlay, /import \{ initializeTour, scheduleTourAuto, suspendTour \} from "\.\/shared\/tour\.js/);
  assert.match(overlay, /initializeManual\(\{ auto: !requestedScreenId && !tourStarts/);
  assert.match(overlay, /suspendManual\(\);\s+suspendTour\(\);/);
  const tour = read('overlay/src/shared/tour.js');
  // Texts are written as text, never as HTML.
  assert.doesNotMatch(tour, /innerHTML|insertAdjacentHTML|outerHTML/);
  // Four requests: the setting, the signed-in user, and reading and writing that user's progress.
  assert.equal((tour.match(/fetch\(/gi) || []).length, 4);
  assert.equal((tour.match(/method:\s*['"]POST/g) || []).length, 1);
  // What is sent is only whether the tour was had and which steps; answers stay in the page.
  assert.match(tour, /body: JSON\.stringify\(progress\.done \? \{ done: true, seen: progress\.seen \} : \{ seen: progress\.seen \}\)/);
  assert.doesNotMatch(tour.slice(tour.indexOf('function renderQuestion')), /fetch|record\(|localStorage/);
});
