'use strict';
// Leestoegang tot de gesprekkendatabase van LibreChat (MongoDB) voor de
// overzichten onder Inzicht. Alleen tellingen: de queries vragen nooit de
// tekst van vragen of antwoorden op, en geen namen of e-mailadressen.
//
// Het adres komt alleen uit de omgeving (GOVCHAT_INSIGHTS_MONGO_URI), nooit
// uit het beheerpaneel. Gebruik een account dat alleen mag lezen; de migratie
// 20261217-inzicht-leesaccount maakt er een aan. Zie docs/inzicht-waardering.md.
const { MongoClient } = require('mongodb');

// files: alleen tijdstip, grootte, soort en gebruikers-id voor de telling van uploads.
const COLLECTIONS = Object.freeze(['messages', 'conversations', 'files']);

function createInsightsSource({ env = process.env, connect = uri => MongoClient.connect(uri, {
  readPreference: 'secondaryPreferred', maxPoolSize: 2, serverSelectionTimeoutMS: 4000, appName: 'govchat-inzicht',
}) } = {}) {
  const uri = String(env.GOVCHAT_INSIGHTS_MONGO_URI || '').trim();
  let client = null, pending = null;
  async function db() {
    if (!uri) { const error = new Error('Inzicht is niet gekoppeld aan de gesprekkendatabase'); error.code = 'NOT_CONFIGURED'; throw error; }
    if (client) return client.db();
    if (!pending) pending = Promise.resolve(connect(uri)).then(c => { client = c; return c; }).finally(() => { pending = null; });
    try { return (await pending).db(); }
    catch (cause) { const error = new Error('De gesprekkendatabase is niet bereikbaar'); error.code = 'UNAVAILABLE'; error.cause = cause; throw error; }
  }
  // Alleen aggregaties, alleen op de vaste collecties, met een tijdslimiet.
  async function aggregate(name, pipeline) {
    if (!COLLECTIONS.includes(name)) throw new Error(`Collectie niet toegestaan: ${name}`);
    const database = await db();
    try { return await database.collection(name).aggregate(pipeline, { maxTimeMS: 20_000, allowDiskUse: false }).toArray(); }
    catch (cause) { const error = new Error('De telling is niet gelukt'); error.code = 'QUERY_FAILED'; error.cause = cause; throw error; }
  }
  return { configured: Boolean(uri), aggregate, close: () => client?.close() };
}

module.exports = { createInsightsSource, COLLECTIONS };
