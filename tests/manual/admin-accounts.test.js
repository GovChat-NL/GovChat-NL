"use strict";

// Persoonlijke beheerdersaccounts en rollen: de rollentabel, de indeling van
// pagina's en routes, en de controles die buitensluiten voorkomen.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {
  ROLES, PAGE_AREAS, WRITE_AREAS, canEdit, canView, createAdminAccounts, pageArea, parseGroups, writeArea,
} = require("../../services/admin-overlay/admin/lib/admin-accounts");
const { NAV_GROUPS, applyAdminShell } = require("../../services/admin-overlay/admin/lib/admin-shell");

const admin = path.resolve(__dirname, "../../services/admin-overlay/admin");
const navPages = NAV_GROUPS.flatMap(group => group.items.map(item => item.page));

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "admin-accounts-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("every role is described and only full management may change everything", () => {
  assert.deepEqual(ROLES.map(role => role.key), ["beheer", "teksten", "apps", "lezen"]);
  for (const role of ROLES) assert.match(role.env, /^GOVCHAT_ADMIN_GROUPS_[A-Z]+$/);
  for (const area of ["algemeen", "teksten", "apps", "beheer"]) {
    assert.equal(canView(["beheer"], area), true);
    assert.equal(canEdit(["beheer"], area), true);
    assert.equal(canView(["lezen"], area), true);
    assert.equal(canEdit(["lezen"], area), false);
  }
  assert.equal(canEdit(["teksten"], "teksten"), true);
  assert.equal(canEdit(["teksten"], "apps"), false);
  assert.equal(canView(["teksten"], "beheer"), false);
  assert.equal(canEdit(["apps"], "apps"), true);
  assert.equal(canView(["apps"], "teksten"), false);
  assert.equal(canEdit(["teksten", "apps"], "apps"), true);
  assert.equal(canView([], "algemeen"), false);
  assert.equal(canEdit(["onbekend"], "teksten"), false);
});

test("every page in the menu and every limited write route exists", () => {
  for (const page of Object.keys(PAGE_AREAS)) {
    assert.ok(navPages.includes(page) || page === "help-editor-assets", `${page} staat niet in het menu`);
  }
  // Een nieuwe pagina valt onder volledig beheer, tenzij hij bewust is ingedeeld.
  assert.equal(pageArea("/een-nieuwe-pagina"), "beheer");
  const sources = [fs.readFileSync(path.join(admin, "server.js"), "utf8"),
    ...fs.readdirSync(path.join(admin, "lib")).filter(name => name.endsWith(".js")).map(name => fs.readFileSync(path.join(admin, "lib", name), "utf8"))].join("\n");
  for (const { prefix } of WRITE_AREAS) assert.ok(sources.includes(`"${prefix}`) || sources.includes(`'${prefix}`), `${prefix} bestaat niet`);
});

test("writes outside the listed areas need full management; user and internal routes are left alone", () => {
  assert.equal(writeArea("/api/admin/announcement"), "teksten");
  assert.equal(writeArea("/api/admin/manual/publish"), "teksten");
  assert.equal(writeArea("/api/tour/content"), "teksten");
  assert.equal(writeArea("/api/config/apps/reset"), "apps");
  assert.equal(writeArea("/api/admin/app-access"), "apps");
  assert.equal(writeArea("/api/orchestrator/prompt"), "beheer");
  assert.equal(writeArea("/api/admin/accounts"), "beheer");
  assert.equal(writeArea("/api/admin/announcementx"), "beheer");
  assert.equal(writeArea("/api/tour-progress"), null);
  assert.equal(writeArea("/api/transcriptie/sessions"), null);
  assert.equal(writeArea("/api/internal/manual"), null);
  assert.equal(writeArea("/login"), null);
});

test("group lists are cleaned and unsafe values refused", () => {
  assert.deepEqual(parseGroups(" a , b;c\n a "), ["a", "b", "c"]);
  assert.deepEqual(parseGroups(["x", " ", "y"]), ["x", "y"]);
  assert.throws(() => parseGroups(["a,b"]), /komma/);
  assert.throws(() => parseGroups(["a\u0007"]), /stuurteken/);
  assert.throws(() => parseGroups([1]), /tekst/);
  assert.throws(() => parseGroups(Array.from({ length: 51 }, (_, i) => `g${i}`)), /Hooguit/);
});

test("the panel wins over the environment and can go back to it", (t) => {
  const dataDir = tempDir(t);
  const env = { GOVCHAT_ADMIN_GROUPS_BEHEER: "grp-beheer", GOVCHAT_ADMIN_GROUPS_TEKSTEN: "grp-comm, grp-web" };
  const accounts = createAdminAccounts({ dataDir, env, passwordUsable: true, oidcConfigured: true });
  assert.deepEqual(accounts.rolesForGroups(["grp-web", "andere"]), ["teksten"]);
  assert.deepEqual(accounts.rolesForGroups(["grp-beheer", "grp-comm"]), ["beheer", "teksten"]);
  assert.deepEqual(accounts.rolesForGroups([]), []);
  const session = { via: "oidc", groups: ["grp-beheer"] };
  accounts.save({ groups: { teksten: ["grp-redactie"] } }, session);
  assert.deepEqual(accounts.rolesForGroups(["grp-web"]), []);
  assert.deepEqual(accounts.rolesForGroups(["grp-redactie"]), ["teksten"]);
  assert.equal(accounts.describe().roles.find(role => role.key === "teksten").source, "admin");
  assert.equal(fs.statSync(accounts.file).mode & 0o777, 0o600);
  accounts.save({ groups: { teksten: null } }, session);
  assert.equal(accounts.describe().roles.find(role => role.key === "teksten").source, "environment");
  assert.equal(fs.existsSync(accounts.file), false);
});

test("nobody can lock the panel: password, own role and identity provider are checked first", (t) => {
  const dataDir = tempDir(t);
  const env = { GOVCHAT_ADMIN_GROUPS_BEHEER: "grp-beheer" };
  const withoutOidc = createAdminAccounts({ dataDir, env, passwordUsable: true, oidcConfigured: false });
  assert.throws(() => withoutOidc.save({ passwordLogin: false }, { via: "wachtwoord" }), /identiteitsprovider is ingesteld/);
  // Zonder identiteitsprovider blijft het wachtwoord werken, ook als de instelling uit staat.
  assert.equal(createAdminAccounts({ dataDir, env: { ...env, GOVCHAT_ADMIN_PASSWORD_LOGIN: "false" }, passwordUsable: true }).effective().passwordLogin, true);

  const accounts = createAdminAccounts({ dataDir, env, passwordUsable: true, oidcConfigured: true });
  assert.throws(() => accounts.save({ passwordLogin: false }, { via: "wachtwoord" }), /Meld eerst zelf aan/);
  assert.throws(() => accounts.save({ groups: { beheer: ["iets-anders"] } }, { via: "oidc", groups: ["grp-beheer"] }), /zelf geen volledig beheer/);
  assert.throws(() => accounts.save({ groups: { beheer: [] }, passwordLogin: false }, { via: "oidc", groups: ["grp-beheer"] }), /minstens één groep/);
  assert.throws(() => accounts.save({ groups: { baas: ["x"] } }, { via: "oidc", groups: ["grp-beheer"] }), /Onbekende rol/);
  accounts.save({ passwordLogin: false }, { via: "oidc", groups: ["grp-beheer"] });
  assert.equal(accounts.effective().passwordLogin, false);
  assert.equal(accounts.describe().passwordLogin.source, "admin");
  // Zonder bruikbaar wachtwoord werkt aanmelden met een wachtwoord nooit.
  assert.equal(createAdminAccounts({ dataDir: tempDir(t), env, passwordUsable: false, oidcConfigured: true }).effective().passwordLogin, false);
});

test("a damaged settings file falls back to the environment", (t) => {
  const dataDir = tempDir(t);
  fs.writeFileSync(path.join(dataDir, "admin-accounts.json"), "{niet json");
  const accounts = createAdminAccounts({ dataDir, env: { GOVCHAT_ADMIN_GROUPS_LEZEN: "grp-lezen" }, passwordUsable: true, oidcConfigured: true });
  assert.deepEqual(accounts.rolesForGroups(["grp-lezen"]), ["lezen"]);
});

test("the menu, the overview and the read-only notice follow the role", () => {
  const page = `<body class="admin"><!--admin-nav--><main class="container" id="inhoud"><section class="overview-section"><h2>A</h2><article class="tile"><a href="orchestrator-editor">x</a></article></section><section class="overview-section"><h2>B</h2><article class="tile"><a href="help-editor">y</a></article><article class="tile"><a href="crawler-editor">z</a></article></section></main></body>`;
  const visible = (item) => canView(["teksten"], pageArea(item));
  const html = applyAdminShell(page, "dashboard.html", { visible, account: { name: "Fictieve <Redacteur>", roles: ["Teksten en mededelingen"] }, editable: ["teksten"] });
  assert.match(html, /href="help-editor"/);
  assert.doesNotMatch(html, /href="orchestrator-editor"|href="crawler-editor"|href="beheerders"|<h2>A<\/h2>/);
  assert.match(html, /<body class="admin mag-teksten"/);
  assert.match(html, /Fictieve &lt;Redacteur&gt;/);
  assert.doesNotMatch(html, /alleen te lezen|geen rechten/);
  const readOnly = applyAdminShell(page, "help-editor.html", { readOnly: true, editable: [] });
  assert.match(readOnly, /id="inhoud"><p class="notice admin-readonly"/);
  assert.match(readOnly, /<body class="admin admin-alleen-lezen"/);
});
