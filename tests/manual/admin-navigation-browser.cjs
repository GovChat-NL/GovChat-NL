"use strict";
// Optional: run with Playwright and the admin dependencies available to Node.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { startFixture } = require("./admin-navigation-fixture.cjs");

(async () => {
  const fixture = await startFixture();
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
    for (const base of fixture.bases) {
      const context = await browser.newContext();
      try {
        const page = await context.newPage();
        const errors = [], escapedRequests = [], apiRequests = new Set();
        page.on("pageerror", error => errors.push(error.message));
        page.on("request", request => {
          const url = new URL(request.url());
          if (url.origin !== new URL(base).origin || url.pathname === "/favicon.ico") return;
          if (!request.url().startsWith(base + "/")) escapedRequests.push(url.pathname);
          if (url.pathname.includes("/api/")) apiRequests.add(url.pathname.slice(new URL(base).pathname.replace(/\/$/, "").length));
        });
        await page.goto(base + "/ingest-history");
        assert.equal(page.url(), base + "/login");
        await page.locator('input[name="password"]').fill("invalid-fixture-password");
        await page.locator('button[type="submit"]').click();
        await page.getByText("Onjuist wachtwoord. Probeer het opnieuw.").waitFor();
        await page.locator('input[name="password"]').fill(fixture.password);
        await page.locator('button[type="submit"]').click();
        await page.waitForURL(base + "/dashboard");
        const cookie = (await context.cookies()).find(cookie => cookie.name === "session");
        assert(cookie && cookie.httpOnly && cookie.sameSite === "Strict");
        await page.getByRole("navigation", { name: "Beheer" }).getByRole("link", { name: "Ingesthistorie", exact: true }).click();
        await page.waitForURL(base + "/ingest-history");
        await page.locator("#message").filter({ hasText: /Sessiehistorie/ }).waitFor();
        assert.equal(await page.locator("#rows tr").count(), 2);
        const refreshed = page.waitForResponse(response => response.url().includes("/api/ingest-history"));
        await page.getByRole("button", { name: "Vernieuwen", exact: true }).click();
        assert.equal((await refreshed).status(), 200);

        for (const route of ["dashboard", "help-editor", "apps-editor", "crawler-editor", "orchestrator-editor", "beleidskompas-editor", "ingest-history"]) {
          const response = await page.goto(base + "/" + route + "/", { waitUntil: "networkidle" });
          assert.equal(response.status(), 200);
          assert.equal(page.url(), base + "/" + route);
          for (const href of await page.locator('a[href]').evaluateAll(links => links.map(link => link.href))) {
            if (new URL(href).origin === new URL(base).origin) assert(href.startsWith(base + "/"));
          }
        }
        for (const route of ["/api/ingest-history", "/api/admin/manual", "/api/crawler/websites", "/api/beleidskompas/state"]) {
          assert(apiRequests.has(route), "browser requested relative endpoint " + route);
        }
        assert.deepEqual(errors, []);
        assert.deepEqual(escapedRequests, []);
        await page.getByRole("link", { name: "Uitloggen", exact: true }).click();
        await page.waitForURL(base + "/login");
        await page.goto(base + "/ingest-history");
        assert.equal(page.url(), base + "/login");
        console.log("PASS Chromium login, navigation, assets, editor APIs, history refresh and logout: " +
          (new URL(base).pathname || "/"));
      } finally { await context.close(); }
    }
  } finally { if (browser) await browser.close(); await fixture.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
