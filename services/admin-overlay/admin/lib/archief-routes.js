'use strict';
// Archief en bewaartermijnen (docs/archief.md):
// - de beheerpagina /archief met de bewaartermijnen, de gegevens voor het
//   archief en de verantwoording van vernietiging;
// - /api/archief/gesprek/:id voor medewerkers: een gesprek als pakket voor
//   het DMS, met MDTO-metagegevens. LibreChat controleert of het gesprek van
//   de medewerker is; dit paneel bewaart niets.
const express = require('express');
const rateLimit = require('express-rate-limit');
const { sameOriginWrite } = require('./admin-security');
const { buildArchivePackage } = require('./archief-mdto');

const CONVERSATION_ID = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_MESSAGES = 5000;

function messageText(message) {
  if (typeof message?.text === 'string' && message.text.trim()) return message.text;
  if (Array.isArray(message?.content)) {
    return message.content.map(part => (part?.type === 'text' && typeof part.text === 'string') ? part.text
      : (part?.type === 'think' ? '' : (part?.type ? `[${part.type}]` : ''))).filter(Boolean).join('\n');
  }
  return '';
}

/** Het gesprek als leesbare tekst en als eenvoudige JSON, zonder interne velden. */
function conversationFiles(conversation, messages) {
  const sorted = [...messages].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt))).slice(0, MAX_MESSAGES);
  const title = conversation.title || 'Gesprek';
  const md = [`# ${title}`, '', `- Gestart: ${conversation.createdAt || 'onbekend'}`, `- Laatst gewijzigd: ${conversation.updatedAt || conversation.createdAt || 'onbekend'}`, ''];
  const json = { titel: title, gestart: conversation.createdAt || null, gewijzigd: conversation.updatedAt || null, berichten: [] };
  for (const message of sorted) {
    const who = message.isCreatedByUser ? 'Medewerker' : (message.sender || 'Assistent');
    const text = messageText(message);
    md.push(`## ${who} (${message.createdAt || ''})`, '', text, '');
    const files = Array.isArray(message.files) ? message.files.map(file => String(file?.filename || '')).filter(Boolean) : [];
    json.berichten.push({ afzender: who, doorMedewerker: Boolean(message.isCreatedByUser), tijd: message.createdAt || null, tekst: text, ...(files.length ? { bijlagen: files } : {}) });
  }
  md.push('---', '', '_Gemaakt met GovChat-NL. Antwoorden van AI kunnen fouten bevatten. Bijlagen zitten niet in dit pakket; leg die zo nodig apart vast._', '');
  return { md: md.join('\n'), json: JSON.stringify(json, null, 2) };
}

function contentDisposition(filename) {
  return `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_').replace(/"/g, '')}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

function registerArchiefRoutes(app, { settings, log, isAuthenticated, requireAdminPage, sendView, requireUser, fetchLibreChat, audit = () => {}, interval = () => 60, now = () => Date.now() }) {
  const limiter = rateLimit({ windowMs: 60_000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false,
    validate: { xForwardedForHeader: false }, message: { error: 'Te veel verzoeken; probeer het zo opnieuw' } });

  // ── Beheer ──────────────────────────────────────────────────────────
  const base = '/api/admin/archief';
  if (requireAdminPage && sendView) app.get('/archief', requireAdminPage, (req, res) => sendView(res, 'archief.html', {}));
  app.use(base, limiter, (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    if (!isAuthenticated(req)) return res.status(401).json({ error: 'Beheerderssessie vereist' });
    if (req.method !== 'GET' && !sameOriginWrite(req)) return res.status(403).json({ error: 'Cross-site verzoek geweigerd' });
    if (req.method === 'PUT' && !req.is('application/json')) return res.status(415).json({ error: 'JSON vereist' });
    next();
  }, express.json({ limit: '8kb', strict: true }));
  app.use(base, (err, req, res, next) => (err ? res.status(400).json({ error: 'Ongeldige invoer' }) : next()));

  function status() {
    const last = log.lastRound();
    const minutes = interval();
    // Geen ronde in drie keer de ingestelde tijd: dan draait de opruimtaak waarschijnlijk niet.
    const late = last ? now() - Date.parse(last.gestart) > 3 * minutes * 60_000 : null;
    return { gedeeld: settings.shared && log.configured, laatsteRonde: last, achter: late, intervalMinuten: minutes };
  }
  function describe() {
    return { settings: settings.describe(), status: status(), maanden: log.months() };
  }

  app.get(base, (req, res) => {
    try { res.json(describe()); } catch (error) { res.status(503).json({ error: error.message }); }
  });
  app.put(base, (req, res) => {
    try { settings.save(req.body?.overrides); }
    catch (error) { return res.status(error.status === 400 ? 400 : 503).json({ error: error.status === 400 ? error.message : 'De instellingen konden niet worden opgeslagen' }); }
    res.json(describe());
  });
  app.delete(base, (req, res) => {
    try { settings.reset(); } catch { return res.status(503).json({ error: 'De instellingen konden niet worden teruggezet' }); }
    res.json(describe());
  });
  app.get(`${base}/vernietiging`, (req, res) => {
    const maand = String(req.query.maand || '');
    if (maand && !/^\d{4}-(0[1-9]|1[0-2])$/.test(maand)) return res.status(400).json({ error: 'Ongeldige maand' });
    try { res.json({ rondes: log.rounds({ maand: maand || undefined, alles: req.query.alles === '1' }) }); }
    catch { res.status(503).json({ error: 'De verantwoording kon niet worden gelezen' }); }
  });
  app.get(`${base}/vernietiging/download`, (req, res) => {
    const periode = String(req.query.periode || '');
    const format = req.query.format === 'json' ? 'json' : 'csv';
    try {
      const body = format === 'json' ? `${JSON.stringify(log.json(periode), null, 2)}\n` : log.csv(periode);
      // Opslaan en terugzetten komen vanzelf in het wijzigingslogboek; een download niet.
      audit({ event: 'verantwoording vernietiging gedownload', detail: `${periode} (${format})` }, req);
      res.set('Content-Type', format === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8');
      res.set('Content-Disposition', contentDisposition(`verantwoording-vernietiging-govchat-${periode}.${format}`));
      res.send(body);
    } catch (error) {
      res.status(error.status === 400 ? 400 : 503).json({ error: error.status === 400 ? error.message : 'De verantwoording kon niet worden gelezen' });
    }
  });

  // ── Medewerkers: een gesprek voor het archief ───────────────────────
  app.get('/api/archief/config', limiter, requireUser, (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    res.json({ ok: true, knop: settings.values().chatButton !== false });
  });
  app.get('/api/archief/gesprek/:id', limiter, requireUser, async (req, res) => {
    res.set('Cache-Control', 'private, no-store');
    if (settings.values().chatButton === false) return res.status(404).json({ ok: false, error: { message: 'Bewaren voor het archief staat uit' } });
    const id = String(req.params.id || '');
    if (!CONVERSATION_ID.test(id) || id === 'new') return res.status(400).json({ ok: false, error: { message: 'Open eerst een gesprek' } });
    try {
      const [conversationResponse, messagesResponse] = await Promise.all([
        fetchLibreChat(req, `/api/convos/${encodeURIComponent(id)}`),
        fetchLibreChat(req, `/api/messages/${encodeURIComponent(id)}`),
      ]);
      if (conversationResponse.status === 404 || messagesResponse.status === 404) return res.status(404).json({ ok: false, error: { message: 'Gesprek niet gevonden' } });
      if (!conversationResponse.ok || !messagesResponse.ok) return res.status(502).json({ ok: false, error: { message: 'Het gesprek kon niet worden opgehaald' } });
      const conversation = await conversationResponse.json();
      const messages = await messagesResponse.json();
      if (!conversation || conversation.conversationId !== id || !Array.isArray(messages)) return res.status(404).json({ ok: false, error: { message: 'Gesprek niet gevonden' } });
      const files = conversationFiles(conversation, messages);
      const out = buildArchivePackage({
        id,
        naam: conversation.title || 'Gesprek',
        soort: 'gesprek',
        omschrijving: `Gesprek met de AI-assistent in GovChat-NL (${Math.min(messages.length, MAX_MESSAGES)} berichten).`,
        aangemaakt: conversation.createdAt,
        gewijzigd: conversation.updatedAt,
      }, [
        { ext: 'md', data: files.md },
        { ext: 'json', data: files.json },
      ], settings.archive());
      res.set('Content-Type', out.type);
      res.set('Content-Disposition', contentDisposition(out.filename));
      res.send(out.body);
    } catch (error) {
      console.error('[archief] Gesprek exporteren mislukt:', error.message);
      res.status(502).json({ ok: false, error: { message: 'Het gesprek kon niet worden opgehaald' } });
    }
  });
}

module.exports = { registerArchiefRoutes, conversationFiles, messageText };
