#!/usr/bin/env node
'use strict';

/**
 * Generates the step workflows n8n/workflows/beleidskompas/beleidskompas-step-stap1.json
 * to beleidskompas-step-stap4.json from logic.js.
 *
 * Every function in logic.js is inlined into the workflow's single Code node
 * via Function.prototype.toString(), so the JS that runs inside n8n is
 * byte-for-byte the same code exercised by logic.test.js. Re-run this script
 * after editing logic.js or the fixtures, then re-import/publish the workflow
 * in n8n (or restart n8n-bootstrap with AGENTS_BOOTSTRAP_FORCE=true).
 *
 * Usage: node generate-workflow.js
 */

const fs = require('node:fs');
const path = require('node:path');
const logic = require('./logic');

const FUNCTION_NAMES = [
  'extractSuppliedToken',
  'webhookTokenMatches',
  'tokenizePolicyText',
  'selectSources',
  'detectMissingInfo',
  'buildSystemPrompt',
  'buildUserPrompt',
  'parseAgentJson',
  'buildDemoFallbackStructured',
  'composeAnswerText',
  'appendCitationsMetaBlock',
  'requestRaw',
  'callLiteLLM',
  'isTitleRequest',
  'buildFallbackTitle',
  'extractConvoCaseText',
  'buildTitleResponse',
  'runStep1',
];

const passages = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures', 'source-passages.json'), 'utf-8'),
).passages;

const DEFAULT_SOURCES = [
  'SiS 4.0 Strategisch kader',
  'SiS 4.0 Uitvoeringskader',
  'Provinciale Instrumentenkoffer',
  'Coalitieakkoord en beleidskaders',
  'Overzicht wettelijke taken Provincie',
];

function buildJsCode() {
  const functionSources = FUNCTION_NAMES.map((name) => {
    const fn = logic[name];
    if (typeof fn !== 'function') throw new Error(`logic.js does not export a function named "${name}"`);
    return fn.toString();
  }).join('\n\n');

  return [
    `const DISCLAIMER = ${JSON.stringify(logic.DISCLAIMER)};`,
    `const CITATIONS_META_MARKER = ${JSON.stringify(logic.CITATIONS_META_MARKER)};`,
    `const CITATIONS_META_LABEL = ${JSON.stringify(logic.CITATIONS_META_LABEL)};`,
    `const TITLE_REQUEST_MARKER = ${JSON.stringify(logic.TITLE_REQUEST_MARKER)};`,
    `const TITLE_PREFIX = ${JSON.stringify(logic.TITLE_PREFIX)};`,
    '',
    functionSources,
    '',
    `const PASSAGES = ${JSON.stringify(passages)};`,
    `const SOURCES = ${JSON.stringify(DEFAULT_SOURCES)};`,
    '',
    'const httpModule = require(\'http\');',
    'const httpsModule = require(\'https\');',
    'const urlModule = require(\'url\');',
    '',
    'const result = await runStep1({',
    '  input: $json,',
    '  env: {',
    '    N8N_WEBHOOK_TOKEN: $env.N8N_WEBHOOK_TOKEN,',
    '    LITELLM_URL: $env.LITELLM_URL,',
    '    LITELLM_API_KEY: $env.LITELLM_API_KEY,',
    '    OPENAI_API_KEY: $env.OPENAI_API_KEY,',
    '    BELEIDSKOMPAS_MODEL: $env.BELEIDSKOMPAS_MODEL,',
    '  },',
    '  sources: SOURCES,',
    '  passages: PASSAGES,',
    '  fetchImpl: typeof fetch === \'function\' ? fetch : null,',
    '  httpModule,',
    '  httpsModule,',
    '  urlModule,',
    '});',
    '',
    'return [{ json: result }];',
  ].join('\n');
}

// Steps 2 to 4 share one small Code node: the token check of step 1 and a
// fixed advice outline from runAdviceStep.
function buildAdviceJsCode(stepId) {
  return [
    logic.extractSuppliedToken.toString(),
    '',
    logic.webhookTokenMatches.toString(),
    '',
    logic.runAdviceStep.toString(),
    '',
    `return [{ json: runAdviceStep({ input: $json, env: { N8N_WEBHOOK_TOKEN: $env.N8N_WEBHOOK_TOKEN }, stepId: ${JSON.stringify(stepId)} }) }];`,
  ].join('\n');
}

function buildStepWorkflow(number, jsCode) {
  const webhook = `Webhook Step ${number}`;
  const build = `Build Step ${number} Answer`;
  const respond = `Respond Step ${number}`;
  return [
    {
      id: `govchat-beleidskompas-step-stap${number}`,
      name: `Beleidskompas Specialist - Stap ${number}`,
      active: true,
      isArchived: false,
      nodes: [
        {
          parameters: {
            httpMethod: 'POST',
            path: `beleidskompas-step-stap${number}`,
            responseMode: 'responseNode',
            options: {},
          },
          id: `WebhookStep${number}`,
          name: webhook,
          type: 'n8n-nodes-base.webhook',
          typeVersion: 2,
          webhookId: `govchat-beleidskompas-step-stap${number}`,
          position: [-620, 220],
        },
        {
          parameters: {
            jsCode,
          },
          id: `BuildStep${number}Answer`,
          name: build,
          type: 'n8n-nodes-base.code',
          typeVersion: 2,
          position: [-340, 220],
        },
        {
          parameters: {
            respondWith: 'json',
            responseBody: '={{ JSON.stringify($json) }}',
            options: {},
          },
          id: `RespondStep${number}`,
          name: respond,
          type: 'n8n-nodes-base.respondToWebhook',
          typeVersion: 1,
          position: [-80, 220],
        },
      ],
      connections: {
        [webhook]: { main: [[{ node: build, type: 'main', index: 0 }]] },
        [build]: { main: [[{ node: respond, type: 'main', index: 0 }]] },
      },
      settings: { executionOrder: 'v1' },
    },
  ];
}

function buildWorkflows() {
  return {
    'beleidskompas-step-stap1.json': buildStepWorkflow(1, buildJsCode()),
    'beleidskompas-step-stap2.json': buildStepWorkflow(2, buildAdviceJsCode('stap2')),
    'beleidskompas-step-stap3.json': buildStepWorkflow(3, buildAdviceJsCode('stap3')),
    'beleidskompas-step-stap4.json': buildStepWorkflow(4, buildAdviceJsCode('stap4')),
  };
}

function main() {
  const outDir = path.join(__dirname, '..', 'n8n', 'workflows', 'beleidskompas');
  for (const [file, workflow] of Object.entries(buildWorkflows())) {
    const outPath = path.join(outDir, file);
    fs.writeFileSync(outPath, JSON.stringify(workflow, null, 2) + '\n', 'utf-8');
    console.log(`Wrote ${path.relative(process.cwd(), outPath)}`);
  }
}

if (require.main === module) main();

module.exports = { buildWorkflows };
