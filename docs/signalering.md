# Signalering

De pagina **Signalering** in GovChat Admin (groep *Toegang en controle*) laat zien wat aandacht vraagt, en stuurt daar desgewenst een melding over. Je ziet er:

- **Signalen**: mislukte aanmeldingen op het beheerpaneel, geweigerde toegang van buiten de toegestane netwerken, fouten met een referentiecode, teksten die het filter van de AI-aanbieder tegenhield, mislukte taken in de apps, kostenpieken, de leeftijd van sleutels en de back-up.
- **Sleutels en tokens**: hoe lang elke sleutel van het beheerpaneel al ongewijzigd is, en wanneer een sleutel bij de aanbieder verloopt.
- **Meldkanalen**: mail, webhook en SIEM, met een knop voor een testmelding.
- **Geschiedenis**: de nieuwste meldingen, ook die niet zijn verstuurd.

Alles op deze pagina zijn aantallen. Er staat geen gespreksinhoud op, en geen namen of adressen van gebruikers van de chat. Alleen volledige beheerders zien de pagina en kunnen er iets wijzigen (zie [beheerders en rollen](beheerders-en-rollen.md)).

![De pagina Signalering met signalen, sleutels en meldkanalen](img/signalering.png)

## Signalen

Het paneel berekent de signalen elke vijf minuten. Gebeurtenissen uit het [wijzigingslogboek](wijzigingslogboek.md) (zoals een mislukte aanmelding) komen direct binnen. Elk signaal staat op *In orde*, *Ter info*, *Let op*, *Ernstig*, *Onbekend* of *Uit*. *Ernstig* betekent dat een grens vijf keer is overschreden, of dat een sleutel is verlopen.

| Signaal | Bron | Grens (standaard) |
|---|---|---|
| Mislukte aanmeldingen op het beheerpaneel | Wijzigingslogboek | 20 per uur |
| Aanmelding vanuit een nieuw land | Wijzigingslogboek en de plaatsdatabase van [Beveiliging](beveiliging.md) | Elk land waar de 90 dagen ervoor niemand vandaan aanmeldde |
| Toegang geweigerd | Wijzigingslogboek | Elke poging van buiten de toegestane netwerken |
| Gevoelige wijzigingen | Wijzigingslogboek | Elke wijziging aan beheerders, toegang, beveiliging, signalering of de assistent |
| Fouten met een referentiecode | [Foutregister](referentiecodes.md) | 50 per uur |
| Tegengehouden door het filter van de AI-aanbieder | Foutregister (codes `CONTENT_FILTERED` en `MODEL_REFUSED`) | 10 per 24 uur |
| Mislukte taken in de apps | Foutregister | Alleen ter info |
| Kostenpiek | Kosten uit LiteLLM (zie [inzicht in gebruik](inzicht-gebruik.md)) | Gisteren 3 keer het gemiddelde van de 14 dagen daarvoor, en minstens 1 dollar |
| Sleutels | Zie hieronder | Ouder dan 365 dagen, of 30 dagen voor de vervaldatum |
| Back-up | Statusbestand van de [back-up](back-up-en-herstel.md) | Ouder dan twee dagen |
| Maandbudget | [Inzicht → Gebruik](inzicht-gebruik.md) | Verwachte kosten boven het budget (info vanaf 80%) |
| Limieten per groep | [Limieten](limieten.md) | Een groep heeft 80% van zijn maandlimiet gebruikt (*Let op*) of de limiet bereikt (*Ernstig*). Alleen als limieten aan staan |
| Responstijd van de modellen | Inzicht → Gebruik | Mediaan deze week 150% van de vier weken ervoor |
| Mislukte taken per app | Inzicht → Gebruik | 20% of meer van minstens 10 taken in 7 dagen |
| Mislukte aanroepen per hulpmiddel | Inzicht → Gebruik (hulpmiddelen van de assistent) | 20% of meer van minstens 10 aanroepen in 7 dagen |
| Mogelijke aanvallen | [Beveiliging](beveiliging.md#mogelijke-aanvallen): wijzigingslogboek, tellingen van de kaart en het foutregister, laatste 24 uur | Elke vondst met ernst *waarschuwing* of *ernstig*; één melding per vondst |

Een grens op 0 zet dat signaal uit.

### Wat het filtersignaal wel en niet ziet

Het signaal *tegengehouden door het filter* telt teksten in de apps (zoals de Vertaler en de Versimpelaar) waarbij het inhoudsfilter van de aanbieder ingreep of het model weigerde. Een plotselinge stijging kan wijzen op misbruik, of op pogingen om het model te misleiden (*prompt injection*, *jailbreak*).

Het signaal ziet niet wat er in de chat zelf gebeurt: daar ziet het beheerpaneel geen inhoud en geen weigeringen. GovChat-NL heeft ook geen eigen filter voor prompt injection. Wil je dat, dan stel je het in bij de aanbieder of in LiteLLM.

### Kosten

Het kostensignaal heeft de sleutel `GOVCHAT_USAGE_LITELLM_KEY` nodig (zie [inzicht in gebruik](inzicht-gebruik.md)). Zonder die sleutel staat het signaal op *Onbekend*. Het paneel haalt de kosten hooguit eens per kwartier op. Een kostenpiek geeft per dag maar één melding.

## Sleutels en tokens

Het paneel controleert de sleutels die het zelf krijgt, zoals `LITELLM_API_KEY`, `CRAWLER_INTERNAL_TOKEN`, `ADMIN_PASSWORD` en de sleutels van de apps. Per sleutel bewaart het alleen een korte vingerafdruk (een HMAC met een willekeurige waarde van deze installatie) en de datum waarop het die vingerafdruk voor het eerst zag. De sleutel zelf komt nooit op schijf, in het logboek of op het scherm.

Daardoor telt de leeftijd vanaf het moment dat het paneel de sleutel voor het eerst zag, niet vanaf het moment dat hij bij de aanbieder is gemaakt. Na het bijwerken naar deze versie beginnen alle sleutels dus op 0 dagen. Vervang je een sleutel, dan begint zijn leeftijd opnieuw.

Verloopt een sleutel bij de aanbieder op een vaste datum (zoals een sleutel van Azure, een clientgeheim bij de identiteitsprovider of een certificaat), vul dan de vervaldatum in onder *Vervaldatums van sleutels*, bijvoorbeeld `AZURE_API_KEY=2027-03-31`. Dat mag ook een naam zijn die het paneel zelf niet kent. Vul alleen de naam en de datum in, nooit de sleutel.

Hoe je een sleutel vervangt, staat in [interne tokens](interne-tokens.md).

## Meldingen

Een signaal dat op *Let op* of *Ernstig* komt, geeft een melding. Elke melding komt in de geschiedenis op de pagina. Staan meldingen aan, en is het niveau hoog genoeg, dan gaat de melding ook per mail en naar de webhook. Hetzelfde signaal geeft binnen de rustperiode (standaard 60 minuten) geen tweede melding.

De niveaus zijn *info* (zoals een gewone gevoelige wijziging of een beëindigde sessie), *waarschuwing* en *ernstig*. Standaard gaan meldingen vanaf *waarschuwing* per mail en webhook. Wijzigingen aan beheerders, toegang, beveiliging en signalering zijn een waarschuwing; andere gevoelige wijzigingen zijn info.

Met **Testmelding versturen** controleer je of de kanalen werken. Een testmelding gaat altijd via alle ingestelde kanalen, ook als meldingen uit staan.

### Mail

Mail gaat via de mailserver van je organisatie. Stel die in met `GOVCHAT_SMTP_HOST`, `GOVCHAT_SMTP_PORT` (standaard 587), `GOVCHAT_SMTP_FROM` en, als de server dat vraagt, `GOVCHAT_SMTP_USER` en `GOVCHAT_SMTP_PASSWORD`. Het paneel gebruikt STARTTLS, of directe TLS met `GOVCHAT_SMTP_SECURE=true` (poort 465). Biedt de server geen versleuteling, dan weigert het paneel te versturen. Alleen voor een interne relay zonder TLS zet je `GOVCHAT_SMTP_ALLOW_PLAIN=true`; aanmelden met een wachtwoord gebeurt dan nooit.

De ontvangers stel je in op de pagina of met `GOVCHAT_ALERT_RECIPIENTS`. Gebruik bij voorkeur een functionele mailbox van het beheerteam of de securityafdeling.

### Webhook

Met `GOVCHAT_ALERT_WEBHOOK_URL` gaat elke melding als JSON naar een webhook. Het bericht heeft een veld `text`, dat Teams (via een workflow), Slack en Mattermost direct tonen, en de losse velden `niveau`, `signaal`, `titel`, `tekst` en `tijd` voor een eigen koppeling. Gebruik een adres met `https://`. Het paneel volgt geen doorverwijzingen.

### SIEM of SOC

Met `GOVCHAT_SIEM_SYSLOG=host:poort` stuurt het paneel elke regel van het wijzigingslogboek en elke melding naar de SIEM van je organisatie, als syslogbericht volgens RFC 5424 met JSON als inhoud (facility *log audit*). `GOVCHAT_SIEM_PROTOCOL` is `udp` (standaard), `tcp` of `tls`. Over TCP en TLS houdt het paneel tot 1000 berichten vast als de verbinding even wegvalt.

Wat er heen gaat, is wat in het wijzigingslogboek staat: tijdstip, gebeurtenis, route, uitkomst, sessiecode, naam van de beheerder en het adres van de beheerder. Geen gespreksinhoud. Leg in je verwerkingsregister vast dat het logboek ook in de SIEM staat, met de bewaartermijn die daar geldt.

Je zet het doorsturen tijdelijk uit op de pagina (*Logboek en meldingen doorsturen naar de SIEM*), zonder de serverinstellingen te wijzigen.

### Waarom het adres alleen in de serverinstellingen staat

De ontvangers en de grenzen stel je in op de pagina. Waar meldingen en het logboek naartoe gaan (webhook, mailserver, SIEM) staat bewust alleen in `.env`. Zo kan niemand die het beheerpaneel overneemt de meldingen of het logboek naar een eigen adres omleiden, en blijft het wachtwoord van de mailserver uit het paneel. Na een wijziging herstart je het paneel.

## Instellingen

| Instelling op de pagina | Omgevingsvariabele | Standaard |
|---|---|---|
| Meldingen versturen | `GOVCHAT_ALERTS_ENABLED` | `false` |
| Ontvangers van de mail | `GOVCHAT_ALERT_RECIPIENTS` | leeg |
| Vanaf welk niveau een melding sturen | `GOVCHAT_ALERT_MIN_SEVERITY` | `waarschuwing` |
| Mislukte aanmeldingen per uur | `GOVCHAT_ALERT_FAILED_LOGINS_PER_HOUR` | `20` |
| Aanmelding vanuit een nieuw land | `GOVCHAT_ALERT_NEW_COUNTRY_LOGIN` | `true` |
| Gevoelige wijzigingen | `GOVCHAT_ALERT_SENSITIVE_CHANGES` | `true` |
| Fouten per uur | `GOVCHAT_ALERT_ERRORS_PER_HOUR` | `50` |
| Tegengehouden door het filter (per 24 uur) | `GOVCHAT_ALERT_FILTER_BLOCKS_PER_DAY` | `10` |
| Kostenpiek: factor boven het gemiddelde | `GOVCHAT_ALERT_COST_FACTOR` | `3` |
| Rustperiode per signaal (minuten) | `GOVCHAT_ALERT_COOLDOWN_MINUTES` | `60` |
| Maximale leeftijd van sleutels (dagen) | `GOVCHAT_SECRET_MAX_AGE_DAYS` | `365` |
| Waarschuwen voor het verlopen (dagen vooraf) | `GOVCHAT_SECRET_EXPIRY_WARN_DAYS` | `30` |
| Vervaldatums van sleutels | `GOVCHAT_SECRET_EXPIRY` | leeg |
| Doorsturen naar de SIEM | `GOVCHAT_SIEM_ENABLED` | `true` |

Alleen in `.env`: `GOVCHAT_ALERT_WEBHOOK_URL`, `GOVCHAT_SMTP_HOST`, `GOVCHAT_SMTP_PORT`, `GOVCHAT_SMTP_SECURE`, `GOVCHAT_SMTP_FROM`, `GOVCHAT_SMTP_USER`, `GOVCHAT_SMTP_PASSWORD`, `GOVCHAT_SMTP_ALLOW_PLAIN`, `GOVCHAT_SIEM_SYSLOG` en `GOVCHAT_SIEM_PROTOCOL`.

Wat je op de pagina opslaat, gaat voor de waarde uit `.env`. Met *Terug naar de serverinstellingen* gelden de waarden uit `.env` weer.

## Wat het paneel bewaart

| Bestand | Inhoud |
|---|---|
| `private/alert-settings.json` | De instellingen die je op de pagina hebt opgeslagen |
| `private/alerts.jsonl` | De nieuwste 1000 meldingen: tijdstip, niveau, titel, tekst en of de melding is aangekomen |
| `private/secret-ages.json` | Per sleutel een vingerafdruk en de datum waarop het paneel hem voor het eerst zag |

Alle drie hebben rechten `0600`. Ze staan in de map met gegevens van GovChat Admin en gaan mee in de [back-up](back-up-en-herstel.md).
