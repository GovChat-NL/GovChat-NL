#!/usr/bin/env node
"use strict";
// Werkt alleen de utility-tools bij: de koppelingen in de orkestratorexport en
// de utility-subworkflows. Gebruik dit na een wijziging in
// scripts/orchestrator-utility-workflow.js. Het volledige updatescript
// (update-orchestrator-workflow.js) schrijft ook alle andere onderdelen van de
// orkestrator opnieuw en hoort bij een wijziging daarvan.
const fs = require("node:fs");
const path = require("node:path");
const builder = require("./orchestrator-utility-workflow");

const workflows = path.resolve(__dirname, "../agents/n8n/workflows");
const orchestrator = path.join(workflows, "algemeen/orchestrator-litellm.json");
const data = JSON.parse(fs.readFileSync(orchestrator, "utf8"));
builder.applyUtilityTools(Array.isArray(data) ? data[0] : data);
fs.writeFileSync(orchestrator, JSON.stringify(data, null, 2) + "\n");
for (const definition of builder.definitions) {
  const workflow = builder.utilityWorkflow(definition);
  fs.writeFileSync(path.join(workflows, `${workflow.id}.json`), JSON.stringify([workflow], null, 2) + "\n");
}
console.log(`Bijgewerkt: orkestratorkoppelingen en ${builder.definitions.length} utility-subworkflows`);
