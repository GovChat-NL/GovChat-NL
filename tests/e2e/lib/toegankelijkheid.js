'use strict';
/**
 * Toegankelijkheidstoets met axe-core in Chromium: het startscherm, de GovChat-onderdelen
 * van de chat, elke app en elk scherm van het beheerpaneel, in licht, donker en op een
 * telefoonbreedte. axe controleert de regels van WCAG 2.0, 2.1 en 2.2 op niveau A en AA
 * die automatisch te toetsen zijn. Zie docs/toegankelijkheid.md.
 *
 * Elke bevinding met impact 'serious' of 'critical' laat de toets mislukken. Bevindingen
 * met een lagere impact staan in het verslag, net als bevindingen in LibreChat zelf
 * (buiten de GovChat-onderdelen), die we niet in deze repository kunnen oplossen.
 */
const fs = require('node:fs');
const path = require('node:path');

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const BLOCKING = new Set(['serious', 'critical']);

// De schermen voor gebruikers. `ready` is een selector die zichtbaar moet zijn voordat axe draait;
// `help` is de knop die de hulp of handleiding opent; die toetsen we ook in geopende staat.
const USER_PAGES = [
  { id: 'startscherm', path: '/start/', ready: '#gc-landing-title' },
  { id: 'versimpelaar', path: '/versimpelaar/', ready: '#title', help: '#help' },
  { id: 'vertaler', path: '/vertaler/', ready: '#title', help: '#help' },
  { id: 'anonimiseren', path: '/anonimiseren/', ready: '#title', help: '#help' },
  { id: 'alt-teksten', path: '/alt-teksten/', ready: '#title', help: '#help' },
  { id: 'vergelijken', path: '/vergelijken/', ready: '#title', help: '#help' },
  { id: 'transcriptie', path: '/transcriptie/', ready: '#new-title', help: '#help-btn' },
  { id: 'beleidskompas', path: '/beleidskompas/', ready: '#gc-bk-title', help: '#gc-bk-help' },
];

// De schermen van het beheerpaneel (zie services/admin-overlay/admin/lib/admin-navigation.js).
const ADMIN_PAGES = ['/dashboard', '/mijn-dashboard', '/maandrapport', '/status', '/apps-editor', '/app-access-editor', '/orchestrator-editor',
  '/help-editor', '/tour-editor', '/mededeling-editor', '/crawler-editor', '/beleidskompas-editor',
  '/document-library', '/functionaliteiten', '/ingest-history', '/vector-sync', '/transcriptie-editor', '/vertaler-editor', '/anonimiseren-editor', '/alt-teksten-editor', '/vergelijken-editor', '/office-editor', '/gebruik', '/waardering', '/foutmeldingen', '/beheerders', '/avg-verzoeken', '/archief', '/beveiliging', '/signalering', '/audit'];

const VARIANTS = [
  { id: 'licht', theme: 'light', viewport: { width: 1280, height: 800 } },
  { id: 'donker', theme: 'dark', viewport: { width: 1280, height: 800 } },
  { id: 'mobiel', theme: 'light', viewport: { width: 390, height: 844 } },
];

let axeSource = null;
function loadAxe() {
  if (!axeSource) {
    try {
      axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
    } catch {
      throw new Error('axe-core ontbreekt. Draai eerst: npm ci --prefix tests/e2e');
    }
  }
  return axeSource;
}

/**
 * Draait axe op de huidige pagina. `include` beperkt de toets tot een deel van de pagina.
 * Geeft de bevindingen terug als [{ id, impact, help, helpUrl, nodes: [{ target, html, summary }] }].
 */
async function scan(page, { include } = {}) {
  await page.addScriptTag({ content: loadAxe() });
  return page.evaluate(async ({ tags, include: only }) => {
    const context = only ? { include: only } : document;
    const result = await window.axe.run(context, {
      runOnly: { type: 'tag', values: tags },
      resultTypes: ['violations'],
    });
    return result.violations.map((violation) => ({
      id: violation.id,
      impact: violation.impact,
      help: violation.help,
      helpUrl: violation.helpUrl,
      nodes: violation.nodes.map((node) => ({
        target: node.target.map(String).join(' '),
        html: node.html.slice(0, 200),
        summary: (node.failureSummary || '').replace(/\s+/g, ' ').slice(0, 300),
      })),
    }));
  }, { tags: WCAG_TAGS, include });
}

/** Of een bevinding in GovChat-code zit (overlay en apps beginnen met gc-) of in LibreChat zelf. */
function isGovChatNode(node) {
  return /(?:^|[\s#.\["'=])gc-/.test(`${node.target} ${node.html}`);
}

/** Splitst bevindingen in blokkerend en ter informatie. Met `govchatOnly` telt alleen GovChat-code mee. */
function classify(violations, { govchatOnly = false } = {}) {
  const blocking = [];
  const info = [];
  for (const violation of violations) {
    const ours = govchatOnly ? violation.nodes.filter(isGovChatNode) : violation.nodes;
    const theirs = govchatOnly ? violation.nodes.filter((node) => !isGovChatNode(node)) : [];
    if (ours.length) (BLOCKING.has(violation.impact) ? blocking : info).push({ ...violation, nodes: ours });
    if (theirs.length) info.push({ ...violation, nodes: theirs, librechat: true });
  }
  return { blocking, info };
}

function describe(violations, limit = 6) {
  return violations.slice(0, limit).map((violation) => {
    const where = violation.nodes.slice(0, 3).map((node) => node.target).join(', ');
    const more = violation.nodes.length > 3 ? ` en ${violation.nodes.length - 3} meer` : '';
    return `${violation.librechat ? 'LibreChat: ' : ''}${violation.id} (${violation.impact}, ${violation.help}) bij ${where}${more}`;
  }).join('; ') + (violations.length > limit ? `; en ${violations.length - limit} andere regels` : '');
}

/**
 * Toetsenbord (WCAG 2.1.1, 2.4.3 en 2.4.7): loopt met Tab door de pagina en controleert dat elk
 * element dat de focus krijgt zichtbaar is en een zichtbare focusmarkering heeft. Een markering is
 * een verschil in outline, schaduw, rand, achtergrond of onderstreping tussen met en zonder focus.
 * Geeft een lijst problemen terug, en het aantal bereikte elementen.
 */
async function keyboardCheck(page, { maxSteps = 60 } = {}) {
  // Zonder overgangen: anders meten we een kleur halverwege de animatie.
  const calm = await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
  await page.mouse.move(0, 0);
  // Begin bovenaan: een tijdelijk startpunt vóór het eerste element van de pagina.
  await page.evaluate(() => {
    window.scrollTo(0, 0);
    window.__gcFocusSeen = new WeakSet();
    const start = document.createElement('span');
    start.tabIndex = -1;
    start.id = 'gc-a11y-start';
    document.body.prepend(start);
    start.focus({ preventScroll: true });
  });
  const problems = [];
  let reached = 0;
  for (let step = 0; step < maxSteps; step += 1) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const marker = document.getElementById('gc-a11y-start');
      if (marker) marker.remove();
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) return null;
      // Een iframe of een element met een eigen schaduw-DOM laten we over aan axe.
      if (el.tagName === 'IFRAME' || el.shadowRoot) return { skip: true };
      // Terug bij een element dat al aan de beurt was: de ronde is af.
      if (window.__gcFocusSeen.has(el)) return { cycle: true };
      window.__gcFocusSeen.add(el);
      const describeEl = (node) => {
        const id = node.id ? `#${node.id}` : '';
        const cls = typeof node.className === 'string' && node.className.trim() ? `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}` : '';
        const label = (node.getAttribute('aria-label') || node.textContent || node.getAttribute('placeholder') || '').replace(/\s+/g, ' ').trim().slice(0, 30);
        return `${node.tagName.toLowerCase()}${id}${cls}${label ? ` "${label}"` : ''}`;
      };
      const props = ['outlineStyle', 'outlineWidth', 'outlineColor', 'boxShadow', 'borderTopColor', 'borderBottomColor', 'borderBottomWidth', 'backgroundColor', 'color', 'textDecorationLine'];
      const snapshot = (node) => {
        const style = getComputedStyle(node);
        return props.map((prop) => style[prop]).join('|');
      };
      // Een verborgen selectievakje of keuzerondje mag zijn markering op het label of de schakelaar
      // ernaast tonen; een veld of link mag zijn markering op een omringend blok tonen (:focus-within, :has).
      const ancestors = [];
      for (let node = el.parentElement; node && node !== document.body && ancestors.length < 4; node = node.parentElement) ancestors.push(node);
      const related = [el, ...(el.labels ? [...el.labels] : []), el.nextElementSibling, ...ancestors]
        .filter((node, index, list) => node && list.indexOf(node) === index);
      const shown = (node) => {
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width > 1 && rect.height > 1 && style.visibility !== 'hidden' && Number(style.opacity) > 0.05;
      };
      const visible = shown(el) || [...(el.labels || []), el.nextElementSibling].some((node) => node && shown(node));
      const focused = related.map(snapshot);
      el.blur();
      const plain = related.map(snapshot);
      el.focus({ preventScroll: true });
      const indicator = focused.some((value, index) => value !== plain[index]);
      return { key: describeEl(el), visible, indicator };
    });
    if (!info || info.skip) continue;
    if (info.cycle) break;
    reached += 1;
    if (!info.visible) problems.push(`${info.key} krijgt focus maar is niet zichtbaar`);
    else if (!info.indicator) problems.push(`${info.key} heeft geen zichtbare focusmarkering`);
  }
  await calm.evaluate((node) => node.remove()).catch(() => {});
  return { problems, reached };
}

/** Herschikken (WCAG 1.4.10): bij 320 CSS-pixels breed mag de pagina niet horizontaal scrollen. */
async function reflowCheck(page) {
  return page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const overflow = document.documentElement.scrollWidth - width;
    if (overflow <= 1) return [];
    const clipped = (el) => {
      for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(node).overflowX)) return true;
      }
      return false;
    };
    const name = (el) => `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${typeof el.className === 'string' && el.className.trim() ? `.${el.className.trim().split(/\s+/)[0]}` : ''}`;
    // Elementen die over de rand steken, en elementen waarvan de tekst (een lang woord, een adres) uitsteekt.
    const all = [...document.body.querySelectorAll('*')].filter((el) => !clipped(el));
    const sticking = all.filter((el) => { const rect = el.getBoundingClientRect(); return rect.width > 0 && rect.right > width + 1; });
    const spilling = all.filter((el) => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible'
      && ![...el.children].some((child) => child.scrollWidth > child.clientWidth + 1 || child.getBoundingClientRect().right > width + 1));
    const wide = [...new Set([...sticking, ...spilling])].slice(0, 4).map(name);
    return [`de pagina is ${overflow}px breder dan het scherm${wide.length ? ` (${wide.join(', ')})` : ''}`];
  });
}

/** Een browsercontext voor de toets. Het thema volgt `useVariant` of de systeeminstelling. */
async function newContext(browser, { baseUrl, variant }) {
  return browser.newContext({
    baseURL: baseUrl,
    viewport: variant.viewport,
    locale: 'nl-NL',
    colorScheme: variant.theme,
    // axe wordt als script in de pagina gezet; de CSP van de app-pagina's zou dat weigeren.
    bypassCSP: true,
  });
}

/**
 * Wisselt thema en schermbreedte in een bestaande pagina; geldt vanaf de volgende navigatie.
 * LibreChat en de app-pagina's lezen het thema uit localStorage `color-theme`, met de
 * systeeminstelling als terugval.
 */
async function useVariant(page, variant) {
  await page.setViewportSize(variant.viewport);
  await page.emulateMedia({ colorScheme: variant.theme });
  await page.evaluate((theme) => {
    try { localStorage.setItem('color-theme', theme); } catch { /* nog geen pagina of geen opslag */ }
  }, variant.theme).catch(() => {});
}

/**
 * Toetst een lijst schermen in elke variant. `userLogin(page)` meldt aan als medewerker; zonder
 * `userLogin` worden de gebruikersschermen zonder aanmelding geopend (voor een testopstelling met
 * nagebootste API). In de lichte variant wordt ook met het toetsenbord door elk scherm gelopen, in
 * de mobiele variant ook op 320 pixels breed gecontroleerd.
 */
async function runAccessibility({ chromium, baseUrl, userLogin, adminUrl, adminPassword, outputDir, userPages = USER_PAGES, adminPages = ADMIN_PAGES, variants = VARIANTS, chat = Boolean(userLogin) }) {
  const shots = path.join(outputDir, 'toegankelijkheid');
  fs.mkdirSync(shots, { recursive: true, mode: 0o700 });
  const checks = [];
  const findings = [];
  const browser = await chromium.launch();

  const record = (name, violations, options) => {
    const { blocking, info } = classify(violations, options);
    findings.push({ scherm: name, blokkerend: blocking, ter_informatie: info });
    checks.push({ check: name, ok: !blocking.length, detail: blocking.length ? describe(blocking) : (info.length ? `geen ernstige bevindingen; ter informatie: ${describe(info, 4)}` : 'geen bevindingen') });
  };
  const recordList = (name, problems, okDetail) => {
    findings.push({ scherm: name, blokkerend: problems, ter_informatie: [] });
    checks.push({ check: name, ok: !problems.length, detail: problems.length ? problems.slice(0, 6).join('; ') + (problems.length > 6 ? `; en ${problems.length - 6} meer` : '') : okDetail });
  };
  const fail = (name, error) => checks.push({ check: name, ok: false, detail: String(error.message || error).split('\n')[0].slice(0, 300) });
  const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: false }).catch(() => {});

  // Alles wat we per scherm doen, na het laden: axe, en per variant de extra controles.
  const examine = async (page, { id, label, variant, help, govchatOnly }) => {
    await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
    await shot(page, `${id}-${variant.id}`);
    record(`${label} (${variant.id})`, await scan(page), { govchatOnly });
    if (variant.id === 'licht' && !govchatOnly) {
      const { problems, reached } = await keyboardCheck(page);
      recordList(`${label}: toetsenbord en focus`, problems, `${reached} elementen bereikt, elk met zichtbare focus`);
    }
    if (variant.id === 'mobiel' && !govchatOnly) {
      const size = page.viewportSize();
      await page.setViewportSize({ width: 320, height: 640 });
      await page.waitForTimeout(300);
      recordList(`${label}: herschikken op 320 pixels`, await reflowCheck(page), 'geen horizontaal scrollen');
      await page.setViewportSize(size);
    }
    if (help && variant.id !== 'mobiel') {
      const name = `${label}, hulp geopend (${variant.id})`;
      try {
        // Zonder gepubliceerde handleiding toont een app geen hulpknop; dat is geen fout.
        if (!(await page.locator(help).first().isVisible())) {
          checks.push({ check: name, ok: true, detail: 'geen hulpknop zichtbaar; overgeslagen' });
          return;
        }
        // Bij het eerste bezoek opent een app haar eigen rondleiding, die de pagina eronder afdekt.
        // Sluit die zoals een gebruiker dat doet (Escape); daarna komt ze niet terug.
        const tour = page.locator('#gc-tour-dialog');
        if (await tour.waitFor({ state: 'visible', timeout: 3000 }).then(() => true, () => false)) {
          await page.keyboard.press('Escape');
          await page.locator('#gc-tour').waitFor({ state: 'detached', timeout: 5000 });
        }
        await page.locator(help).first().click();
        await page.locator('[role="dialog"]:visible, dialog[open]').first().waitFor({ state: 'visible', timeout: 15000 });
        await page.waitForTimeout(500);
        await shot(page, `${id}-hulp-${variant.id}`);
        record(name, await scan(page));
        await page.keyboard.press('Escape');
      } catch (error) {
        fail(name, error);
      }
    }
  };

  try {
    // Gebruikersschermen, ingelogd zoals een medewerker. Eén context voor alle varianten: LibreChat
    // vervangt het verversingstoken bij gebruik en begrenst het aantal aanmeldingen, dus we melden
    // één keer aan en wisselen daarna thema en schermbreedte in dezelfde pagina.
    const userContext = await newContext(browser, { baseUrl, variant: variants[0] });
    const page = await userContext.newPage();
    let ready = true;
    // Na het aanmelden ververst de eerste pagina het token. Wie dan meteen weg navigeert, breekt dat
    // verzoek af: de server heeft het verversingstoken dan al vervangen, de browser niet. Wacht dus tot
    // de pagina na het aanmelden tot rust is gekomen.
    const login = async () => {
      await userLogin(page);
      await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
      await page.waitForTimeout(1000);
    };
    if (userLogin) {
      try {
        await login();
      } catch (error) {
        fail('aanmelden als medewerker voor de toegankelijkheidstoets', error);
        ready = false;
      }
    }
    for (const variant of ready ? variants : []) {
      await useVariant(page, variant);
      for (const item of userPages) {
        try {
          await page.goto(item.path, { waitUntil: 'domcontentloaded' });
          const ready = page.locator(item.ready).first();
          const shown = await ready.waitFor({ state: 'visible', timeout: 30000 }).then(() => true, () => false);
          if (!shown && userLogin && new URL(page.url()).pathname.startsWith('/login')) {
            // De sessie is toch verlopen: één keer opnieuw aanmelden en het scherm opnieuw openen.
            await login();
            await page.goto(item.path, { waitUntil: 'domcontentloaded' });
            await ready.waitFor({ state: 'visible', timeout: 30000 });
          } else if (!shown) {
            await ready.waitFor({ state: 'visible', timeout: 1000 });
          }
          await examine(page, { id: item.id, label: item.id, variant, help: item.help });
        } catch (error) {
          await shot(page, `${item.id}-${variant.id}-mislukt`);
          const text = await page.evaluate(() => (document.body ? document.body.innerText : '').replace(/\s+/g, ' ').trim().slice(0, 160)).catch(() => '');
          fail(`${item.id} (${variant.id})`, new Error(`${String(error.message).split('\n')[0]} (pagina ${new URL(page.url()).pathname}; tekst "${text}")`));
        }
      }
      if (chat) {
        // De chat is LibreChat; alleen de GovChat-onderdelen (overlay, apps-knop, handleiding) tellen mee.
        try {
          await page.goto('/c/new', { waitUntil: 'domcontentloaded' });
          await page.waitForFunction(() => window.__govchatOverlayInitialized === true, null, { timeout: 60000 });
          await examine(page, { id: 'chat', label: 'chat, GovChat-onderdelen', variant, govchatOnly: true });
        } catch (error) {
          fail(`chat, GovChat-onderdelen (${variant.id})`, error);
        }
      }
    }
    await userContext.close();

    // Beheerpaneel: het aanmeldscherm en daarna elk scherm.
    if (adminUrl) {
      // Het beheerpaneel heeft alleen een licht thema (color-scheme: light); donker toetsen voegt niets toe.
      for (const variant of variants.filter((item) => item.id !== 'donker')) {
        const context = await newContext(browser, { baseUrl: adminUrl, variant });
        const page = await context.newPage();
        try {
          await page.goto('/login', { waitUntil: 'domcontentloaded' });
          await examine(page, { id: 'beheer-login', label: 'beheer: aanmeldscherm', variant });
          await page.locator('input[type="password"]').fill(adminPassword);
          await Promise.all([
            page.waitForURL((url) => !url.pathname.endsWith('/login'), { timeout: 30000 }),
            page.locator('button[type="submit"], input[type="submit"]').first().click(),
          ]);
        } catch (error) {
          fail(`beheer: aanmelden (${variant.id})`, error);
          await context.close();
          continue;
        }
        for (const target of adminPages) {
          try {
            const response = await page.goto(target, { waitUntil: 'domcontentloaded' });
            if (!response || response.status() >= 400) throw new Error(`status ${response ? response.status() : 'onbekend'}`);
            await examine(page, { id: `beheer-${target.slice(1)}`, label: `beheer: ${target.slice(1)}`, variant });
          } catch (error) {
            fail(`beheer: ${target.slice(1)} (${variant.id})`, error);
          }
        }
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(outputDir, 'toegankelijkheid.json'), `${JSON.stringify(findings, null, 2)}\n`, { mode: 0o600 });
  return checks;
}

module.exports = { ADMIN_PAGES, USER_PAGES, VARIANTS, WCAG_TAGS, classify, isGovChatNode, keyboardCheck, reflowCheck, runAccessibility, scan };
