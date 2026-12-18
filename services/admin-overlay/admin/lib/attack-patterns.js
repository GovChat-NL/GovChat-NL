'use strict';
// Mogelijke aanvallen herkennen in gegevens die het beheerpaneel al heeft:
// het wijzigingslogboek (aanmeldingen op het beheerpaneel, geweigerde
// toegang), de tellingen per dag van mislukte aanmeldingen op de chat en het
// foutregister (tegengehouden door het filter van de AI-aanbieder).
//
// Elke vondst is een aanwijzing, geen bewijs: het paneel blokkeert niets
// zelf. Een vondst heeft een soort, een ernst, een uitleg waarom het paneel
// hem herkent en een advies. Zie docs/beveiliging.md, "Mogelijke aanvallen".
//
// Privacy: het adres staat alleen in een vondst over het beheerpaneel, net als
// in de lijst met mislukte aanmeldingen op de pagina Beveiliging. Voor de chat
// bestaan alleen tellingen per dag; daar noemt een vondst nooit een adres.

const { dayKey } = require('./app-usage');

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const FILTER_CODES = Object.freeze(['CONTENT_FILTERED', 'MODEL_REFUSED']);

// Vaste grenzen. De grens voor raden van wachtwoorden komt uit Signalering
// (GOVCHAT_ALERT_FAILED_LOGINS_PER_HOUR), zodat er één knop voor is.
const RULES = Object.freeze({
  bruteForceFallback: 10,     // mislukte pogingen per uur vanaf één adres als het signaal uit staat
  successAfterFailures: 3,    // mislukte pogingen in het uur voor een geslaagde aanmelding
  sprayAddresses: 5,          // verschillende adressen met mislukte pogingen in één uur
  accountsPerAddress: 3,      // verschillende accounts vanaf één adres in 24 uur
  probesPerHour: 5,           // geweigerde verzoeken per uur vanaf één adres
  travelKmPerHour: 900,       // sneller dan een vliegtuig
  travelMinKm: 500,           // kortere afstanden zijn te onnauwkeurig
  spikeFactor: 3,             // keer het gemiddelde van de zeven dagen ervoor
  chatSpikeMin: 20,           // minimaal aantal mislukte aanmeldingen op de chat op een dag
  filterSpikeMin: 5,          // minimaal aantal tegengehouden teksten op een dag
});

const KINDS = Object.freeze({
  'wachtwoord-raden': 'Wachtwoord raden (brute force)',
  'gelukt-na-raden': 'Aanmelding gelukt na een reeks mislukte pogingen',
  'verspreid-raden': 'Verspreid wachtwoorden proberen (password spraying)',
  'veel-accounts': 'Veel verschillende accounts vanaf één adres (credential stuffing)',
  'verkenning': 'Verkenning van buiten de toegestane netwerken',
  'onmogelijke-reis': 'Onmogelijke reis',
  'nieuw-land': 'Aanmelding uit een nieuw land',
  'chat-piek': 'Piek in mislukte aanmeldingen op de chat',
  'filter-piek': 'Piek in teksten die het filter tegenhield',
});

// Wat het paneel niet betrouwbaar kan herkennen, met de reden. Wordt bij de
// vondsten getoond, zodat niemand denkt dat "niets gevonden" "veilig" betekent.
const LIMITS = Object.freeze([
  ['IP-spoofing', 'Een aanmelding loopt over TCP; met een vervalst adres komt de verbinding niet tot stand. Wat wel kan, is een vervalste X-Forwarded-For-kop. Daartegen helpt de controle "Echte adres van de bezoeker": het paneel neemt het adres alleen over van proxy\'s die je vertrouwt.'],
  ['VPN, Tor en botnets', 'Het paneel ziet het adres waar het verkeer vandaan komt. Achter een VPN of Tor is dat niet de echte plaats, en een botnet gebruikt duizenden gewone adressen.'],
  ['Prompt-injectie', 'Gesprekken en teksten worden niet bewaard. Het paneel ziet alleen dat het filter van de aanbieder iets tegenhield, niet wat er werd gevraagd.'],
  ['Misbruik met een geldig account', 'Wie met een echt account en wachtwoord aanmeldt, valt niet op door mislukte pogingen. Let op nieuwe landen en onmogelijke reizen, en gebruik tweestapsverificatie bij je identiteitsprovider.'],
  ['Aanvallen op de chat per adres', 'Voor de chat bewaart het paneel alleen tellingen per dag en plaats, geen adressen. Een aanval op de chat is daarom alleen als piek te zien.'],
]);

const time = entry => { const value = Date.parse(entry?.at || ''); return Number.isFinite(value) ? value : NaN; };
const iso = ms => new Date(ms).toISOString();
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const num = n => new Intl.NumberFormat('nl-NL').format(n);
const span = ms => ms < 2 * MINUTE ? 'een minuut' : ms < HOUR ? `${Math.round(ms / MINUTE)} minuten` : `${new Intl.NumberFormat('nl-NL', { maximumFractionDigits: 1 }).format(ms / HOUR)} uur`;
const duration = ms => ms < 2 * MINUTE ? 'binnen twee minuten' : `in ${span(ms)}`;
// Het gedeelde wachtwoord is geen persoon: daar zeggen reizen en landen niets over één beheerder.
const SHARED = 'Gedeeld wachtwoord';

/** Grootste aantal tijdstippen binnen een venster van `span` ms, met begin en eind. */
function densest(times, span) {
  let best = { count: 0, first: NaN, last: NaN };
  for (let i = 0, j = 0; j < times.length; j++) {
    while (times[j] - times[i] > span) i++;
    if (j - i + 1 > best.count) best = { count: j - i + 1, first: times[i], last: times[j] };
  }
  return best;
}

function distanceKm(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

function placeText(place) {
  if (!place) return '';
  if (place.kind === 'intern') return 'Intern netwerk';
  if (place.kind !== 'plaats') return '';
  return place.city ? `${place.city}, ${place.country}` : place.country;
}

/**
 * Zoekt mogelijke aanvallen tussen `from` en `to` (ms, inclusief).
 * - audit: het hele wijzigingslogboek, oudste eerst
 * - errors: fouten uit het foutregister ({ at, code, part })
 * - chatFailures: [{ day, n, u }] per dag (mislukte aanmeldingen op de chat), oudste eerst,
 *   met minstens zeven dagen voor `from` voor het gemiddelde
 * - locate(ip): { kind, city, country, countryCode, lat, lon }
 * - failedPerHour: grens uit Signalering (0 = uit, dan de vaste grens)
 */
function detectAttacks({ audit = [], errors = [], chatFailures = [], locate = () => ({ kind: 'onbekend' }), failedPerHour = 0, from, to, now = Date.now() } = {}) {
  const end = Math.min(to ?? now, now), start = from ?? end - 7 * DAY;
  const inRange = at => at >= start && at <= end;
  const findings = [];
  const cache = new Map();
  const where = ip => { if (!cache.has(ip)) { let place; try { place = locate(ip); } catch { place = { kind: 'onbekend' }; } cache.set(ip, place); } return cache.get(ip); };
  const add = (kind, severity, fields) => findings.push({ kind, title: KINDS[kind], severity, ...fields });
  const bruteLimit = failedPerHour > 0 ? failedPerHour : RULES.bruteForceFallback;

  // Aanmeldingen op het beheerpaneel per adres.
  const failures = new Map(), refused = new Map(), successes = [];
  for (const entry of audit) {
    const at = time(entry);
    if (!Number.isFinite(at) || at > end || at < start - DAY) continue;
    if (entry.event === 'mislukte aanmelding' && entry.ip) {
      const list = failures.get(entry.ip) || []; list.push({ at, actor: entry.actor || '' }); failures.set(entry.ip, list);
    } else if (entry.event === 'toegang geweigerd' && entry.ip) {
      const list = refused.get(entry.ip) || []; list.push({ at, route: entry.route || '' }); refused.set(entry.ip, list);
    } else if (entry.event === 'aanmelding') successes.push({ at, ip: entry.ip || '', actor: entry.actor || '' });
  }

  const bruteAddresses = new Set();
  for (const [ip, list] of failures) {
    const times = list.map(item => item.at).filter(inRange);
    if (!times.length) continue;
    const peak = densest(times, HOUR);
    const place = placeText(where(ip));
    if (peak.count >= bruteLimit) {
      bruteAddresses.add(ip);
      add('wachtwoord-raden', peak.count >= bruteLimit * 5 ? 'ernstig' : 'waarschuwing', {
        first: iso(times[0]), last: iso(times[times.length - 1]), count: times.length, addresses: 1, address: ip, place,
        why: `${plural(peak.count, 'mislukte aanmelding', 'mislukte aanmeldingen')} ${duration(peak.last - peak.first)} vanaf één adres${times.length > peak.count ? `, ${num(times.length)} in de hele periode` : ''}. Grens: ${bruteLimit} per uur.`,
        advice: 'Blokkeer het adres in de firewall of bij de proxy, of beperk het beheerpaneel tot de netwerken van je organisatie (Beveiliging, Instellingen).',
      });
    }
    // Veel verschillende accounts vanaf één adres (alleen zichtbaar bij aanmelden via de identiteitsprovider).
    const actors = new Set(list.filter(item => inRange(item.at) && item.actor).map(item => item.actor));
    if (actors.size >= RULES.accountsPerAddress) {
      add('veel-accounts', 'waarschuwing', {
        first: iso(times[0]), last: iso(times[times.length - 1]), count: times.length, addresses: 1, address: ip, place,
        why: `Vanaf één adres is met ${actors.size} verschillende accounts geprobeerd aan te melden. Dat past bij gestolen combinaties van naam en wachtwoord die worden uitgeprobeerd.`,
        advice: 'Blokkeer het adres en vraag de betrokken collega\'s hun wachtwoord te wijzigen. Controleer of tweestapsverificatie aanstaat bij je identiteitsprovider.',
      });
    }
  }

  // Gelukt na raden: een geslaagde aanmelding vanaf een adres met mislukte pogingen in het uur ervoor.
  for (const login of successes) {
    if (!inRange(login.at) || !login.ip) continue;
    const before = (failures.get(login.ip) || []).filter(item => item.at < login.at && login.at - item.at <= HOUR).length;
    if (before < RULES.successAfterFailures) continue;
    add('gelukt-na-raden', bruteAddresses.has(login.ip) ? 'ernstig' : 'waarschuwing', {
      first: iso(login.at), last: iso(login.at), count: before + 1, addresses: 1, address: login.ip, place: placeText(where(login.ip)), actor: login.actor,
      why: `Na ${plural(before, 'mislukte poging', 'mislukte pogingen')} in het uur ervoor lukte de aanmelding${login.actor === SHARED ? ' met het gedeelde wachtwoord' : login.actor ? ` als ${login.actor}` : ''}. Dat kan een collega zijn die zijn wachtwoord vergat, maar ook iemand die het raadde.`,
      advice: 'Vraag na of dit een collega was. Zo niet: beëindig de sessie op de pagina Beveiliging, wijzig het wachtwoord en bekijk de wijzigingen in het logboek.',
    });
  }

  // Verspreid raden: veel adressen met elk een paar pogingen binnen een uur.
  const spread = [];
  for (const [ip, list] of failures) if (!bruteAddresses.has(ip)) for (const item of list) if (inRange(item.at)) spread.push({ at: item.at, ip });
  spread.sort((a, b) => a.at - b.at);
  for (let i = 0; i < spread.length;) {
    let j = i; const seen = new Set();
    while (j < spread.length && spread[j].at - spread[i].at <= HOUR) { seen.add(spread[j].ip); j++; }
    if (seen.size >= RULES.sprayAddresses) {
      // Breid het venster uit zolang er binnen een uur nieuwe pogingen volgen.
      let k = j; while (k < spread.length && spread[k].at - spread[k - 1].at <= HOUR) { seen.add(spread[k].ip); k++; }
      const countries = new Set([...seen].map(ip => where(ip)).filter(p => p.kind === 'plaats').map(p => p.country));
      add('verspreid-raden', seen.size >= RULES.sprayAddresses * 4 ? 'ernstig' : 'waarschuwing', {
        first: iso(spread[i].at), last: iso(spread[k - 1].at), count: k - i, addresses: seen.size, address: '',
        place: countries.size ? [...countries].slice(0, 3).join(', ') + (countries.size > 3 ? ` en ${countries.size - 3} meer` : '') : '',
        why: `${num(k - i)} mislukte aanmeldingen vanaf ${num(seen.size)} verschillende adressen, met per adres maar een paar pogingen. Zo blijft een aanvaller onder de grens per adres.`,
        advice: 'Beperk het beheerpaneel tot de netwerken van je organisatie en zet aanmelden met het gedeelde wachtwoord uit zodra iedereen een eigen account heeft.',
      });
      i = k;
    } else i++;
  }

  // Verkenning: herhaald geweigerde verzoeken van buiten de toegestane netwerken.
  for (const [ip, list] of refused) {
    const inside = list.filter(item => inRange(item.at));
    if (!inside.length) continue;
    const peak = densest(inside.map(item => item.at), HOUR);
    const routes = new Set(inside.map(item => item.route));
    if (peak.count < RULES.probesPerHour && routes.size < RULES.probesPerHour) continue;
    add('verkenning', 'let op', {
      first: iso(inside[0].at), last: iso(inside[inside.length - 1].at), count: inside.length, addresses: 1, address: ip, place: placeText(where(ip)),
      why: `${plural(inside.length, 'verzoek', 'verzoeken')} op ${plural(routes.size, 'adres', 'verschillende adressen')} van het paneel, van buiten de toegestane netwerken. De netwerkbeperking hield ze tegen; dit lijkt op iemand die rondkijkt.`,
      advice: 'Er is niets binnengekomen. Blokkeer het adres eerder, bij de firewall of proxy, als het blijft terugkomen.',
    });
  }

  // Onmogelijke reis en nieuw land, per beheerder.
  const byActor = new Map();
  for (const login of successes) {
    if (!login.actor || login.actor === SHARED || !login.ip) continue;
    const place = where(login.ip);
    if (place.kind !== 'plaats') continue;
    const list = byActor.get(login.actor) || []; list.push({ ...login, place }); byActor.set(login.actor, list);
  }
  for (const [actor, list] of byActor) {
    const countries = new Map();
    for (let i = 0; i < list.length; i++) {
      const login = list[i], previous = list[i - 1];
      if (inRange(login.at) && previous && Number.isFinite(login.place.lat) && Number.isFinite(previous.place.lat)) {
        const km = distanceKm(previous.place, login.place), hours = Math.max((login.at - previous.at) / HOUR, 1 / 60);
        if (km >= RULES.travelMinKm && km / hours > RULES.travelKmPerHour) {
          add('onmogelijke-reis', 'waarschuwing', {
            first: iso(previous.at), last: iso(login.at), count: 2, addresses: 2, address: login.ip, place: `${placeText(previous.place)} en ${placeText(login.place)}`, actor,
            why: `${actor} meldde aan vanuit ${placeText(previous.place)} en ${span(login.at - previous.at)} later vanuit ${placeText(login.place)}, ${num(Math.round(km))} km verder. Dat kan niet met reizen; wel met een VPN, of met een gestolen wachtwoord.`,
            advice: `Vraag ${actor} of dit klopt. Zo niet: beëindig de sessie, wijzig het wachtwoord en bekijk het logboek.`,
          });
        }
      }
      if (inRange(login.at) && countries.size && !countries.has(login.place.countryCode)) {
        add('nieuw-land', 'let op', {
          first: iso(login.at), last: iso(login.at), count: 1, addresses: 1, address: login.ip, place: placeText(login.place), actor,
          why: `${actor} meldde voor het eerst aan vanuit ${login.place.country}. Eerder alleen vanuit ${[...countries.values()].join(', ')}.`,
          advice: 'Meestal een vakantie of dienstreis. Vraag het na als je het niet verwacht.',
        });
      }
      countries.set(login.place.countryCode, login.place.country);
    }
  }

  // Pieken per dag ten opzichte van het gemiddelde van de zeven dagen ervoor.
  const startDay = dayKey(start), endDay = dayKey(end);
  const spikes = (rows, min, make) => rows.forEach((row, i) => {
    if (row.day < startDay || row.day > endDay || i < 7) return;
    const base = rows.slice(i - 7, i).reduce((sum, r) => sum + r.n, 0) / 7;
    if (row.n >= min && row.n >= RULES.spikeFactor * Math.max(base, 1)) make(row, base);
  });
  spikes(chatFailures, RULES.chatSpikeMin, (row, base) => add('chat-piek', row.n >= RULES.spikeFactor * 3 * Math.max(base, 1) ? 'waarschuwing' : 'let op', {
    first: `${row.day}T00:00:00.000Z`, last: `${row.day}T23:59:59.000Z`, day: row.day, count: row.n, addresses: row.u || 0, address: '', place: '',
    why: `${num(row.n)} mislukte aanmeldingen op de chat${row.u ? ` vanaf ongeveer ${num(row.u)} adressen` : ''}, tegen gemiddeld ${num(Math.round(base))} per dag in de week ervoor.`,
    advice: 'Bekijk op de kaart van de pagina Beveiliging waar ze vandaan komen. Overweeg een limiet op aanmeldpogingen bij de proxy of je identiteitsprovider.',
  }));
  const filterDays = new Map();
  for (const entry of errors) {
    if (!FILTER_CODES.includes(entry.code)) continue;
    const at = time(entry); if (!Number.isFinite(at)) continue;
    const key = dayKey(at); filterDays.set(key, (filterDays.get(key) || 0) + 1);
  }
  if (filterDays.size) {
    const first = [...filterDays.keys()].sort()[0];
    const rows = [];
    for (let day = first < dayKey(start - 7 * DAY) ? first : dayKey(start - 7 * DAY); day <= endDay; day = new Date(Date.parse(`${day}T12:00:00Z`) + DAY).toISOString().slice(0, 10)) rows.push({ day, n: filterDays.get(day) || 0 });
    spikes(rows, RULES.filterSpikeMin, (row, base) => add('filter-piek', 'let op', {
      first: `${row.day}T00:00:00.000Z`, last: `${row.day}T23:59:59.000Z`, day: row.day, count: row.n, addresses: 0, address: '', place: '',
      why: `Het filter van de AI-aanbieder hield ${plural(row.n, 'tekst', 'teksten')} tegen of het model weigerde, tegen gemiddeld ${num(Math.round(base * 10) / 10)} per dag in de week ervoor. Dat kan wijzen op pogingen om het model te misleiden (prompt-injectie), maar ook op gewone teksten over een gevoelig onderwerp.`,
      advice: 'De inhoud is niet bewaard. Kijk bij Foutmeldingen in welke app het gebeurde, en vraag de gebruikers van die app of er iets bijzonders was.',
    }));
  }

  const rank = { ernstig: 0, waarschuwing: 1, 'let op': 2 };
  findings.sort((a, b) => rank[a.severity] - rank[b.severity] || b.last.localeCompare(a.last));
  const counts = { ernstig: 0, waarschuwing: 0, 'let op': 0 };
  for (const finding of findings) counts[finding.severity] += 1;
  return { findings, counts };
}

/** Aantal vondsten per dag (op de laatste dag van elke vondst), voor de tijdlijn. */
function findingsPerDay(findings, dayKeys) {
  const index = new Map(dayKeys.map((day, i) => [day, i]));
  const out = dayKeys.map(() => ({ ernstig: 0, waarschuwing: 0, 'let op': 0 }));
  for (const finding of findings) {
    const i = index.get(finding.day || dayKey(Date.parse(finding.last)));
    if (i !== undefined) out[i][finding.severity] += 1;
  }
  return out;
}

module.exports = { detectAttacks, findingsPerDay, KINDS, LIMITS, RULES, FILTER_CODES, distanceKm };
