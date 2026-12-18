# Beveiliging in GovChat Admin

De pagina **Beveiliging** in GovChat Admin (onder *Toegang en controle*) laat zien wie er aanmeldt en vanaf waar, of de instellingen veilig staan, welke gevoelige wijzigingen er zijn gedaan en wie er nu is aangemeld. Je kunt er ook instellen vanaf welke netwerken het beheerpaneel bereikbaar is.

Alles op de pagina komt uit het [wijzigingslogboek](wijzigingslogboek.md) en de instellingen van de server. Er komen geen gespreksinhoud, prompts of wachtwoorden in.

![De pagina Beveiliging in GovChat Admin](img/beveiliging-beheer.png)

## Wat de pagina toont

- **Kerncijfers.** Mislukte aanmeldingen van het laatste etmaal en de laatste week, geslaagde aanmeldingen, het aantal actieve sessies en het aantal punten uit de controle.
- **Controle van de instellingen.** Per onderdeel wat het paneel ziet en wat je kunt doen als het beter kan:
  - aanmelden met persoonlijke accounts of met het gedeelde wachtwoord, en de lengte van dat wachtwoord;
  - of het paneel via HTTPS wordt geopend;
  - of het paneel het echte adres van de bezoeker ziet (zie [Het echte adres achter de proxy](#het-echte-adres-achter-de-proxy));
  - of het paneel tot vaste netwerken is beperkt;
  - de [interne tokens](interne-tokens.md): ingesteld, minstens 32 tekens en elk met een eigen waarde;
  - de sleutel voor de [metrics](monitoring.md), als die aanstaan;
  - de [back-up](back-up-en-herstel.md): recent en versleuteld;
  - de plaatsdatabase en de bezoekregels, als de kaart aanstaat.
- **Kaart van aanmeldingen en bezoek.** Zie [De kaart](#de-kaart).
- **Aanmeldingen op het beheerpaneel.** Mislukte aanmeldingen per uur over het laatste etmaal, nieuwe adressen (een geslaagde aanmelding vanaf een adres dat de 90 dagen ervoor niet voorkwam), de adressen met de meeste mislukte pogingen en de laatste aanmeldingen.
- **Gevoelige wijzigingen.** Wijzigingen van de laatste 30 dagen aan de masterprompt, de modelkeuze, de hulpmiddelen, de apps en de toegang daartoe, de beheerders en rollen, de beveiligingsinstellingen en de metrics, en afgemelde sessies. Alle andere wijzigingen staan in het wijzigingslogboek.
- **Actieve sessies.** Iedereen die nu is aangemeld, met de rol, wanneer de sessie begon, wanneer die het laatst actief was en vanaf welk adres. Met **Afmelden** beëindig je een sessie direct; dat komt als *sessie beëindigd* in het logboek. Gebruik dit als je denkt dat een sessie is overgenomen, of als iemand de organisatie verlaat.

Iedere rol die het logboek mag zien, ziet deze pagina. Instellingen opslaan en sessies afmelden kan alleen met de rol *Volledig beheer* (zie [Beheerders en rollen](beheerders-en-rollen.md)).

## Het echte adres achter de proxy

Het beheerpaneel staat bijna altijd achter een proxy: de nginx van GovChat-NL, de ingang van je organisatie, of beide. Zonder verdere instelling ziet het paneel alleen het adres van die proxy. Het wijzigingslogboek toont dan voor iedereen hetzelfde adres, en de limiet op aanmeldpogingen telt alle beheerders samen.

Zet daarom in `GOVCHAT_ADMIN_TRUSTED_PROXIES` de adressen of netwerken van de proxy's die vóór het paneel staan. Het paneel neemt dan het adres uit de kop `X-Forwarded-For` over, maar alleen als het verzoek van zo'n proxy komt. Een bezoeker kan zijn adres zo niet vervalsen.

```
# De standaard nginx en een ingang op dezelfde server (Docker-netwerk en localhost):
GOVCHAT_ADMIN_TRUSTED_PROXIES=uniquelocal,loopback
# Of precies het adres van de ingang:
GOVCHAT_ADMIN_TRUSTED_PROXIES=10.20.30.40
```

Je mag adressen, netwerken (`192.0.2.0/24`) en de namen `loopback`, `linklocal` en `uniquelocal` gebruiken. Gebruik `uniquelocal` alleen als niemand van buiten het paneel rechtstreeks kan bereiken, alleen via de proxy. Het paneel luistert in de standaardinstallatie alleen op `127.0.0.1`, en dan is dat zo.

Deze waarde staat alleen in `.env`, niet op de pagina: een verkeerde waarde zou bezoekers hun adres laten kiezen. Herstart GovChat Admin na een wijziging.

## Mogelijke aanvallen

Het paneel zoekt in de gegevens die het al heeft naar patronen die op een aanval kunnen wijzen. Je ziet ze in het blok *Mogelijke aanvallen* op het [dashboard](dashboard.md), als stip op de tijdlijn en als signaal op [Signalering](signalering.md#signalen). Elke vondst heeft een ernst, een uitleg waarom het paneel hem herkent en een advies. Het is een aanwijzing, geen bewijs: **het paneel blokkeert zelf niets**. Jij beslist of je een adres blokkeert in de firewall of de proxy.

![Het blok Mogelijke aanvallen op het dashboard, met verzonnen gegevens](img/dashboard-aanvallen.png)

| Patroon | Herkend aan | Ernst |
|---|---|---|
| Wachtwoord raden (brute force) | Vanaf één adres in een uur zoveel mislukte aanmeldingen als de grens van Signalering (`GOVCHAT_ALERT_FAILED_LOGINS_PER_HOUR`, standaard 20; staat die uit, dan 10) | Waarschuwing, ernstig bij vijf keer de grens |
| Aanmelding gelukt na een reeks mislukte pogingen | Een geslaagde aanmelding vanaf een adres met minstens 3 mislukte pogingen in het uur ervoor | Waarschuwing, ernstig als dat adres ook wachtwoorden raadde |
| Verspreid wachtwoorden proberen (password spraying) | Mislukte aanmeldingen vanaf minstens 5 verschillende adressen binnen een uur, elk onder de grens | Waarschuwing, ernstig bij 20 adressen of meer |
| Veel verschillende accounts vanaf één adres (credential stuffing) | Minstens 3 verschillende accounts met een mislukte aanmelding vanaf één adres; alleen zichtbaar bij aanmelden via de identiteitsprovider | Waarschuwing |
| Verkenning van buiten de toegestane netwerken | Minstens 5 geweigerde verzoeken in een uur, of op 5 verschillende adressen van het paneel, vanaf één adres | Let op |
| Onmogelijke reis | Dezelfde beheerder meldt aan vanuit twee plaatsen die meer dan 500 km uit elkaar liggen, sneller dan 900 km per uur | Waarschuwing |
| Aanmelding uit een nieuw land | Een beheerder meldt voor het eerst aan vanuit een ander land | Let op |
| Piek in mislukte aanmeldingen op de chat | Op een dag minstens 20 en minstens drie keer het gemiddelde van de week ervoor (alleen als de kaart aan staat) | Let op, waarschuwing bij negen keer het gemiddelde |
| Piek in teksten die het filter tegenhield | Op een dag minstens 5 keer `CONTENT_FILTERED` of `MODEL_REFUSED`, en minstens drie keer het gemiddelde van de week ervoor | Let op |

Het gedeelde wachtwoord is geen persoon. Voor aanmeldingen daarmee zoekt het paneel daarom niet naar onmogelijke reizen of nieuwe landen.

Een vondst over het beheerpaneel noemt het adres, net als de lijst met mislukte aanmeldingen op deze pagina. Een vondst over de chat noemt nooit een adres: daarvoor bewaart het paneel alleen tellingen per dag en plaats.

### Wat het paneel niet betrouwbaar kan herkennen

- **IP-spoofing.** Een aanmelding loopt over TCP; met een vervalst adres komt de verbinding niet tot stand. Wat wel kan, is een vervalste `X-Forwarded-For`-kop. Daartegen helpt de controle *Echte adres van de bezoeker*: het paneel neemt het adres alleen over van proxy's die je vertrouwt (zie [Het echte adres achter de proxy](#het-echte-adres-achter-de-proxy)).
- **VPN, Tor en botnets.** Het paneel ziet het adres waar het verkeer vandaan komt. Achter een VPN of Tor is dat niet de echte plaats, en een botnet gebruikt duizenden gewone adressen. Een onmogelijke reis kan dus ook een collega met een VPN zijn.
- **Prompt-injectie.** Gesprekken en teksten worden niet bewaard. Het paneel ziet alleen dat het filter van de aanbieder iets tegenhield, niet wat er werd gevraagd.
- **Misbruik met een geldig account.** Wie met een echt account en wachtwoord aanmeldt, valt niet op door mislukte pogingen. Gebruik tweestapsverificatie bij je identiteitsprovider.
- **Aanvallen op de chat per adres.** Voor de chat zijn alleen pieken te zien.

De grenzen zijn vast, behalve die voor wachtwoord raden. Zo blijft er één knop voor mislukte aanmeldingen per uur.

## Netwerken die het paneel mogen bereiken

Onder **Instellingen** op de pagina (of met `GOVCHAT_ADMIN_ALLOWED_NETWORKS`) beperk je het beheerpaneel tot vaste netwerken, bijvoorbeeld het kantoornetwerk en de VPN:

```
GOVCHAT_ADMIN_ALLOWED_NETWORKS=192.0.2.0/24,198.51.100.10,2001:db8::/32
```

- Leeg betekent: vanaf elk netwerk dat de proxy doorlaat.
- Een nieuwe lijst geldt direct, ook voor wie al is aangemeld. Een sessie van buiten de lijst werkt niet meer; aanmelden van buiten de lijst wordt geweigerd en komt als *toegang geweigerd* in het logboek.
- Het paneel weigert een lijst waar je eigen adres niet in staat, zodat je jezelf niet buitensluit.
- Dit werkt alleen goed als het paneel het echte adres ziet (zie hierboven).
- Sluit je jezelf toch buiten, bijvoorbeeld omdat je adres verandert, verwijder dan op de server het bestand `${GOVCHAT_DATA_ROOT}/overlay/data/private/security-settings.json` of zet het goede netwerk in `GOVCHAT_ADMIN_ALLOWED_NETWORKS` en verwijder in dat bestand de regel `allowedNetworks`. Dan geldt de waarde uit `.env` weer.

Beperk het paneel bij voorkeur ook in de proxy of firewall van je organisatie. Deze instelling is een extra laag, geen vervanging.

## De kaart

De kaart toont per plaats hoe vaak er is aangemeld en bezocht. Er zijn vijf lagen:

| Laag | Bron |
| --- | --- |
| Mislukt op beheerpaneel | Mislukte aanmeldingen en *toegang geweigerd* uit het logboek |
| Aangemeld op beheerpaneel | Geslaagde aanmeldingen uit het logboek |
| Mislukt in de chat | Mislukte aanmeldingen in de chat (bezoekregels van nginx) |
| Aangemeld in de chat | Geslaagde aanmeldingen in de chat, ook via de identiteitsprovider (bezoekregels) |
| Bezoek | Paginabezoek aan de chat en de apps (bezoekregels) |

![Kaart met mislukte aanmeldingen per plaats](img/beveiliging-kaart.png)

Je kiest het gebied (Nederland, Europa of de wereld), de periode (24 uur tot 90 dagen) en de lagen. Onder de kaart staat dezelfde informatie als tabel.

De kaart staat standaard uit. Zet hem aan onder **Instellingen** op de pagina, of met `GOVCHAT_SECURITY_MAP_ENABLED=true`.

### Privacy

Een IP-adres is een persoonsgegeven. Daarom werkt de kaart zo:

- Het paneel zoekt de plaats op in een database **op de eigen server**. Er gaan geen adressen naar een externe dienst, en de pagina laadt geen kaarttegels van buiten.
- Na het opzoeken wordt het adres weggegooid. Op schijf staan alleen tellingen per dag, laag en plaats, in `private/security-geo.json`.
- Om verschillende adressen te tellen houdt het paneel per dag een versleutelde vingerafdruk in het geheugen bij, met een sleutel die elke dag nieuw is en nooit wordt opgeslagen. Na middernacht of een herstart is die weg.
- Een plaats met minder verschillende adressen dan de **minimale groepsgrootte** (standaard 5) tonen we niet als plaats. We tellen die op bij het land, met een stippellijn in het midden van het land. Zo zie je wel een aanmelding uit een onverwacht land, maar niet in welke woonplaats een medewerker zat.
- Mislukte aanmeldingen op het beheerpaneel tonen we standaard wel per plaats: die komen vrijwel altijd van aanvallers. Zet dat uit met *Plaats van mislukte aanmeldingen op het beheerpaneel altijd tonen* als ook daar de groepsgrootte moet gelden.
- Tellingen ouder dan de bewaartermijn (standaard 90 dagen) worden verwijderd.
- Adressen van interne netwerken krijgen geen plaats; die staan als aantal onder de kaart.

Het wijzigingslogboek bewaart zoals altijd het adres bij een aanmelding op het beheerpaneel. Bezoekers van de chat komen niet in het logboek.

Neem de kaart op in de verwerkingsregistratie en de DPIA van je organisatie voordat je de bezoekregels aanzet.

### De plaatsdatabase

Het paneel leest een database in het MMDB-formaat uit `${GOVCHAT_DATA_ROOT}/overlay/geoip/plaatsen.mmdb`. Haal die op met:

```
./scripts/plaatsdatabase-bijwerken.sh
```

Standaard is dat de gratis *IP to City Lite* van [DB-IP](https://db-ip.com) (licentie CC BY 4.0). Wil je een andere bron, zoals GeoLite2 City van MaxMind met een eigen licentiesleutel, zet dan de downloadlink in `GOVCHAT_GEOIP_URL` voordat je het script draait. Draai het script eens per maand, bijvoorbeeld vanuit cron; het paneel leest een nieuw bestand binnen tien minuten vanzelf. De controle op de pagina waarschuwt als de database ouder is dan twee maanden.

Draai je GovChat Admin buiten Docker Compose, geef dan het pad op met `GOVCHAT_GEOIP_DB`.

### Bezoek en aanmeldingen in de chat

Voor de lagen van de chat stuurt nginx per paginabezoek en per aanmelding één korte regel naar GovChat Admin, via syslog over UDP op het interne Docker-netwerk. De regel bevat alleen het adres, de soort (bezoek, aanmelding of aanmelding via de identiteitsprovider) en de uitkomst. Geen pad, geen tijdstip, geen browsergegevens. Het paneel zet de regel direct om in een telling en vergeet hem.

Zet aan in `.env`:

```
GOVCHAT_VISIT_LOG_ENABLED=true     # nginx stuurt
GOVCHAT_VISIT_LOG_PORT=5514        # GovChat Admin luistert
```

en herstart de proxy en GovChat Admin. Let op:

- GovChat Admin moet draaien voordat de proxy start; anders start nginx niet, omdat het de naam `govchat-overlay-admin` niet kan vinden. Een andere bestemming geef je op met `GOVCHAT_VISIT_LOG_TARGET` (`host:poort`).
- Het paneel accepteert alleen regels van interne adressen.
- nginx ziet het echte adres van de bezoeker alleen als de ingang ervoor in `nginx/trusted-proxies.conf` staat (zie [Beveiliging van nginx](nginx-security.md)). Anders komt alles als *intern netwerk* binnen.
- Meldt de chat aan via de identiteitsprovider (zoals Entra ID), dan gebeuren mislukte pogingen bij die provider. Die ziet GovChat-NL niet; bekijk ze in de aanmeldlogboeken van de provider.

## Instellingen

| Instelling op de pagina | Omgevingsvariabele | Standaard |
| --- | --- | --- |
| Beveiligingsoverzicht tonen | `GOVCHAT_SECURITY_OVERVIEW_ENABLED` | `true` |
| Kaart van aanmeldingen en bezoek bijhouden | `GOVCHAT_SECURITY_MAP_ENABLED` | `false` |
| Minimale groepsgrootte op de kaart | `GOVCHAT_SECURITY_MAP_MIN_GROUP` | `5` |
| Plaats van mislukte aanmeldingen op het beheerpaneel altijd tonen | `GOVCHAT_SECURITY_MAP_ADMIN_FAILURE_CITIES` | `true` |
| Bewaartermijn van de tellingen (dagen) | `GOVCHAT_SECURITY_MAP_RETENTION_DAYS` | `90` |
| Beheerpaneel alleen bereikbaar vanaf deze netwerken | `GOVCHAT_ADMIN_ALLOWED_NETWORKS` | leeg |

Wat je op de pagina opslaat, gaat voor de waarde uit `.env` en werkt direct. Met **Terug naar de serverinstellingen** geldt `.env` weer.

Alleen in `.env`, met een herstart:

| Variabele | Betekenis |
| --- | --- |
| `GOVCHAT_ADMIN_TRUSTED_PROXIES` | Proxy's waarvan het paneel het echte adres overneemt. Leeg: geen. |
| `GOVCHAT_VISIT_LOG_PORT` | UDP-poort waarop GovChat Admin bezoekregels ontvangt. Leeg: niet luisteren. |
| `GOVCHAT_VISIT_LOG_ENABLED` | `true`: nginx stuurt bezoekregels. |
| `GOVCHAT_VISIT_LOG_TARGET` | Bestemming van de bezoekregels, standaard `govchat-overlay-admin:5514`. |
| `GOVCHAT_GEOIP_URL` | Eigen downloadlink voor `scripts/plaatsdatabase-bijwerken.sh`. |
| `GOVCHAT_GEOIP_DB` | Pad naar de plaatsdatabase buiten Docker Compose. |

## Kaartcontouren

De landcontouren komen uit Natural Earth (publiek domein). Ze staan al geprojecteerd en vereenvoudigd in `services/admin-overlay/admin/views/admin-assets/wereldkaart.json`. Pas dat bestand niet met de hand aan; maak het opnieuw met `scripts/wereldkaart-genereren.js` (de uitleg staat bovenin het script).

## Meldingen

Wil je een melding krijgen bij veel mislukte aanmeldingen, een aanmelding vanuit een nieuw land of een gevoelige wijziging, of het wijzigingslogboek naar de SIEM van je organisatie sturen? Dat stel je in op de pagina [Signalering](signalering.md).
