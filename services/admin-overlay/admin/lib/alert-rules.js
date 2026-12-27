'use strict';
// Welke gebeurtenissen en signalen een melding geven. Gebeurtenissen uit het
// wijzigingslogboek komen direct binnen; de overige signalen (fouten, filter,
// kosten, sleutels, back-up) worden elke paar minuten berekend.
const { sensitiveLabel } = require('./security-overview');

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const IMPORTANT = ['/api/admin/accounts', '/api/admin/security', '/api/admin/app-access', '/api/admin/alerts'];
const time = entry => Date.parse(entry?.at || '');

function createAlertRules({ alerts, settings, audit, geoLookup = null, now = () => Date.now(), logger = console }) {
  const fire = (input) => alerts.raise(input).catch(error => logger.error?.(`[meldingen] ${error.message}`));

  function countryOf(ip) {
    if (!geoLookup || !ip) return null;
    const place = geoLookup.lookup(ip);
    return place.kind === 'plaats' && place.countryCode ? { code: place.countryCode, name: place.country || place.countryCode, city: place.city || '' } : null;
  }

  function onAudit(entry) {
    const values = settings.values();
    const at = now();
    if (entry.event === 'mislukte aanmelding' && values.failedLoginsPerHour) {
      const count = audit.all().filter(item => item.event === 'mislukte aanmelding' && time(item) >= at - HOUR).length;
      if (count >= values.failedLoginsPerHour) {
        fire({ rule: 'aanmelden-mislukt', severity: count >= values.failedLoginsPerHour * 5 ? 'ernstig' : 'waarschuwing', title: `${count} mislukte aanmeldingen op het beheerpaneel in een uur`, text: `De grens is ${values.failedLoginsPerHour} per uur. Laatste poging vanaf ${entry.ip || 'onbekend adres'}. Kijk op de pagina Beveiliging welke adressen het zijn en overweeg het paneel af te schermen tot vaste netwerken.` });
      }
      return;
    }
    if (entry.event === 'toegang geweigerd' && values.sensitiveChanges) {
      fire({ rule: 'toegang-geweigerd', key: entry.ip || '', severity: 'waarschuwing', title: 'Toegang tot het beheerpaneel geweigerd', text: `Een aanmelding of sessie vanaf ${entry.ip || 'een onbekend adres'} viel buiten de toegestane netwerken${entry.actor ? ` (beheerder ${entry.actor})` : ''}.` });
      return;
    }
    if (entry.event === 'aanmelding' && values.newCountryLogin) {
      const country = countryOf(entry.ip);
      if (!country) return;
      const earlier = audit.all().filter(item => item.event === 'aanmelding' && item !== entry && item.at !== entry.at && time(item) >= at - 90 * DAY && time(item) < at);
      if (!earlier.length) return; // eerste aanmelding na installatie: niets om mee te vergelijken
      const seen = new Set(earlier.map(item => countryOf(item.ip)?.code).filter(Boolean));
      if (seen.has(country.code)) return;
      fire({ rule: 'nieuw-land', key: country.code, severity: 'waarschuwing', title: `Aanmelding op het beheerpaneel vanuit ${country.name}`, text: `${entry.actor || 'Een beheerder'} meldde aan vanuit ${country.city ? `${country.city}, ` : ''}${country.name}. De 90 dagen ervoor meldde niemand aan vanuit dit land. Was dit verwacht? Zo niet: beëindig de sessie op de pagina Beveiliging en vervang het wachtwoord.` });
      return;
    }
    if (entry.event === 'sessie beëindigd' && values.sensitiveChanges) {
      fire({ rule: 'sessie-beeindigd', key: entry.at, severity: 'info', title: 'Sessie op het beheerpaneel beëindigd', text: `${entry.actor || 'Een beheerder'} beëindigde een andere sessie${entry.detail ? ` (${entry.detail})` : ''}.` });
      return;
    }
    if (entry.event === 'wijziging' && values.sensitiveChanges && entry.status && entry.status < 400) {
      if (entry.route === '/api/admin/alerts/test') return;
      const label = sensitiveLabel(entry.route);
      if (!label) return;
      const important = IMPORTANT.some(prefix => entry.route === prefix || entry.route.startsWith(prefix + '/'));
      fire({ rule: 'gevoelige-wijziging', key: `${entry.route}|${entry.actor}`, severity: important ? 'waarschuwing' : 'info', title: `Gewijzigd: ${label}`, text: `${entry.actor || 'Een beheerder'} wijzigde ${label.toLowerCase()} (${entry.method} ${entry.route}). Details staan in het wijzigingslogboek.` });
    }
  }

  /** Signalen die periodiek worden berekend. */
  function onSignals(signals) {
    const day = new Date(now()).toISOString().slice(0, 10);
    for (const signal of signals) {
      if (!['waarschuwing', 'ernstig'].includes(signal.state) && !(signal.id === 'budget' && signal.state === 'info')) continue;
      if (signal.id === 'fouten') fire({ rule: 'fouten', severity: signal.state, title: `${signal.value} fouten in het afgelopen uur`, text: `${signal.detail} Meeste fouten: ${(signal.parts || []).slice(0, 3).map(part => `${part.label} (${part.count})`).join(', ') || 'onbekend'}. Zie Foutmeldingen in GovChat Admin.` });
      else if (signal.id === 'filter') fire({ rule: 'filter', severity: signal.state, title: `${signal.value} keer tegengehouden door het filter van de AI-aanbieder`, text: `${signal.detail} Per app: ${(signal.parts || []).map(part => `${part.label} (${part.count})`).join(', ') || 'onbekend'}.` });
      else if (signal.id === 'kosten') fire({ rule: 'kosten', key: signal.date, once: true, severity: signal.state, title: `Kostenpiek: ${signal.ratio}× het gemiddelde`, text: signal.detail });
      else if (signal.id === 'sleutels') fire({ rule: 'sleutels', key: day, once: true, severity: signal.state, title: 'Sleutels verlopen of zijn te oud', text: signal.detail });
      else if (signal.id === 'budget') fire({ rule: 'budget', key: `${signal.month}|${signal.state}`, once: true, severity: signal.state === 'info' ? 'info' : signal.state, title: signal.state === 'ernstig' ? 'Het maandbudget voor de taalmodellen is op' : 'Het maandbudget voor de taalmodellen wordt waarschijnlijk overschreden', text: signal.detail });
      else if (signal.id === 'limieten') fire({ rule: 'limieten', key: `${signal.month}|${(signal.items || []).join(',')}`, once: true, severity: signal.state, title: signal.state === 'ernstig' ? 'Een groep heeft zijn maandlimiet bereikt' : 'Een groep nadert zijn maandlimiet', text: `${signal.detail} Zie Limieten in GovChat Admin.` });
      else if (signal.id === 'traag') fire({ rule: 'traag', key: `${day}|${(signal.items || []).join(',')}`, once: true, severity: signal.state, title: 'Een model is trager dan normaal', text: signal.detail });
      else if (signal.id === 'apps') fire({ rule: 'apps', key: day, once: true, severity: signal.state, title: 'Veel mislukte taken in een app', text: signal.detail });
      else if (signal.id === 'hulpmiddelen') fire({ rule: 'hulpmiddelen', key: day, once: true, severity: signal.state, title: 'Veel mislukte aanroepen van een hulpmiddel', text: signal.detail });
      else if (signal.id === 'aanvallen') fire({ rule: 'aanvallen', key: (signal.items || []).join(','), once: true, severity: signal.state, title: signal.state === 'ernstig' ? 'Mogelijke aanval: aanmelding gelukt na raden of ernstig patroon' : 'Mogelijke aanval op GovChat-NL', text: `${signal.detail} Zie het blok Mogelijke aanvallen op het dashboard in GovChat Admin.` });
      else if (signal.id === 'backup') fire({ rule: 'backup', key: day, once: true, severity: signal.state, title: 'De back-up is niet recent', text: signal.detail });
    }
  }
  return { onAudit, onSignals };
}

module.exports = { createAlertRules };
