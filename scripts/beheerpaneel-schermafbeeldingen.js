#!/usr/bin/env node
"use strict";

// Maakt schermafbeeldingen van elk scherm van GovChat Admin, voor de
// beheerdocumentatie op de website. Er is geen stack nodig: het script start
// het beheerpaneel met een lege, tijdelijke datamap en een wegwerp-
// wachtwoord dat elke run nieuw is. Er zijn dus geen echte namen, sleutels of interne adressen te
// zien; schermen die een andere dienst nodig hebben (kennisbank, crawler,
// status) tonen dat die dienst niet bereikbaar is.
//
// Gebruik (Playwright staat in tests/e2e):
//   (cd services/admin-overlay/admin && npm ci)
//   (cd tests/e2e && npm ci && npx playwright install chromium)
//   NODE_PATH=tests/e2e/node_modules node scripts/beheerpaneel-schermafbeeldingen.js <uitvoermap>
//
// De schermen komen uit docs/beheerpaneel-instellingen.json; elke afbeelding
// heet <pagina>.png.

const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const ROOT = path.resolve(__dirname, "..");
const ADMIN = path.join(ROOT, "services", "admin-overlay", "admin");
const CATALOG = JSON.parse(fs.readFileSync(path.join(ROOT, "docs", "beheerpaneel-instellingen.json"), "utf8"));
// Elke run een nieuw, wegwerpwachtwoord; het paneel bestaat alleen zolang het script draait.
const PASSWORD = require("node:crypto").randomBytes(18).toString("base64url");
const PORT = Number(process.env.SCHERM_PORT || 3092);
const BASE = `http://127.0.0.1:${PORT}`;

async function waitForServer(child) {
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("het beheerpaneel is gestopt");
    try {
      const response = await fetch(`${BASE}/login`);
      if (response.ok) return;
    } catch { /* nog niet klaar */ }
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  throw new Error("het beheerpaneel start niet");
}

async function main() {
  const out = path.resolve(process.argv[2] || "schermafbeeldingen");
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "govchat-beheer-"));
  fs.mkdirSync(path.join(tmp, "data"));
  fs.mkdirSync(path.join(tmp, "publish"));
  // Alleen de variabelen die het paneel nodig heeft; niets uit de omgeving van de maker.
  const env = { PATH: process.env.PATH, HOME: tmp, NODE_ENV: "production", PORT: String(PORT),
    ADMIN_PASSWORD: PASSWORD, DATA_DIR: path.join(tmp, "data"), PUBLISH_DIR: path.join(tmp, "publish"),
    APP_TITLE: "GovChat-NL", TZ: "Europe/Amsterdam",
    GOVCHAT_ORCHESTRATOR_WORKFLOW_FILE: path.join(ROOT, "agents", "n8n", "workflows", "algemeen", "orchestrator-litellm.json"),
    // Zonder de manifesten toont het scherm Functionaliteiten een lege lijst.
    GOVCHAT_FUNCTIONALITEITEN_DIR: path.join(ROOT, "functionaliteiten") };
  // In de container legt Compose VERSION naast server.js; doe hier hetzelfde, tijdelijk.
  const versionFile = path.join(ADMIN, "VERSION");
  const placedVersion = !fs.existsSync(versionFile);
  if (placedVersion) fs.copyFileSync(path.join(ROOT, "VERSION"), versionFile);
  const child = spawn(process.execPath, ["server.js"], { cwd: ADMIN, env, stdio: ["ignore", "ignore", "inherit"] });
  let browser;
  try {
    await waitForServer(child);
    browser = await chromium.launch();
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, locale: "nl-NL", timezoneId: "Europe/Amsterdam" });
    const page = await context.newPage();
    await page.goto(`${BASE}/login`);
    await page.locator('input[name="password"]').fill(PASSWORD);
    await page.locator('button[type="submit"]').click();
    await page.waitForURL(`${BASE}/dashboard`);
    for (const screen of CATALOG.schermen) {
      // Niet op "networkidle" wachten: schermen die een niet-draaiende dienst
      // vragen, of zichzelf verversen, worden nooit stil.
      await page.goto(`${BASE}/${screen.pagina}`, { waitUntil: "load" });
      await page.waitForTimeout(2500);
      const file = path.join(out, `${screen.pagina}.png`);
      await page.screenshot({ path: file });
      console.log(`${screen.naam}: ${path.relative(process.cwd(), file)}`);
    }
  } finally {
    if (browser) await browser.close();
    child.kill();
    if (placedVersion) fs.rmSync(versionFile, { force: true });
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
