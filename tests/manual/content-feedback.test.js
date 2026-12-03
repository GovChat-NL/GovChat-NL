"use strict";
const test = require("node:test"), assert = require("node:assert/strict");
const m = require("../../services/admin-overlay/admin/lib/manual-model");
const { createManualContext } = require("../../services/admin-overlay/admin/lib/manual-context");

test("reviewed introduction/FAQ/tools versus sources and official prompt docs; stable generic/Limburg IDs", () => {
  const model = m.resolve({ enabled: true }), limburg = m.resolve({ enabled: true, profile: "limburg" });
  assert.deepEqual(model.sections.map(s => s.id), limburg.sections.map(s => s.id));
  const all = m.compile(model, { capabilities: m.CAPABILITIES, rights: m.RIGHTS });
  assert.equal(all.subtitle, "");
  assert.equal(m.resolve({ subtitle: "Mijn expliciete ondertitel" }).subtitle, "Mijn expliciete ondertitel");
  assert.match(all.sections[0].title, /Wat is GovChat-NL/);
  assert.equal(all.sections[1].id, "apps-tools");
  assert.equal(all.sections[1].title, "Beschikbare tools");
  assert.equal(all.sections.find(s => s.id === "gekoppelde-bronnen").title, "Bronverwijzingen gebruiken");
  assert.ok(all.sections.find(s => s.id === "faq").items.length >= 8);
  assert.doesNotMatch(all.passages.find(p => p.id === "snelstart").title, /Drie/);
  const titles = all.passages.filter(p => p.parentId === "apps-tools").map(p => p.title).join(" ");
  assert.match(titles, /NOS/); assert.match(titles, /L1/); assert.match(titles, /TOPdesk/); assert.match(titles, /OpenBesluitvorming/);
  for (const [tool, source] of [["tools-nieuws", "bron-nos"], ["tools-l1", "bron-l1"], ["apps-openbesluitvorming", "bron-openbesluitvorming"], ["apps-topdesk", "bron-topdesk"]]) {
    const items = all.sections[1].items.map(item => item.id);
    assert.equal(items.indexOf(source), items.indexOf(tool) + 1);
    assert.match(all.passages.find(p => p.id === tool).text, /Voorbeeldvraag/);
  }
  const prompts = all.passages.filter(p => p.parentId === "promptbibliotheek");
  assert.ok(prompts.some(p => p.id === "prompt-bewerken"));
  // Keep official references at the relevant entrypoints, not repeated after every step.
  assert.ok(prompts.find(p => p.id === "prompt-vinden").html.includes('href="https://www.librechat.ai/docs/features/prompts"'));
  assert.ok(prompts.every(p => p.rights.length));
  assert.ok(prompts.find(p => p.id === "prompt-delen").html.includes("https://www.librechat.ai/docs/features/access_control"));
});

test("every prompt use/create/edit/share/public passage follows authenticated current interface and verified role", async () => {
  for (const enabled of [false, true]) for (const rights of [{}, { USE: true }, { USE: true, CREATE: true }, { USE: true, SHARE: true }, { USE: true, SHARE_PUBLIC: true }]) {
    const context = createManualContext({ baseUrl: "http://native.invalid", minimal: true, fetchImpl: async url => ({ ok: true, text: async () => JSON.stringify(url.endsWith("/api/user") ? { id: "verified", role: "USER" } : url.endsWith("/api/config") ? { interface: { prompts: enabled } } : url.includes("/api/roles/") ? { name: "USER", permissions: { PROMPTS: rights } } : { disabled: true }) }) });
    const trusted = await context.user({ get: key => key === "authorization" ? "Bearer current" : undefined });
    const doc = m.compile(m.resolve({ enabled: true }), trusted);
    const present = id => doc.passages.some(p => p.id === id);
    assert.equal(present("promptbibliotheek"), enabled && rights.USE === true);
    for (const [id, right] of [["prompt-vinden", "USE"], ["prompt-variabelen", "USE"], ["prompt-maken", "CREATE"], ["prompt-bewerken", "CREATE"], ["prompt-delen", "SHARE"], ["prompt-publiek", "SHARE_PUBLIC"]]) assert.equal(present(id), enabled && rights.USE === true && rights[right] === true, id);
    if (!enabled || rights.USE !== true) assert.doesNotMatch(JSON.stringify(doc), /librechat\.ai\/docs\/features\/prompts|prompt-vinden|faq-prompts/);
    if (!rights.CREATE) assert.doesNotMatch(doc.passages.find(p => p.id === "prompt-versies")?.text || "", /nieuwe versie opslaan|deploy- of productieactie/);
  }
  const common = m.compile(m.resolve({ enabled: true }), { capabilities: ["chat", "prompts"], rights: [], audience: "agent" });
  assert.ok(!common.passages.some(p => p.id === "promptbibliotheek" || p.id === "prompt-vinden"));
});
