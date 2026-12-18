'use strict';
// Browsertest van de metingen van de gebruikersronde, op verzonnen testpagina's in Chromium.
// Draait zonder stack; wordt overgeslagen als Playwright niet is geïnstalleerd
// (npm ci --prefix tests/e2e && npx --prefix tests/e2e playwright install chromium).
const assert = require('node:assert/strict');
const test = require('node:test');

const { inspectAppPage, judgeTourStep, measureTourStep } = require('./lib/gebruikersronde');

let chromium = null;
try {
  ({ chromium } = require('playwright'));
} catch {
  chromium = null;
}

// Een rondleiding zoals tour.js die opbouwt: #gc-tour met een markering en een uitlegvenster.
function tourPage({ listOpacity, spot }) {
  return `<!doctype html><html><body style="margin:0">
    <nav style="position:fixed;left:0;top:0;width:56px;height:100vh;background:#eee">
      <button data-testid="nav-panel-conversations" style="position:absolute;left:8px;top:120px;width:40px;height:40px;padding:0"><svg aria-hidden="true" width="40" height="40"><rect width="40" height="40"/></svg></button>
    </nav>
    <div id="lijst" aria-hidden="true" style="position:fixed;left:64px;top:60px;width:240px;height:400px;opacity:${listOpacity}">
      <button id="filter" style="width:200px;height:36px">Filter</button>
    </div>
    <div id="gc-tour" style="position:fixed;inset:0;pointer-events:none">
      <div class="gc-tour-spot" style="position:fixed;left:${spot.left}px;top:${spot.top}px;width:${spot.width}px;height:${spot.height}px;outline:3px solid orange"></div>
      <div id="gc-tour-dialog" style="position:fixed;left:400px;top:120px;width:320px;height:200px;background:white"></div>
    </div></body></html>`;
}

test('gebruikersronde in de browser: markering, echte app-pagina en net te hoog', { skip: !chromium && 'Playwright ontbreekt' }, async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });

    // Goed: de markering staat om de knop Gesprekken.
    await page.setContent(tourPage({ listOpacity: 1, spot: { left: 2, top: 114, width: 52, height: 52 } }));
    assert.deepEqual(judgeTourStep(await measureTourStep(page)), []);

    // De fout van de ingeklapte zijbalk: de markering staat op een doorzichtige lijst.
    await page.setContent(tourPage({ listOpacity: 0, spot: { left: 58, top: 54, width: 212, height: 48 } }));
    const problems = judgeTourStep(await measureTourStep(page));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /niet op een zichtbaar onderdeel/);

    // Een app-locatie die ontbreekt in de proxy: de pagina is die van LibreChat.
    await page.setContent('<html><head><title>GovChat-NL</title><script type="module" src="/assets/index-abc.js"></script></head><body><div id="root">Chat</div></body></html>');
    const librechat = await inspectAppPage(page, { id: 'onbekend' });
    assert.match(librechat.join(' '), /pagina van LibreChat/);

    // Transcriptie met een melding bovenaan: 44 px te hoog en "niet ingelogd".
    await page.setContent(`<html><head><title>Transcriptie · GovChat-NL</title></head><body style="margin:0">
      <div style="height:44px">Je bent niet ingelogd. Log in om verder te gaan.</div>
      <div style="height:100vh"><h1 id="new-title" style="margin:0">Nieuwe opname</h1></div></body></html>`);
    const transcriptie = await inspectAppPage(page, { id: 'transcriptie' });
    assert.ok(transcriptie.some((line) => /niet ingelogd/.test(line)), transcriptie.join('; '));
    assert.ok(transcriptie.some((line) => /44 px hoger.*rekent met de vensterhoogte/.test(line)), transcriptie.join('; '));

    // Een pagina met gewoon wat meer inhoud dan het venster: mag scrollen.
    await page.setContent('<html><head><title>Vertaler · GovChat-NL</title></head><body style="margin:0"><h1 id="title" style="margin:0">Vertaler</h1><div style="height:780px">Tekst</div></body></html>');
    assert.deepEqual(await inspectAppPage(page, { id: 'vertaler' }), []);

    // Een goede app-pagina.
    await page.setContent('<html><head><title>Vertaler · GovChat-NL</title></head><body style="margin:0"><h1 id="title">Vertaler</h1></body></html>');
    assert.deepEqual(await inspectAppPage(page, { id: 'vertaler' }), []);
  } finally {
    await browser.close();
  }
});
