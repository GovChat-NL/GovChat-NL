#!/usr/bin/env node
"use strict";

// Meetlat voor juridisch zoeken (#381): hoe vaak vindt de assistent het juiste
// artikel als de vraag de wet niet noemt? Zie docs/wetten-opzoeken.md.
//
//   node tests/wetten-eval/run.js                 de wettenindex (actie discover)
//   node tests/wetten-eval/run.js --baseline      de tool zonder index (actie search)
//   node tests/wetten-eval/run.js --json uit.json ook de uitkomst per vraag bewaren
//
// Voor de index: WETTEN_INDEX_QDRANT_URL (standaard http://localhost:6333) en,
// voor zoeken op betekenis, LITELLM_URL, LITELLM_API_KEY en
// WETTEN_INDEX_EMBEDDING_MODEL, net als in het beheerpaneel. Zonder
// embeddingmodel meet het script alleen zoeken op woorden.
const fs = require("node:fs");
const path = require("node:path");
const { createWettenIndex, tokens } = require("../../services/admin-overlay/admin/lib/wetten-index");
const { wettenTool, createWettenClient } = require("../../services/admin-overlay/admin/lib/utility-wetten");

const QUESTIONS = path.join(__dirname, "vragen.json");

function normal(article) {
  return String(article || "").toLowerCase().replace(/^(artikel|art\.?)\s*/, "").replace(/\s+/g, "");
}
function rankOf(results, expected, level) {
  for (let i = 0; i < results.length; i++) {
    const hit = results[i];
    if (expected.some((e) => e.bwb_id === hit.bwb_id && (level === "law" || normal(e.artikel) === normal(hit.article)))) return i + 1;
  }
  return null;
}
function summarize(rows, k) {
  const n = rows.length || 1;
  const at = (level, cut) => rows.filter((row) => row[level] !== null && row[level] <= cut).length / n;
  const mrr = rows.reduce((sum, row) => sum + (row.article ? 1 / row.article : 0), 0) / n;
  return {
    questions: rows.length,
    article_recall_at_1: at("article", 1), article_recall_at_5: at("article", 5), article_recall_at_k: at("article", k),
    law_recall_at_5: at("law", 5), law_recall_at_k: at("law", k), article_mrr: mrr,
  };
}
function percent(value) { return `${(value * 100).toFixed(0)}%`; }

async function main(argv) {
  const baseline = argv.includes("--baseline");
  const jsonAt = argv.indexOf("--json");
  const k = 10;
  const data = JSON.parse(fs.readFileSync(QUESTIONS, "utf8"));
  const env = { WETTEN_INDEX_QDRANT_URL: "http://localhost:6333", ...process.env };
  const index = baseline ? null : createWettenIndex({ env });
  const client = baseline ? createWettenClient() : null;
  const rows = [];
  let mode = baseline ? "baseline (search op titel)" : null;
  for (const question of data.vragen) {
    let results = [];
    let error = null;
    try {
      if (baseline) {
        // Zonder index kan de tool alleen op titel zoeken; dit is wat de assistent
        // krijgt als hij de woorden van de vraag als zoekterm gebruikt.
        const query = tokens(question.vraag).join(" ").slice(0, 200) || question.vraag;
        const found = await wettenTool({ action: "search", query, limit: 10 }, {}, client);
        results = found.results.map((law) => ({ bwb_id: law.bwb_id, article: null }));
      } else {
        const found = await index.discover(question.vraag, { limit: k });
        mode ||= found.mode;
        results = found.articles;
      }
    } catch (caught) { error = caught.code || caught.message; }
    rows.push({
      id: question.id, thema: question.thema,
      article: rankOf(results, question.verwacht, "article"), law: rankOf(results, question.verwacht, "law"),
      top: results.slice(0, 3).map((hit) => `${hit.bwb_id}${hit.article ? ` art. ${hit.article}` : ""}`), error,
    });
  }
  const total = summarize(rows, k);
  const themes = [...new Set(rows.map((row) => row.thema))].sort();
  const lines = [
    `# Vindkans wettenindex (${mode || "geen resultaat"})`, "",
    `${total.questions} vragen uit tests/wetten-eval/vragen.json, peildatum ${data.peildatum}.`, "",
    "| Maat | Uitkomst |", "| --- | --- |",
    `| Juiste artikel op plek 1 | ${percent(total.article_recall_at_1)} |`,
    `| Juiste artikel in top 5 | ${percent(total.article_recall_at_5)} |`,
    `| Juiste artikel in top ${k} | ${percent(total.article_recall_at_k)} |`,
    `| Juiste wet in top 5 | ${percent(total.law_recall_at_5)} |`,
    `| Juiste wet in top ${k} | ${percent(total.law_recall_at_k)} |`,
    `| MRR (artikel) | ${total.article_mrr.toFixed(2)} |`, "",
    "| Thema | Vragen | Artikel in top 5 | Wet in top 5 |", "| --- | --- | --- | --- |",
    ...themes.map((theme) => {
      const part = summarize(rows.filter((row) => row.thema === theme), k);
      return `| ${theme} | ${part.questions} | ${percent(part.article_recall_at_5)} | ${percent(part.law_recall_at_5)} |`;
    }),
  ];
  const errors = rows.filter((row) => row.error);
  if (errors.length) lines.push("", `Fouten bij ${errors.length} vragen, bijvoorbeeld: ${errors[0].error}`);
  console.log(lines.join("\n"));
  if (jsonAt !== -1 && argv[jsonAt + 1]) fs.writeFileSync(argv[jsonAt + 1], `${JSON.stringify({ mode, total, rows }, null, 2)}\n`);
  return errors.length === rows.length ? 1 : 0;
}

if (require.main === module) main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
module.exports = { rankOf, summarize, normal };
