'use strict';
// Limiet op afbeeldingen per gebruiker en groep (docs/limieten.md).
//
// De afbeeldingenworkflow vraagt GovChat Admin vlak voor het maken of bewerken
// van een afbeelding of de gebruiker nog een afbeelding mag maken. GovChat Admin
// telt de afbeelding dan mee. Is de limiet bereikt, dan stopt de workflow met de
// melding voor de gebruiker; in de chat geeft de assistent die door.
// Staan de limieten uit of is GovChat Admin niet bereikbaar, dan gaat het
// verzoek gewoon door: de vaste grens per uur in Prepare Image Request blijft gelden.
//
// De functie hieronder wordt letterlijk in de workflow gezet door
// scripts/image-edit-workflow.js. Wijzig je hem, draai dan
// `node scripts/enable-image-to-image.js` opnieuw en commit het resultaat.

/** Vraagt GovChat Admin om de afbeelding te tellen; geeft de melding terug als de limiet is bereikt. */
function checkImageLimit(userId, env, http, https) {
  const base = String(env.CRAWLER_ADMIN_BASE_URL || 'http://govchat-overlay-admin:3002').replace(/\/$/, '');
  const token = String(env.CRAWLER_INTERNAL_TOKEN || '').trim();
  if (!token || !/^[A-Za-z0-9_-]{8,64}$/.test(String(userId || ''))) return Promise.resolve('');
  return new Promise((resolve) => {
    let target;
    try { target = new URL(base + '/api/internal/limits/consume'); } catch (_) { return resolve(''); }
    const body = JSON.stringify({ user: String(userId), kind: 'images' });
    const request = (target.protocol === 'https:' ? https : http).request(target, {
      method: 'POST', timeout: 5000,
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { if (text.length < 4000) text += chunk; });
      response.on('end', () => {
        if (response.statusCode !== 200) return resolve('');
        try {
          const verdict = JSON.parse(text);
          if (verdict && verdict.allowed === false) return resolve(String(verdict.message || 'De limiet voor afbeeldingen is bereikt.').replace(/[\x00-\x1F\x7F<>]/g, ' ').trim().slice(0, 600));
        } catch (_) { /* onleesbaar antwoord houdt niemand tegen */ }
        resolve('');
      });
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(''));
    request.end(body);
  });
}

const NODE_NAME = 'Check Image Limit';
function imageLimitNode() {
  return { id: 'CheckImageLimit', name: NODE_NAME, type: 'n8n-nodes-base.code', typeVersion: 2, position: [-540, 380],
    parameters: { jsCode: `${checkImageLimit.toString()}\nconst item = $input.first();\nconst limitMessage = await checkImageLimit(item.json.userId, $env, require('http'), require('https'));\nif (limitMessage) throw new Error(limitMessage);\nreturn [item];` } };
}

module.exports = { NODE_NAME, checkImageLimit, imageLimitNode };
