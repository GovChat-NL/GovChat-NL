#!/usr/bin/env node
'use strict';
/**
 * Schrijft een wegwerp-envbestand voor de end-to-end stack.
 *
 * Alle geheimen zijn willekeurig en bestaan alleen voor deze run. Het bestand
 * komt buiten de repository te staan (standaard in de tijdelijke map) en wordt
 * als tweede --env-file na .env.example aan Docker Compose gegeven.
 *
 * Gebruik: node tests/e2e/make-env.js <doelbestand> [datamap]
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const hex = (bytes) => crypto.randomBytes(bytes).toString('hex');

function buildEnv({ dataRoot, upstream = {} }) {
  const litellmMaster = `sk-e2e-master-${hex(16)}`;
  const webhookToken = hex(32);
  return {
    GOVCHAT_DATA_ROOT: dataRoot,
    PUBLIC_BASE_URL: 'http://localhost:3080',
    LC_PORT: '3080',
    TZ: 'Europe/Amsterdam',

    // LibreChat
    MONGO_ROOT_USER: 'librechat',
    MONGO_ROOT_PASS: hex(16),
    MEILI_MASTER_KEY: hex(16),
    JWT_SECRET: hex(32),
    JWT_REFRESH_SECRET: hex(32),
    SESSION_SECRET: hex(32),
    CREDS_KEY: hex(32),
    CREDS_IV: hex(16),
    OPENID_SESSION_SECRET: hex(16),

    // De keten test alle functionaliteiten; .env.example zet ze voor een nieuwe installatie uit.
    GOVCHAT_FUNCTIONALITEITEN: 'alle',
    // Feedbacksuggesties staan standaard uit; de browsertest controleert ze (docs/feedbacksuggesties.md).
    GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED: 'true',
    // Feedback en ideeën staat standaard uit; de toegankelijkheidstoets bekijkt de beheerpagina (docs/feedback-en-ideeen.md).
    GOVCHAT_FEEDBACK_FORM_ENABLED: 'true',

    // Lokaal testaccount in plaats van SSO. Het wachtwoord bestaat alleen in deze run.
    DEV_SEED_ADMIN_ENABLED: 'true',
    DEV_SEED_ADMIN_NAME: 'E2E Testgebruiker',
    DEV_SEED_ADMIN_EMAIL: 'e2e@example.test',
    DEV_SEED_ADMIN_PASSWORD: `E2e!${hex(12)}`,
    ALLOW_SOCIAL_LOGIN: 'false',
    ALLOW_SOCIAL_REGISTRATION: 'false',
    ALLOW_PASSWORD_RESET: 'false',

    // LiteLLM: de testconfiguratie kent precies een model, e2e-orchestrator.
    LITELLM_CONFIG_PATH: './tests/e2e/litellm.e2e.yaml',
    LITELLM_URL: 'http://litellm:4000',
    LITELLM_POSTGRES_PASSWORD: hex(16),
    LITELLM_MASTER_KEY: litellmMaster,
    LITELLM_SALT_KEY: `sk-e2e-salt-${hex(16)}`,
    LITELLM_UI_PASSWORD: hex(16),
    // De stack gebruikt een eigen sleutel met een budget; de runner maakt hem aan (setup).
    LITELLM_API_KEY: `sk-e2e-run-${hex(16)}`,
    N8N_ORCHESTRATOR_MODEL_LUNA: 'e2e-orchestrator',
    N8N_ORCHESTRATOR_MODEL_TERRA: 'e2e-orchestrator',
    N8N_ORCHESTRATOR_MODEL_SOL: 'e2e-orchestrator',

    // Waar LiteLLM het model haalt. Standaard de stub in de stack; met een
    // modelsleutel in de omgeving het echte model.
    E2E_UPSTREAM_MODEL: upstream.model || 'openai/e2e-stub',
    E2E_UPSTREAM_API_BASE: upstream.apiBase || 'http://e2e-model-stub:8080/v1',
    E2E_UPSTREAM_API_KEY: upstream.apiKey || 'stub-heeft-geen-sleutel',

    // n8n en bridge
    N8N_POSTGRES_PASSWORD: hex(16),
    N8N_ENCRYPTION_KEY: hex(32),
    N8N_BASIC_AUTH_USER: 'n8nadmin',
    N8N_BASIC_AUTH_PASSWORD: hex(16),
    N8N_WEBHOOK_TOKEN: webhookToken,
    N8N_RUNNERS_AUTH_TOKEN: hex(32),
    N8N_OPENAI_BRIDGE_BEARER_TOKEN: hex(32),
    N8N_SECURE_COOKIE: 'false',
    OBV_STATS_TOKEN: hex(32),
    // Elke functie heeft een eigen token; geen enkele valt terug op N8N_WEBHOOK_TOKEN.
    CRAWLER_INTERNAL_TOKEN: hex(32),
    VERSIMPELAAR_WEBHOOK_TOKEN: hex(32),
    IMAGE_JOBS_WEBHOOK_TOKEN: hex(32),
    CRAWLER_N8N_WEBHOOK_TOKEN: hex(32),
    OBV_STATS_REQUIRE_CATALOG: 'false',

    // Overlay-admin
    ADMIN_SESSION_SECRET: hex(32),
    GOVCHAT_ADMIN_PASSWORD: hex(16),
    GOVCHAT_OVERLAY_CORS_ORIGIN: 'http://localhost:3080',

    // Geen externe bronnen of betaalde extra's in de basisrun.
    N8N_ENABLE_IMAGE_TOOL: 'false',
    N8N_ENABLE_TOPDESK_SEARCH: 'false',
    TRANSCRIPTIE_ENABLED: 'false',
    // De wettentool staat standaard uit; het scenario wetten-tool zet hem aan en
    // bevraagt de openbare dienst van KOOP (zoekservice.overheid.nl).
    N8N_ORCHESTRATOR_ENABLE_WETTEN: 'true',
    // Ook de CBS StatLine-tool staat standaard uit; het scenario cbs-statline-tool zet hem aan en haalt
    // cijfers bij opendata.cbs.nl. Zoeken op betekenis blijft uit: de teststack heeft geen embeddingmodel.
    N8N_ORCHESTRATOR_ENABLE_CBS_STATLINE: 'true',
    CBS_STATLINE_SEMANTIC_SEARCH: 'false',
    // Ook de bekendmakingentool staat standaard uit; het scenario bekendmakingen-tool zet hem aan
    // en bevraagt de openbare zoekdienst van KOOP (repository.overheid.nl).
    N8N_ORCHESTRATOR_ENABLE_BEKENDMAKINGEN: 'true',
    // Ook de tool voor lokale regelgeving staat standaard uit; het scenario lokale-regelgeving-tool zet hem aan
    // en bevraagt de openbare CVDR-zoekdienst van KOOP (zoekservice.overheid.nl).
    N8N_ORCHESTRATOR_ENABLE_LOKALE_REGELGEVING: 'true',
    // De externe koppelingen staan standaard uit; hun scenario's zetten ze aan. Erfgoed (api.pdok.nl), Rechtspraak
    // (data.rechtspraak.nl), TED (api.ted.europa.eu) en KVK (opendata.kvk.nl) worden live bevraagd zonder sleutel.
    // Ruimtelijke plannen en KNMI vragen een sleutel die de teststack niet heeft; hun scenario's controleren dat de
    // tool in de keten draait en dat netjes meldt.
    N8N_ORCHESTRATOR_ENABLE_RECHTSPRAAK: 'true',
    N8N_ORCHESTRATOR_ENABLE_KVK: 'true',
    N8N_ORCHESTRATOR_ENABLE_RUIMTELIJKE_PLANNEN: 'true',
    N8N_ORCHESTRATOR_ENABLE_KNMI: 'true',
    N8N_ORCHESTRATOR_ENABLE_ERFGOED: 'true',
    N8N_ORCHESTRATOR_ENABLE_TED: 'true',
    // De registertools staan standaard uit; de scenario's overheidsorganisaties-tool, algoritmeregister-tool
    // en rdw-tool zetten ze aan en bevragen de openbare bronnen (zoekservice.overheid.nl, api.pdok.nl,
    // algoritmes.overheid.nl en opendata.rdw.nl).
    N8N_ORCHESTRATOR_ENABLE_OVERHEIDSORGANISATIES: 'true',
    N8N_ORCHESTRATOR_ENABLE_ALGORITMEREGISTER: 'true',
    N8N_ORCHESTRATOR_ENABLE_RDW: 'true',
  };
}

/** De waarden die nooit in een log of rapport mogen staan. */
function secretNames(env) {
  return Object.keys(env).filter((name) =>
    /(PASS|PASSWORD|SECRET|TOKEN|_KEY|CREDS_IV)$/.test(name) && String(env[name]).length >= 8);
}

function serialize(env) {
  return Object.entries(env).map(([key, value]) => {
    if (/['\n]/.test(String(value))) throw new Error(`Waarde van ${key} bevat een aanhalingsteken of regeleinde`);
    return `${key}='${value}'`;
  }).join('\n') + '\n';
}

function main(argv) {
  const target = argv[2];
  if (!target) {
    console.error('Gebruik: node tests/e2e/make-env.js <doelbestand> [datamap]');
    return 2;
  }
  const repoRoot = path.resolve(__dirname, '..', '..');
  if (!path.relative(repoRoot, path.resolve(target)).startsWith('..')) {
    console.error('Weigering: het envbestand met geheimen hoort buiten de repository.');
    return 2;
  }
  const dataRoot = path.resolve(argv[3] || path.join(path.dirname(target), 'data'));
  // Met een echte modelsleutel wijst LiteLLM naar de Anthropic API. De sleutel
  // zelf komt niet in dit bestand: de testrunner geeft hem alleen via de
  // procesomgeving aan Docker door.
  const realKey = Boolean(process.env.E2E_ANTHROPIC_API_KEY);
  if (realKey && !process.env.E2E_MODEL) {
    console.error('E2E_ANTHROPIC_API_KEY is gezet maar E2E_MODEL ontbreekt.');
    return 2;
  }
  const upstream = realKey ? {
    model: `anthropic/${process.env.E2E_MODEL}`,
    apiBase: 'https://api.anthropic.com',
    apiKey: '',
  } : {};
  const env = buildEnv({ dataRoot, upstream });
  if (realKey) delete env.E2E_UPSTREAM_API_KEY;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, serialize(env), { mode: 0o600 });
  // Alleen namen en de modus naar stdout, nooit waarden.
  console.log(`Envbestand geschreven (${Object.keys(env).length} variabelen, modus: ${realKey ? 'echt model' : 'stub'}).`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv);

module.exports = { buildEnv, secretNames, serialize };
