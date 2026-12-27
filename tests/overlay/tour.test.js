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
  '\nthis.api = { TOUR_MODES, TOUR_STEPS, TOUR_DONE, QUIZ_QUESTIONS, QUIZ_INTRO, CONTENT_LIMITS, WHATS_NEW, WHATS_NEW_INTRO, whatsNewId, whatsNewAvailable, unseenWhatsNew, parseTourConfig, shouldAutoStart, shouldShowNew, parseProgress, mergeProgress, unseenSteps, seenAfterTour, fillText, placePopover, defaultContent, resolveContent, START_STEPS, START_CHOICE, APP_TOURS, appTourId, chosenAppId, shouldStartPageTour, shouldStartAppTour, startChoiceSeen, pageDefaults, appPageId };', context);
const { TOUR_MODES, TOUR_STEPS, TOUR_DONE, QUIZ_QUESTIONS, QUIZ_INTRO, CONTENT_LIMITS, WHATS_NEW, WHATS_NEW_INTRO, whatsNewId, whatsNewAvailable, unseenWhatsNew, parseTourConfig, shouldAutoStart, shouldShowNew, parseProgress, mergeProgress, unseenSteps, seenAfterTour, fillText, placePopover, defaultContent, resolveContent, START_STEPS, START_CHOICE, APP_TOURS, appTourId, chosenAppId, shouldStartPageTour, shouldStartAppTour, startChoiceSeen, pageDefaults, appPageId } = context.api;
const plain = value => JSON.parse(JSON.stringify(value));

test('the frontend accepts exactly the modes the admin service publishes', () => {
  const { MODE_CHOICES } = require('../../services/admin-overlay/admin/lib/tour');
  assert.deepEqual(plain(TOUR_MODES), MODE_CHOICES.map(choice => choice.value));
});

test('anything but a complete, valid publication turns the tour off', () => {
  assert.deepEqual(plain(parseTourConfig({ version: 1, mode: 'on-request', quiz: false, whatsNew: true, sources: {} })), { mode: 'on-request', quiz: false, whatsNew: true, content: plain(defaultContent()) });
  // A publication from before "Wat is er nieuw" existed leaves that part off.
  assert.equal(parseTourConfig({ version: 1, mode: 'first-use', quiz: true }).whatsNew, false);
  assert.equal(parseTourConfig({ version: 1, mode: 'first-use', quiz: true, whatsNew: 'true' }).whatsNew, false);
  for (const value of [null, undefined, [], 'first-use', {}, { version: 2, mode: 'first-use', quiz: true }, { version: 1, mode: 'always', quiz: true }, { version: 1, mode: 'first-use', quiz: 'true' }]) {
    assert.deepEqual(plain(parseTourConfig(value)), { mode: 'off', quiz: false, whatsNew: false }, JSON.stringify(value));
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
  const had = { done: true, seen: ['welkom', 'invoer', 'bijlage', 'model', 'nieuw', 'gesprekken', 'prompts', 'geheugen', 'bladwijzers', 'handleiding', 'account'] };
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

test('what is new is shown only for functions that are on for this user and not seen before', () => {
  const ids = items => plain(items.map(item => item.id));
  const all = { tools: { wetten: true, chart: true, diagram: true, lokale_regelgeving: true }, office: { word: true }, apps: ['chat', 'anonimiseren', 'alt-teksten', 'vergelijken', 'vertaler'] };
  assert.deepEqual(ids(unseenWhatsNew(WHATS_NEW, { done: true, seen: [] }, all)), plain(WHATS_NEW.map(item => item.id)));
  // A tool that is off, an Office type that is off and an app this user does not see are left out.
  const some = { tools: { wetten: false, chart: true }, office: { word: false }, apps: ['vertaler'] };
  assert.deepEqual(ids(unseenWhatsNew(WHATS_NEW, { done: true, seen: [] }, some)), ['grafieken', 'vertaler']);
  // What was seen does not come back; it is remembered under its own name, apart from the steps.
  assert.deepEqual(ids(unseenWhatsNew(WHATS_NEW, { done: true, seen: ['nieuw-grafieken', 'vertaler'] }, some)), ['vertaler']);
  assert.equal(whatsNewId({ id: 'wetten' }), 'nieuw-wetten');
  // Without any information about the installation nothing counts as on.
  for (const features of [null, undefined, {}, { tools: 'alles' }, { apps: 'anonimiseren' }]) {
    assert.deepEqual(ids(unseenWhatsNew(WHATS_NEW, { done: true, seen: [] }, features)), [], JSON.stringify(features));
  }
  assert.equal(whatsNewAvailable({ id: 'x' }, null), true, 'an item without a condition is for everyone');
});

test('after the first whole tour, what is on now counts as seen; what is off comes later as new', () => {
  const features = { tools: { wetten: true }, office: {}, apps: [] };
  const shown = ['welkom', 'invoer', ...WHATS_NEW.filter(item => whatsNewAvailable(item, features)).map(whatsNewId)];
  const seen = plain(seenAfterTour(TOUR_STEPS, shown, () => true, true));
  assert.ok(seen.includes('nieuw-wetten'));
  assert.deepEqual(plain(unseenWhatsNew(WHATS_NEW, { done: true, seen }, { ...features, tools: { wetten: true, chart: true } }).map(item => item.id)), ['grafieken']);
});

test('what is new items are complete and their example questions are plain questions to send yourself', () => {
  const ids = WHATS_NEW.map(item => item.id);
  assert.equal(new Set(ids).size, ids.length);
  const { validateProgress } = require('../../services/admin-overlay/admin/lib/tour-progress');
  assert.deepEqual(validateProgress({ done: true, seen: plain(WHATS_NEW.map(whatsNewId)) }).seen, plain(WHATS_NEW.map(whatsNewId)).sort());
  for (const id of WHATS_NEW.map(whatsNewId)) assert.ok(!TOUR_STEPS.some(step => step.id === id), id);
  for (const item of WHATS_NEW) {
    assert.ok(item.title.length > 3 && item.title.length <= 60, item.id);
    assert.ok(item.text.length > 20 && item.text.length <= 320, item.id);
    assert.equal(typeof item.prompt, 'string', item.id);
    assert.ok(item.prompt.length <= CONTENT_LIMITS.prompt, item.id);
    assert.doesNotMatch(item.title + item.text + item.prompt, /[<>]/, item.id);
    assert.ok(Array.isArray(item.targets) && item.targets.length > 0, item.id);
    const kinds = Object.keys(item.requires || {});
    assert.equal(kinds.length, 1, `${item.id} names one condition`);
    assert.ok(['tool', 'office', 'app'].includes(kinds[0]), item.id);
    if (kinds[0] !== 'app') assert.match(item.prompt, /\S/, `${item.id}: a new tool has an example question`);
  }
  // The conditions name switches that exist in the admin panel.
  const { TOOL_NAMES } = require('../../services/admin-overlay/admin/lib/orchestrator-config');
  for (const item of WHATS_NEW.filter(entry => entry.requires.tool)) assert.ok(TOOL_NAMES.includes(item.requires.tool), item.id);
  const apps = JSON.parse(read('services/admin-overlay/admin/defaults/apps.json')).apps.map(app => app.id);
  for (const item of WHATS_NEW.filter(entry => entry.requires.app)) assert.ok(apps.includes(item.requires.app), item.id);
  assert.match(WHATS_NEW_INTRO.text, /verstuurt hem zelf/);
});

test('the admin panel knows the same what is new items, and own texts for them apply as one valid set', () => {
  const admin = require('../../services/admin-overlay/admin/lib/tour-content');
  assert.deepEqual([...admin.WHATS_NEW_IDS], plain(WHATS_NEW.map(item => item.id)));
  const fallback = plain(defaultContent());
  // Texts saved before this part existed keep working; what is new then has its defaults.
  const older = plain(defaultContent()); delete older.whatsNew; older.quizIntro = 'Eigen aankondiging.';
  assert.deepEqual(plain(resolveContent(older)).whatsNew, fallback.whatsNew);
  assert.equal(plain(resolveContent(older)).quizIntro, 'Eigen aankondiging.');
  assert.deepEqual(admin.validateContent(older).whatsNew, admin.DEFAULT_CONTENT.whatsNew);
  // Own texts and an empty example question (no button) are accepted.
  const own = plain(defaultContent());
  own.whatsNew.items.wetten = { title: 'Wetten opzoeken', text: 'Vraag naar een artikel van een wet.', prompt: '' };
  delete own.whatsNew.items.vertaler;
  const resolved = plain(resolveContent(own));
  assert.deepEqual(resolved.whatsNew.items.wetten, own.whatsNew.items.wetten);
  assert.deepEqual(resolved.whatsNew.items.vertaler, fallback.whatsNew.items.vertaler);
  assert.deepEqual(admin.validateContent(own).whatsNew.items.wetten, own.whatsNew.items.wetten);
  // The admin panel refuses an item it does not know; the chat ignores it (texts of a newer version).
  const unknown = plain(own); unknown.whatsNew.items.onbekend = { title: 'Iets', text: 'Iets anders', prompt: '' };
  assert.throws(() => admin.validateContent(unknown), /onbekende/);
  assert.deepEqual(plain(resolveContent(unknown)).whatsNew.items.wetten, own.whatsNew.items.wetten);
  for (const change of [
    copy => { copy.whatsNew.items.wetten.prompt = 'x'.repeat(301); },
    copy => { copy.whatsNew.items.wetten.prompt = 'regel een\nregel twee'; },
    copy => { copy.whatsNew.items.wetten.title = ''; },
    copy => { copy.whatsNew.intro = null; },
    copy => { copy.whatsNew = []; },
  ]) {
    const copy = plain(own); change(copy);
    assert.deepEqual(plain(resolveContent(copy)), fallback);
    assert.throws(() => admin.validateContent(copy));
  }
});

test('the functions that are on come only from files the admin panel publishes; anything unreadable is off', async () => {
  const source = read('overlay/src/shared/tour-features.js').replace(/^import .*$/m, '').replace(/^export /gm, '');
  const sandbox = vm.createContext({});
  vm.runInContext(source + '\nthis.api = { featuresFrom, loadTourFeatures };', sandbox);
  const { featuresFrom, loadTourFeatures } = sandbox.api;
  const access = { filter: apps => apps.filter(app => app.id !== 'anonimiseren') };
  const features = plain(featuresFrom({
    tools: { tools: { wetten: true, chart: false, diagram: 'true' } },
    office: { schemaVersion: 1, word: { enabled: true }, excel: { enabled: false } },
    apps: { enabled: true, apps: [{ id: 'vertaler' }, { id: 'anonimiseren' }] }, access,
  }));
  assert.deepEqual(features, { tools: { wetten: true }, office: { word: true }, apps: ['vertaler'] });
  assert.deepEqual(plain(featuresFrom({ tools: null, office: { word: { enabled: true } }, apps: { enabled: false, apps: [{ id: 'vertaler' }] }, access })), { tools: {}, office: {}, apps: [] });
  const asked = [];
  const fetcher = async url => { asked.push(url); throw new Error('offline'); };
  assert.deepEqual(plain(await loadTourFeatures({ fetcher, access: () => { throw new Error('x'); } })), { tools: {}, office: {}, apps: [] });
  assert.deepEqual(plain(asked.sort()), ['/govchat-overlay/apps.json', '/govchat-overlay/office-config.json', '/govchat-overlay/orchestrator-config.json']);
});

test('an example question goes into the message box and is never sent by the tour', () => {
  const tour = read('overlay/src/shared/tour.js');
  const example = tour.slice(tour.indexOf('function chatInput'), tour.indexOf('function renderQuestion'));
  assert.match(example, /dispatchEvent\(new Event\('input'/);
  assert.doesNotMatch(example, /fetch|submit|requestSubmit|KeyboardEvent|Enter|click\(\)/);
  // The tour goes on after the question is in place; afterwards the message box has the focus.
  const take = example.slice(example.indexOf("button('Zet in het invoerveld'"));
  assert.match(take, /tour\.prompted = true;\s*go\(1\);/);
  assert.doesNotMatch(take.slice(0, take.indexOf('});')), /closeTour/);
});

test('functions of LibreChat itself get a step only when their button is there', () => {
  for (const id of ['prompts', 'geheugen', 'bladwijzers']) {
    const step = TOUR_STEPS.find(item => item.id === id);
    assert.ok(step && step.targets.length && !step.layout, id);
    assert.match(step.targets[0], /^\[data-testid="nav-panel-/);
  }
  const visible = ids => step => ids.includes(step.id);
  const had = { done: true, seen: TOUR_STEPS.filter(step => !['prompts', 'geheugen', 'bladwijzers'].includes(step.id)).map(step => step.id) };
  assert.deepEqual(plain(unseenSteps(TOUR_STEPS, had, visible(['invoer', 'prompts'])).map(step => step.id)), ['prompts']);
  // Off now: stays unseen after a whole tour, so it comes when it is switched on.
  assert.ok(!seenAfterTour(TOUR_STEPS, ['welkom'], visible(['invoer']), true).includes('prompts'));
});

test('the start page has its own tour that ends with a choice of app tours; the chat is always in it', () => {
  const first = { mode: 'first-use', quiz: true };
  assert.equal(shouldStartPageTour(first, { available: true, done: true, seen: ['welkom'] }), true, 'also for someone who knows the chat');
  assert.equal(shouldStartPageTour(first, { available: true, done: false, seen: ['start'] }), false);
  assert.equal(shouldStartPageTour({ mode: 'on-request', quiz: true }, { available: true, seen: [] }), false);
  assert.equal(shouldStartPageTour(first, { available: false, seen: [] }), false);
  for (const step of START_STEPS) assert.ok(/^start-[a-z-]+$/.test(step.id) && step.title && step.text, step.id);
  assert.match(START_CHOICE.text, /chat krijg je altijd/);
  // Chosen apps keep their tour; the rest is marked as had. Apps without a tour are left out.
  assert.deepEqual(plain(startChoiceSeen(['vertaler', 'transcriptie', 'chat', 'onbekend'], ['vertaler'])), ['start', 'kies-vertaler', 'app-transcriptie']);
  for (const id of plain(startChoiceSeen(Object.keys(APP_TOURS), []))) assert.ok(plain(parseProgress({ seen: [id] }).seen).includes(id), id);
});

test('an app tour starts once; on request only when the user chose it on the start page', () => {
  const first = { mode: 'first-use', quiz: true }, asked = { mode: 'on-request', quiz: true };
  const user = seen => ({ available: true, done: true, seen });
  assert.equal(shouldStartAppTour(first, user([]), 'vertaler'), true);
  assert.equal(shouldStartAppTour(first, user([appTourId('vertaler')]), 'vertaler'), false);
  assert.equal(shouldStartAppTour(asked, user([]), 'vertaler'), false);
  assert.equal(shouldStartAppTour(asked, user([chosenAppId('vertaler')]), 'vertaler'), true);
  assert.equal(shouldStartAppTour({ mode: 'off', quiz: true }, user([chosenAppId('vertaler')]), 'vertaler'), false);
  assert.equal(shouldStartAppTour(first, user([]), 'onbekend'), false);
  assert.equal(shouldStartAppTour(first, { available: false, seen: [] }, 'vertaler'), false);
  for (const [id, app] of Object.entries(APP_TOURS)) {
    assert.ok(fs.existsSync(path.join(root, 'overlay/src/apps', id, 'page.js')), id);
    assert.match(read(`overlay/src/apps/${id}/page.js`), new RegExp(`startAppTour\\("${id}"\\)`), id);
    assert.ok(app.name && app.steps.length >= 2, id);
    for (const step of app.steps) assert.ok(step.targets?.length && step.title && step.text, `${id} ${step.id}`);
  }
  // Every id the tour may remember fits in the progress, with room to spare.
  const all = [...TOUR_STEPS.map(step => step.id), 'klaar', ...WHATS_NEW.map(whatsNewId), 'start', ...Object.keys(APP_TOURS).flatMap(id => [appTourId(id), chosenAppId(id)])];
  assert.ok(all.length <= 60, String(all.length));
  assert.deepEqual(plain(parseProgress({ seen: all }).seen).length, all.length);
});

test('the texts of the start page and the apps can be the organisation\'s own, per screen', () => {
  const { PAGE_IDS } = require('../../services/admin-overlay/admin/lib/tour-content');
  assert.deepEqual(plain(Object.keys(pageDefaults())), [...PAGE_IDS]);
  assert.equal(pageDefaults()[appPageId('vertaler', 'talen')].title, APP_TOURS.vertaler.steps.find(step => step.id === 'talen').title);
  const base = plain(defaultContent());
  const own = { ...base, pages: { 'vertaler-talen': { title: 'Talen kiezen', text: 'Eigen uitleg.' } } };
  const resolved = plain(resolveContent(own));
  assert.equal(resolved.pages['vertaler-talen'].title, 'Talen kiezen');
  assert.deepEqual(resolved.pages['start-welkom'], base.pages['start-welkom'], 'a screen without own text keeps the default');
  // Texts from before this part existed stay valid; something unknown or invalid means the defaults.
  const older = { ...base }; delete older.pages;
  assert.deepEqual(plain(resolveContent(older)).pages, base.pages);
  assert.equal(plain(resolveContent({ ...base, steps: { ...base.steps, invoer: { title: 'Eigen', text: 'Tekst' } }, pages: { onbekend: { title: 'a', text: 'b' } } })).steps.invoer.title, base.steps.invoer.title);
  assert.equal(plain(resolveContent({ ...base, pages: { 'start-keuze': { title: '', text: 'b' } } })).pages['start-keuze'].title, base.pages['start-keuze'].title);
  // The start and app tours read their texts from these screens.
  const tour = read('overlay/src/shared/tour.js');
  assert.match(tour, /config\.content\.pages/);
  assert.match(tour, /appPageId\(scope\.id, id\)/);
});
