'use strict';
/**
 * Gebruikersronde: gesimuleerde gebruikers klikken GovChat door zoals een medewerker dat doet.
 * Ze loggen in, volgen de hele rondleiding, stellen een vraag vanaf het startscherm en openen
 * elke app uit de appkiezer. Op elke pagina kijkt de ronde naar wat de gebruiker ziet, niet
 * alleen naar de statuscode:
 *
 * - is het echt de app (en niet de indexpagina van LibreChat die ook 200 geeft)?
 * - staat er geen foutmelding zoals "Je bent niet ingelogd" of "404"?
 * - past de pagina in het venster (niet net te hoog, niet te breed)?
 * - staat elke markering van de rondleiding op iets wat de gebruiker echt ziet (niet doorzichtig of verborgen),
 *   en bedekt het uitlegvenster die markering niet?
 *
 * Draait op de wegwerpstack (CI, elke PR) en tegen een bestaande omgeving zoals de devserver
 * (E2E_BASE_URL), met inloggen via het formulier, een Entra-testaccount of een opgeslagen sessie.
 * Zie tests/e2e/README.md en docs/gebruikersronde.md.
 */
const fs = require('node:fs');
const path = require('node:path');

// De apps die GovChat zelf meelevert, met wat zichtbaar moet zijn als de app echt geladen is.
// Een app die hier niet staat (een eigen app uit apps.json) krijgt de algemene controles.
const KNOWN_APPS = {
  start: { title: /^Start/, ready: '#gc-landing-title' },
  versimpelaar: { title: /Versimpelaar/, ready: '#title' },
  vertaler: { title: /Vertaler/, ready: '#title' },
  anonimiseren: { title: /Anonimiseren/, ready: '#title' },
  'alt-teksten': { title: /Alt-teksten/, ready: '#title' },
  vergelijken: { title: /Vergelijken/, ready: '#title' },
  transcriptie: { title: /Transcriptie/, ready: '#new-title' },
  beleidskompas: { title: /Beleidskompas/, ready: '#gc-bk-title' },
};

// Teksten die een gebruiker nooit mag zien op een pagina die goed werkt.
const ERROR_TEXTS = [
  [/je bent niet (?:meer )?(?:ingelogd|aangemeld)/i, 'melding "niet ingelogd"'],
  [/je sessie is verlopen|log (?:opnieuw|nogmaals) in\b/i, 'melding over een verlopen sessie'],
  [/(?:^|\s)404(?:\s|$)|page not found|pagina (?:is )?niet gevonden|\bnot found\b/i, 'melding "niet gevonden" (404)'],
  [/geen toegang tot deze (?:app|pagina)|you do not have access|\bforbidden\b/i, 'melding "geen toegang"'],
  [/internal server error|bad gateway|service unavailable|gateway time-?out/i, 'serverfout'],
  [/er (?:ging|is) iets mis(?:gegaan)?|something went wrong|an error occurred/i, 'melding "er ging iets mis"'],
];

// Een pagina die tot zoveel pixels hoger is dan het venster, is "net te hoog": bijna altijd een
// rekenfout in de indeling (zoals 100vh plus een melding), geen bedoeld lange pagina.
const NEAR_OVERFLOW_PX = 120;

const PERSONAS = [
  {
    id: 'nieuwe-medewerker',
    beschrijving: 'Laptop, licht thema. Logt in, komt op het startscherm, volgt de hele rondleiding, stelt een vraag vanaf het startscherm en opent elke app uit de appkiezer.',
    context: { viewport: { width: 1366, height: 768 }, colorScheme: 'light' },
    stappen: ['startscherm', 'rondleiding', 'vraag', 'appkiezer'],
  },
  {
    id: 'ervaren-gebruiker',
    beschrijving: 'Groot scherm, donker thema, zijbalk ingeklapt. Volgt de rondleiding vanuit het accountmenu en opent de apps vanaf de tegels op het startscherm.',
    context: { viewport: { width: 1920, height: 1080 }, colorScheme: 'dark' },
    stappen: ['startscherm', 'zijbalk-inklappen', 'rondleiding', 'tegels'],
  },
  {
    id: 'telefoon',
    beschrijving: 'Telefoon (390 bij 844), aanraakscherm. Komt op het startscherm en opent elke app uit de appkiezer.',
    context: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, colorScheme: 'light' },
    stappen: ['startscherm', 'appkiezer'],
  },
];

function loadPlaywright() {
  try {
    return require('playwright');
  } catch {
    throw new Error('Playwright ontbreekt. Draai eerst: npm ci --prefix tests/e2e && npx --prefix tests/e2e playwright install chromium');
  }
}

/** Welke tekstfouten in een stuk zichtbare tekst staan. Geeft de omschrijvingen terug. */
function errorTextsIn(text, ignore = []) {
  const found = [];
  for (const [pattern, label] of ERROR_TEXTS) {
    const match = String(text || '').match(pattern);
    if (match && !ignore.some((allowed) => allowed.test(match[0]))) found.push(`${label}: "${match[0].trim().slice(0, 60)}"`);
  }
  return found;
}

/** Beoordeelt de maten van een pagina: net te hoog of te breed. */
function judgeFit({ scrollHeight, scrollWidth, innerHeight, innerWidth }) {
  const problems = [];
  const extraY = scrollHeight - innerHeight;
  const extraX = scrollWidth - innerWidth;
  if (extraY > 1 && extraY <= NEAR_OVERFLOW_PX) problems.push(`pagina is ${extraY} px hoger dan het venster (net te hoog)`);
  if (extraX > 1) problems.push(`pagina is ${extraX} px breder dan het venster (horizontaal scrollen)`);
  return problems;
}

function area(rect) {
  return Math.max(0, rect.width) * Math.max(0, rect.height);
}

function overlap(a, b) {
  const width = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
  const height = Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * Beoordeelt één stap van de rondleiding uit de metingen in de browser (zie measureTourStep).
 * Geeft een lijst problemen terug; leeg is goed.
 */
function judgeTourStep(measure) {
  if (!measure || !measure.spot) return [];
  const problems = [];
  const { spot, viewport, dialog, hits } = measure;
  if (spot.width < 4 || spot.height < 4) problems.push('markering heeft geen afmeting');
  if (spot.left < -1 || spot.top < -1 || spot.left + spot.width > viewport.width + 1 || spot.top + spot.height > viewport.height + 1) {
    problems.push('markering valt buiten het venster');
  }
  // Minstens één meetpunt in de markering moet op iets zichtbaars vallen dat ongeveer zo groot is
  // als de markering: anders wijst de markering een leeg vlak of een onzichtbaar onderdeel aan.
  const spotArea = area(spot) || 1;
  const good = hits.filter((hit) => hit && hit.visible && overlap(hit.rect, spot) > 0 && area(hit.rect) <= spotArea * 4);
  if (!good.length) {
    const seen = hits.filter(Boolean).map((hit) => `${hit.name}${hit.visible ? '' : ` (onzichtbaar: ${hit.why})`}`);
    problems.push(`markering staat niet op een zichtbaar onderdeel; onder de markering: ${[...new Set(seen)].slice(0, 4).join(', ') || 'niets'}`);
  }
  if (dialog && overlap(dialog, spot) > spotArea * 0.3) problems.push('uitlegvenster bedekt de markering');
  return problems;
}

/** Meet in de browser waar de markering staat en wat eronder ligt. */
async function measureTourStep(page) {
  return page.evaluate(() => {
    const root = document.getElementById('gc-tour');
    const spotNode = root && root.querySelector('.gc-tour-spot');
    if (!spotNode || spotNode.classList.contains('gc-tour-spot-none')) return { spot: null };
    const box = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, top: r.top, width: r.width, height: r.height }; };
    const spot = box(spotNode);
    const dialogNode = document.getElementById('gc-tour-dialog');
    const dialog = dialogNode ? box(dialogNode) : null;
    const describe = (node) => {
      const tag = node.tagName.toLowerCase();
      const id = node.id ? `#${node.id}` : '';
      const testid = node.getAttribute('data-testid') ? `[data-testid=${node.getAttribute('data-testid')}]` : '';
      return `${tag}${id}${testid}`;
    };
    const visibility = (node) => {
      for (let el = node; el && el.nodeType === 1; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (style.visibility === 'hidden' || style.display === 'none') return 'verborgen';
        // Alleen wat het oog ziet telt. aria-hidden zegt niets over zichtbaarheid: pictogrammen in
        // knoppen zijn bijna altijd aria-hidden. De fout van de ingeklapte zijbalk was opacity 0.
        if (Number(style.opacity) < 0.05) return `doorzichtig (${describe(el)})`;
      }
      return '';
    };
    const previous = root.style.visibility;
    root.style.visibility = 'hidden';
    const points = [[0.5, 0.5], [0.3, 0.3], [0.7, 0.3], [0.3, 0.7], [0.7, 0.7]];
    const hits = points.map(([fx, fy]) => {
      const node = document.elementFromPoint(spot.left + spot.width * fx, spot.top + spot.height * fy);
      if (!node || node === document.body || node === document.documentElement) return null;
      const why = visibility(node);
      return { name: describe(node), rect: box(node), visible: !why, why };
    });
    root.style.visibility = previous;
    return { spot, dialog, hits, viewport: { width: innerWidth, height: innerHeight } };
  });
}

/** Meet in de browser wat de gebruiker op de pagina ziet. */
async function measurePage(page) {
  return page.evaluate(() => {
    const scroller = document.scrollingElement || document.documentElement;
    return {
      path: location.pathname,
      title: document.title,
      // De indexpagina van LibreChat laadt haar code uit /assets/; de app-pagina's van GovChat niet.
      librechat: Boolean(document.querySelector('script[src^="/assets/"], link[href^="/assets/index"]')),
      text: (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim(),
      scrollHeight: scroller.scrollHeight,
      scrollWidth: scroller.scrollWidth,
      innerHeight: window.innerHeight,
      innerWidth: window.innerWidth,
    };
  });
}

/**
 * Controleert een app-pagina zoals een gebruiker die ziet. `app` is een regel uit apps.json.
 * Geeft een lijst problemen terug; leeg is goed.
 */
async function inspectAppPage(page, app) {
  const known = KNOWN_APPS[app.id] || {};
  const problems = [];
  if (known.ready) {
    const ready = await page.locator(known.ready).first().waitFor({ state: 'visible', timeout: 20000 }).then(() => true, () => false);
    if (!ready) problems.push(`${known.ready} niet zichtbaar`);
  }
  // Laat meldingen die na het laden komen (zoals een 401 op de configuratie) eerst verschijnen.
  await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(500);
  // Een pagina die zelf nog doorstuurt (zoals het startscherm na het inloggen) meten we na die navigatie.
  let seen = null;
  for (let attempt = 0; attempt < 3 && !seen; attempt += 1) {
    seen = await measurePage(page).catch(async (error) => {
      if (!/context was destroyed|navigat/i.test(error.message) || attempt === 2) throw error;
      await page.waitForLoadState('load', { timeout: 15000 }).catch(() => {});
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      return null;
    });
  }
  const expected = app.url && app.url.startsWith('/') ? new URL(app.url, 'http://x').pathname : '';
  if (expected && seen.path !== expected) problems.push(`${expected} stuurde door naar ${seen.path}`);
  if (seen.librechat) problems.push(`dit is de pagina van LibreChat, niet de app (titel "${seen.title}")`);
  else if (known.title && !known.title.test(seen.title)) problems.push(`verkeerde titel "${seen.title}"`);
  problems.push(...errorTextsIn(seen.text));
  const fit = judgeFit(seen);
  if (fit.some((line) => line.includes('net te hoog'))) {
    // Een pagina met veel inhoud mag scrollen. Een indeling die met de vensterhoogte rekent, blijft
    // ook in een hoger venster te hoog: alleen dan is het een fout. Noem het onderdeel dat uitsteekt.
    const culprit = await page.evaluate(() => {
      const bottom = window.innerHeight;
      let best = null;
      for (const el of document.body ? document.body.querySelectorAll('*') : []) {
        const r = el.getBoundingClientRect();
        if (r.bottom > bottom + 1 && r.height > bottom * 0.5 && (!best || r.height > best.height)) {
          best = { name: `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.classList.length ? `.${[...el.classList].slice(0, 2).join('.')}` : ''}`, height: Math.round(r.height), top: Math.round(r.top) };
        }
      }
      return best;
    }).catch(() => null);
    const size = page.viewportSize();
    await page.setViewportSize({ width: size.width, height: size.height + 200 });
    await page.waitForTimeout(300);
    const taller = await measurePage(page);
    await page.setViewportSize(size);
    if (taller.scrollHeight - taller.innerHeight > 1) {
      const where = culprit ? `; ${culprit.name} is ${culprit.height} px hoog en begint op ${culprit.top} px` : '';
      problems.push(`${fit.find((line) => line.includes('net te hoog'))}, ook in een hoger venster: de indeling rekent met de vensterhoogte${where}`);
    }
    problems.push(...fit.filter((line) => !line.includes('net te hoog')));
  } else {
    problems.push(...fit);
  }
  return problems;
}

function safeName(text) {
  return String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);
}

/**
 * Logt in volgens `login`:
 * - { kind: 'formulier', email, password }: het inlogformulier van LibreChat;
 * - { kind: 'entra', email, password }: via /oauth/openid en het aanmeldscherm van Microsoft,
 *   met een testaccount zonder MFA;
 * - { kind: 'sessie' }: niets te doen, de context is al met een opgeslagen sessie gestart.
 */
async function logIn(page, login) {
  if (login.kind === 'sessie') {
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 20000 })
      .catch(() => { throw new Error('de opgeslagen sessie is verlopen; maak een nieuwe met: node tests/e2e/run.js ronde-inloggen'); });
    return;
  }
  if (login.kind === 'entra') {
    await page.goto('/oauth/openid', { waitUntil: 'domcontentloaded' });
    await page.locator('input[name="loginfmt"]').fill(login.email, { timeout: 30000 });
    await page.locator('#idSIButton9, input[type="submit"]').first().click();
    await page.locator('input[name="passwd"]').fill(login.password, { timeout: 30000 });
    await page.locator('#idSIButton9, input[type="submit"]').first().click();
    const base = new URL(page.url());
    // "Aangemeld blijven?" beantwoorden met nee; een MFA-vraag kan de ronde niet beantwoorden.
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      const here = new URL(page.url());
      if (here.hostname !== base.hostname && !/login\.microsoftonline|login\.live|microsoftonline/.test(here.hostname)) break;
      if (await page.locator('#idBtn_Back').isVisible().catch(() => false)) await page.locator('#idBtn_Back').click().catch(() => {});
      if (await page.locator('#idDiv_SAOTCS_Proofs, #idDiv_SAOTCAS_Title, input[name="otc"]').first().isVisible().catch(() => false)) {
        throw new Error('het Entra-testaccount vraagt om MFA; gebruik een testaccount zonder MFA of de manier "sessie"');
      }
      await page.waitForTimeout(500);
    }
    await page.waitForURL((url) => !/microsoftonline|\/login|\/oauth\//.test(url.href), { timeout: 30000 });
    return;
  }
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.locator('input[name="email"], #email').first().fill(login.email);
  await page.locator('input[name="password"], #password').first().fill(login.password);
  await page.locator('button[type="submit"]').first().click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 30000 });
}

/**
 * Draait de ronde voor alle persona's. Geeft controles terug in de vorm { check, ok, detail }.
 * - baseUrl: adres van de omgeving
 * - login: zie logIn
 * - storageState: pad naar een opgeslagen sessie (alleen bij login.kind === 'sessie')
 * - outputDir: hier komen de schermafbeeldingen, in gebruikersronde/<persona>/
 * - question: de vraag die de nieuwe medewerker stelt; leeg slaat de vraag over
 * - personas: optioneel een deelverzameling van de id's
 * - saveSession: optioneel; krijgt aan het eind de nieuwste sessie, zodat een opgeslagen sessie geldig blijft
 */
async function runGebruikersronde({ chromium, baseUrl, login, storageState, outputDir, question, personas, saveSession }) {
  const origin = new URL(baseUrl).origin;
  const selected = PERSONAS.filter((persona) => !personas || !personas.length || personas.includes(persona.id));
  const checks = [];
  const browser = await chromium.launch();
  let session = storageState || null;
  try {
    for (const persona of selected) {
      const shots = path.join(outputDir, 'gebruikersronde', persona.id);
      fs.mkdirSync(shots, { recursive: true, mode: 0o700 });
      const context = await browser.newContext({ baseURL: baseUrl, locale: 'nl-NL', ...persona.context, ...(session ? { storageState: session } : {}) });
      const page = await context.newPage();
      const failed = [];
      const pageErrors = [];
      page.on('response', (response) => {
        const url = new URL(response.url());
        if (url.origin !== origin || response.status() < 400) return;
        // Zonder (geldige) sessie probeert LibreChat eerst te verversen; die 401 hoort bij het inloggen.
        if (url.pathname === '/api/auth/refresh' && response.status() === 401) return;
        // Op de app-pagina's en het startscherm is elke fout van de eigen server er een die de gebruiker raakt.
        // In de chat telt alleen een serverfout of een fout op een GovChat-adres.
        const inChat = /^\/c\//.test(new URL(page.url()).pathname);
        if (!inChat || response.status() >= 500 || /^\/(?:govchat-|api\/(?:versimpelaar|vertaler|transcriptie|anonimiseren|alt-teksten|vergelijken|beleidskompas))/.test(url.pathname)) {
          failed.push(`${url.pathname} → ${response.status()}`);
        }
      });
      page.on('pageerror', (error) => pageErrors.push(String(error.message).slice(0, 160)));

      let index = 0;
      const shot = async (name) => {
        index += 1;
        const file = `${String(index).padStart(2, '0')}-${safeName(name)}.png`;
        await page.screenshot({ path: path.join(shots, file) }).catch(() => {});
        return `gebruikersronde/${persona.id}/${file}`;
      };
      const step = async (name, fn) => {
        const before = failed.length;
        const errorsBefore = pageErrors.length;
        let problems = [];
        let note = '';
        try {
          const result = await fn();
          if (Array.isArray(result)) problems = result;
          else note = result || '';
        } catch (error) {
          problems = [String(error.message).split('\n')[0].slice(0, 300)];
        }
        const responses = [...new Set(failed.slice(before))];
        if (responses.length) problems.push(`foutstatus: ${responses.slice(0, 6).join(', ')}`);
        const file = await shot(name);
        const scriptErrors = [...new Set(pageErrors.slice(errorsBefore))];
        const extra = scriptErrors.length ? ` JavaScript-fout (ter informatie): ${scriptErrors.slice(0, 2).join(' / ')}.` : '';
        checks.push({ check: `${persona.id}: ${name}`, ok: !problems.length, detail: `${problems.join('; ') || note}${extra} Schermafbeelding: ${file}`.trim() });
        return !problems.length;
      };

      let landed = '';
      const loggedIn = await step('inloggen', async () => {
        // Na de eerste persona is er een sessie; die gebruiken de anderen in plaats van opnieuw in te loggen.
        if (session) {
          try {
            await logIn(page, { kind: 'sessie' });
            return 'ingelogd via de sessie van de vorige persona';
          } catch (error) {
            // Geen nieuwe inlog mogelijk met een opgeslagen sessie: dan is dit de echte fout.
            if (login.kind === 'sessie') throw error;
          }
        }
        await logIn(page, login);
        // Waar de gebruiker na het inloggen terechtkomt: dat hoort het startscherm te zijn.
        await page.waitForURL((url) => url.pathname === '/start/', { timeout: 20000 }).catch(() => {});
        landed = new URL(page.url()).pathname;
        return `ingelogd via ${login.kind}`;
      });
      if (!loggedIn) {
        await context.close();
        continue;
      }

      try {
        for (const stap of persona.stappen) {
          if (stap === 'startscherm') {
            await step('startscherm', async () => {
              if (landed && landed !== '/start/') throw new Error(`na het inloggen geen startscherm maar ${landed}`);
              if (new URL(page.url()).pathname !== '/start/') await page.goto('/start/', { waitUntil: 'domcontentloaded' });
              if (new URL(page.url()).pathname !== '/start/') throw new Error(`/start/ stuurt door naar ${new URL(page.url()).pathname}: het startscherm staat uit`);
              return inspectAppPage(page, { id: 'start', url: '/start/' });
            });
          } else if (stap === 'zijbalk-inklappen') {
            await step('zijbalk inklappen', async () => {
              await openChat(page);
              for (const selector of ['[data-testid="close-sidebar-button"]', 'button[aria-label*="zijbalk" i][aria-expanded="true"]', 'button[aria-label*="sidebar" i][aria-expanded="true"]']) {
                const button = page.locator(selector).first();
                if (await button.isVisible().catch(() => false)) {
                  await button.click();
                  await page.waitForTimeout(600);
                  return `ingeklapt met ${selector}`;
                }
              }
              return 'geen knop om de zijbalk in te klappen gevonden; rondleiding met open zijbalk';
            });
          } else if (stap === 'rondleiding') {
            await walkTour(page, step, shot);
          } else if (stap === 'vraag' && question) {
            await step('vraag stellen vanaf het startscherm', async () => {
              await page.goto('/start/', { waitUntil: 'domcontentloaded' });
              const prompt = page.locator('#gc-landing-prompt');
              await prompt.waitFor({ state: 'visible', timeout: 20000 })
                .catch(() => { throw new Error('geen invoerveld op het startscherm'); });
              await prompt.fill(question);
              await prompt.press('Enter');
              await page.waitForURL((url) => /^\/c\/[^/]+$/.test(url.pathname) && url.pathname !== '/c/new', { timeout: 60000 })
                .catch(() => { throw new Error(`de vraag kwam niet in een gesprek terecht (adres ${new URL(page.url()).pathname})`); });
              const answer = await waitForAnswer(page);
              const problems = errorTextsIn(answer);
              if (!answer) problems.push('geen antwoord binnen twee minuten');
              return problems.length ? problems : `antwoord: "${answer.slice(0, 120)}"`;
            });
          } else if (stap === 'appkiezer') {
            await openAppsFromLauncher(page, step);
          } else if (stap === 'tegels') {
            await openAppsFromTiles(page, step);
          }
        }
      } finally {
        // LibreChat vervangt de sessie bij het verversen; geef de nieuwste door aan de volgende persona.
        session = await context.storageState().catch(() => session);
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  if (saveSession && session && typeof session === 'object') saveSession(session);
  return checks;
}

async function openChat(page) {
  if (!/^\/c\//.test(new URL(page.url()).pathname)) await page.goto('/c/new', { waitUntil: 'domcontentloaded' });
  const visible = await page.locator('#gc-launcher-btn').first().waitFor({ state: 'visible', timeout: 60000 }).then(() => true, () => false);
  if (!visible) {
    // Zeg wat er wel is, zodat het verslag zonder schermafbeelding te begrijpen is.
    const where = await page.evaluate(() => {
      const describe = (selector) => {
        const node = document.querySelector(selector);
        if (!node) return `${selector} ontbreekt`;
        const r = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return `${selector} op ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} (display ${style.display}, visibility ${style.visibility})`;
      };
      return `${location.pathname}; ${describe('#gc-launcher-btn')}; ${describe('[data-testid="nav-user"]')}`;
    }).catch(() => new URL(page.url()).pathname);
    throw new Error(`de knop Apps is niet zichtbaar in de chat: ${where}`);
  }
  await page.waitForFunction(() => window.__govchatOverlayInitialized === true, null, { timeout: 30000 }).catch(() => {});
}

/** Wacht op het antwoord van de assistent en geeft de tekst terug zodra die niet meer verandert. */
async function waitForAnswer(page) {
  const deadline = Date.now() + 120000;
  let last = '';
  let stableSince = 0;
  while (Date.now() < deadline) {
    const text = await page.evaluate(() => {
      const turns = document.querySelectorAll('.agent-turn');
      const turn = turns[turns.length - 1];
      return turn ? turn.innerText.replace(/\s+/g, ' ').trim() : '';
    }).catch(() => '');
    if (text && text === last) {
      if (!stableSince) stableSince = Date.now();
      if (Date.now() - stableSince > 2500) return text;
    } else {
      stableSince = 0;
      last = text;
    }
    await page.waitForTimeout(500);
  }
  return last;
}

/** Volgt de hele rondleiding en controleert bij elke stap de markering. */
async function walkTour(page, step, shot) {
  if (!(await step('chat openen voor de rondleiding', async () => { await openChat(page); return ''; }))) return;
  const tour = page.locator('#gc-tour-dialog');
  let started = await tour.waitFor({ state: 'visible', timeout: 8000 }).then(() => 'vanzelf', () => '');
  if (!started) {
    const ok = await step('rondleiding openen vanuit het accountmenu', async () => {
      await page.locator('[data-testid="nav-user"]').first().click();
      const item = page.locator('#gc-tour-menu-item');
      await item.waitFor({ state: 'visible', timeout: 15000 });
      await item.click();
      await tour.waitFor({ state: 'visible', timeout: 15000 });
      return 'geopend';
    });
    if (!ok) return;
    started = 'accountmenu';
  }
  const problems = [];
  const seen = [];
  for (let count = 0; count < 40; count += 1) {
    if (!(await tour.isVisible().catch(() => false))) break;
    await page.waitForTimeout(450);
    const title = (await page.locator('#gc-tour-title').innerText().catch(() => '')).trim();
    const stepProblems = judgeTourStep(await measureTourStep(page));
    seen.push(title);
    if (stepProblems.length) {
      const file = await shot(`rondleiding-${title}`);
      problems.push(`stap "${title}": ${stepProblems.join(', ')} (${file})`);
    }
    // Een quizvraag: probeer de antwoorden tot "Volgende" beschikbaar wordt.
    const answers = page.locator('#gc-tour-dialog .gc-tour-answer input[type="radio"]');
    const next = page.locator('#gc-tour-dialog .gc-tour-primary');
    const options = await answers.count();
    for (let option = 0; option < options && await next.isDisabled().catch(() => false); option += 1) {
      await answers.nth(option).check().catch(() => {});
    }
    if (await next.isDisabled().catch(() => true)) {
      problems.push(`stap "${title}": de knop om verder te gaan blijft uitgeschakeld`);
      break;
    }
    await next.click();
  }
  const stillOpen = await tour.isVisible().catch(() => false);
  if (stillOpen) problems.push('de rondleiding sloot niet na de laatste stap');
  await step(`rondleiding volgen (${seen.length} stappen, gestart ${started})`, async () => problems.length ? problems : seen.join(' → ').slice(0, 400));
}

/** Leest de apps met een eigen pagina uit de appkiezer in de chat. */
async function launcherApps(page) {
  await openChat(page);
  await page.locator('#gc-launcher-btn').click();
  await page.locator('#gc-app-backdrop .gc-app-card').first().waitFor({ state: 'visible', timeout: 15000 });
  const apps = await page.locator('#gc-app-backdrop .gc-app-card').evaluateAll((cards) => cards.map((card) => ({
    id: card.dataset.id, name: card.dataset.name, url: card.dataset.url, target: card.dataset.target,
  })));
  await page.keyboard.press('Escape');
  return apps;
}

async function openAppsFromLauncher(page, step) {
  let apps = [];
  const listed = await step('appkiezer openen', async () => {
    apps = await launcherApps(page);
    if (!apps.length) return ['de appkiezer is leeg'];
    return `${apps.length} apps: ${apps.map((app) => app.name).join(', ')}`;
  });
  if (!listed) return;
  for (const app of apps.filter((item) => item.target === 'navigate' && !['chat', 'start'].includes(item.id))) {
    await step(`app ${app.name} vanuit de appkiezer`, async () => {
      await openChat(page);
      await page.locator('#gc-launcher-btn').click();
      const card = page.locator(`#gc-app-backdrop .gc-app-card[data-id="${app.id}"]`);
      await card.waitFor({ state: 'visible', timeout: 15000 });
      await Promise.all([page.waitForURL((url) => url.pathname !== '/c/new' && !/^\/c\//.test(url.pathname), { timeout: 30000 }), card.click()]);
      return inspectAppPage(page, app);
    });
  }
  const others = apps.filter((item) => item.target !== 'navigate');
  if (others.length) {
    await step('apps zonder eigen pagina (ter informatie)', async () => `niet geopend: ${others.map((app) => `${app.name} (${app.target})`).join(', ')}`);
  }
}

async function openAppsFromTiles(page, step) {
  let tiles = [];
  const listed = await step('tegels op het startscherm', async () => {
    await page.goto('/start/', { waitUntil: 'domcontentloaded' });
    await page.locator('#gc-landing-title').waitFor({ state: 'visible', timeout: 20000 });
    tiles = await page.locator('a.gc-landing-card').evaluateAll((cards) => cards.map((card) => ({ id: card.dataset.id, href: card.getAttribute('href'), name: ((card.querySelector('.gc-landing-name') || card).innerText || '').split('\n')[0].trim() })));
    if (!tiles.length) return ['geen tegels op het startscherm'];
    return `${tiles.length} tegels: ${tiles.map((tile) => tile.name).join(', ')}`;
  });
  if (!listed) return;
  for (const tile of tiles.filter((item) => item.href && item.href.startsWith('/') && !item.href.startsWith('/c/'))) {
    await step(`app ${tile.name} vanaf het startscherm`, async () => {
      await page.goto('/start/', { waitUntil: 'domcontentloaded' });
      const card = page.locator(`a.gc-landing-card[data-id="${tile.id}"]`);
      await card.waitFor({ state: 'visible', timeout: 20000 });
      await Promise.all([page.waitForURL((url) => url.pathname !== '/start/', { timeout: 30000 }), card.click()]);
      return inspectAppPage(page, { id: tile.id, url: tile.href });
    });
  }
}

/** Zet de controles om in een verslag met een tabel per persona. */
function markdownReport(title, checks) {
  const lines = [`## ${title}`, ''];
  const passed = checks.filter((item) => item.ok).length;
  lines.push(`${passed} van ${checks.length} stappen geslaagd.`, '');
  for (const persona of PERSONAS) {
    const own = checks.filter((item) => item.check.startsWith(`${persona.id}: `));
    if (!own.length) continue;
    lines.push(`### ${persona.id}`, '', persona.beschrijving, '', '| Stap | Uitkomst | Toelichting |', '|---|---|---|');
    for (const item of own) {
      lines.push(`| ${item.check.slice(persona.id.length + 2)} | ${item.ok ? 'geslaagd' : 'MISLUKT'} | ${String(item.detail || '').replace(/[`\n|]/g, ' ').slice(0, 1200)} |`);
    }
    lines.push('');
  }
  return `${lines.join('\n')}\n`;
}

module.exports = {
  ERROR_TEXTS, KNOWN_APPS, NEAR_OVERFLOW_PX, PERSONAS,
  errorTextsIn, inspectAppPage, judgeFit, judgeTourStep, loadPlaywright, logIn, markdownReport,
  measurePage, measureTourStep, runGebruikersronde,
};
