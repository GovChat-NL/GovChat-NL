# Bronnen begrijpen gewone schrijfwijzen (december 2026)

De tools voor openbare bronnen vangen de schrijfwijzen op die medewerkers
gebruiken. Een adres met een huisnummer vindt het pand met precies dat nummer,
ook als de PDOK Locatieserver een ander adres bovenaan zet; bestaat het nummer
niet, dan staat dat in het antwoord. *Artikel 6.7 Awb*, *artikel 5:1 Woo* en
*artikel 6:162 BW* vinden het bedoelde artikel. Bij de AVG en andere Europese
verordeningen zegt de assistent dat ze niet in het Basiswettenbestand staan, in
plaats van een artikel uit de Uitvoeringswet AVG te geven. *APV* vindt de
verordening zelf. Rechtspraak geeft bij meer zoekwoorden ook uitspraken met een
deel van de woorden, en TED filtert bij de bron op de koper. Je hoeft niets te
doen: bouw het beheerpaneel opnieuw zoals bij elke update. Er zijn geen nieuwe
instellingen en de workflows zijn niet gewijzigd. De tools voor PDOK, Erfgoed,
Ruimtelijke plannen en het Omgevingsloket doen bij een adres met huisnummer
soms een tweede verzoek aan `api.pdok.nl`; dat adres stond al open. Per bron
wat kan en wat niet, met voorbeeldvragen:
[docs/bronnen-en-voorbeeldvragen.md](docs/bronnen-en-voorbeeldvragen.md).

# Auto in de modelkiezer (december 2026)

De modelkiezer kan een keuze **Auto** krijgen: GovChat kiest dan per vraag het
lichtste model dat past, met vaste regels op de lengte van de vraag, bijlagen en
signaalwoorden. Auto staat standaard uit; zonder instelling verandert er niets.
Je zet het aan in **GovChat Admin → Assistent en modellen → Auto** of met
`GOVCHAT_MODEL_AUTO_ENABLED`. Er is niets in te vullen op de server. Na de
update het beheerpaneel opnieuw bouwen, de workflows opnieuw importeren (de
orkestrator is gewijzigd) en de bridge en LibreChat opnieuw aanmaken, zodat ze
de route en het model `auto` kennen. Gebruik je een eigen `librechat.yaml`, dan
hoef je daar niets aan te doen: GovChat voegt de keuze zelf toe als Auto aan
staat. Zie [docs/orchestrator-model-choice.md](docs/orchestrator-model-choice.md#auto-per-vraag-het-passende-model).
# Afgesloten routes ook dicht bij een andere schrijfwijze (december 2026)

De proxy sloot interne routes zoals `/govchat-api/internal/` en
`/govchat-api/config/` af op de exacte schrijfwijze, terwijl GovChat Admin een
pad met hoofdletters (`/govchat-api/Config/...`) als hetzelfde pad behandelde.
Zo'n verzoek kwam daardoor toch bij het beheerpaneel aan. De interne routes
vroegen daar nog steeds hun token, maar de configuratie-API was zo zonder
aanmelding te lezen en een uitgezette functionaliteit bleef voor ingelogde
gebruikers bereikbaar. GovChat Admin behandelt paden nu hoofdlettergevoelig en
de proxy weigert de afgesloten routes in elke schrijfwijze. Je hoeft niets te
doen: bouw het beheerpaneel opnieuw zoals bij elke update; de proxy wordt door
de bestaande migratie vernieuwd. Roep je het beheerpaneel met eigen scripts aan,
gebruik dan de paden in kleine letters zoals ze in de documentatie staan. Zie
[docs/nginx-security.md](docs/nginx-security.md).

# Uitwijkmodel voor als een model niet reageert (december 2026)

LiteLLM kan nu uitwijken naar een ander model als een model niet reageert of
een limiet bereikt. Standaard staat dat uit; zonder instelling verandert er
niets. Je kiest het uitwijkmodel per model in **GovChat Admin → Assistent en
modellen → Uitwijkmodel** of met `LITELLM_FALLBACKS`. LiteLLM laadt daarvoor de
callback `litellm/govchat_uitwijkmodel.py` en deelt een map met het
beheerpaneel (`${GOVCHAT_DATA_ROOT}/overlay/uitwijkmodel`); Compose maakt die
map vanzelf aan. Gebruik je een eigen `LITELLM_CONFIG_PATH`, neem dan de regel
met `callbacks` uit `litellm/config.yaml` over. De statuspagina toont wanneer
er is uitgeweken. Lees eerst de afweging voor privacy en contracten in
[docs/uitwijkmodel.md](docs/uitwijkmodel.md).
# Drie openbare registers als hulpmiddel van de assistent (december 2026)

De assistent kan drie openbare registers raadplegen: het Register van
Overheidsorganisaties (adressen en lijsten van overheidsorganisaties), het
Algoritmeregister (geregistreerde algoritmes van overheden) en RDW Open Data
(openbare gegevens bij een kenteken). Ze staan standaard uit. Er is niets om te
doen; een beheerder zet ze aan in GovChat Admin onder **Assistent en modellen**
of met `N8N_ORCHESTRATOR_ENABLE_OVERHEIDSORGANISATIES`,
`N8N_ORCHESTRATOR_ENABLE_ALGORITMEREGISTER` en `N8N_ORCHESTRATOR_ENABLE_RDW`.
De server heeft dan uitgaand verkeer nodig naar `zoekservice.overheid.nl` en
`api.pdok.nl`, `algoritmes.overheid.nl` en `opendata.rdw.nl`. Zie
[docs/overheidsorganisaties.md](docs/overheidsorganisaties.md),
[docs/algoritmeregister.md](docs/algoritmeregister.md) en
[docs/rdw-voertuiggegevens.md](docs/rdw-voertuiggegevens.md).

# Persoonsgegevens verbergen in de chat (december 2026)

De chat kan namen, adressen en nummers in een bericht vervangen door
placeholders zoals `[PERSOON_1]` voordat het naar het taalmodel gaat; de
gebruiker ziet zelf de echte waarden. De functie staat standaard uit en verandert
na een update niets. De beheerder kiest in **GovChat Admin → Anonimiseren** of
met `ANONIMISEREN_CHAT_MASK_ENABLED`, `ANONIMISEREN_CHAT_MASK_DEFAULT_ON` en
`ANONIMISEREN_CHAT_MASK_ALWAYS_ON` tussen uit, de gebruiker kiest, of altijd aan.
Namen herkennen vraagt de detectieservice van Anonimiseren; de app zelf hoeft
niet aan te staan. De detectieservice heeft een nieuw endpoint
`/detect-text`, dus werk die image ook bij. Zie
[docs/persoonsgegevens-verbergen.md](docs/persoonsgegevens-verbergen.md).
# Feedback voorstellen in de chat (december 2026)

De chat kan een kant-en-klare feedback voorstellen als uit het gesprek blijkt
dat een antwoord niet goed ging: de gebruiker verbetert de assistent, stelt
dezelfde vraag opnieuw of reageert geïrriteerd. De gebruiker verzendt de
voorgestelde duim omlaag met toelichting met één klik; zonder klik wordt er
niets verzonden of bewaard. De functie staat standaard uit. Je zet hem aan
onderaan **Inzicht → Waardering** of met `GOVCHAT_FEEDBACK_SUGGESTIONS_ENABLED`.
Zie [docs/feedbacksuggesties.md](docs/feedbacksuggesties.md).

# Archiefwet: pakket voor het archief en verantwoording van vernietiging (december 2026)

GovChat Admin heeft een nieuwe pagina **Archief en bewaartermijnen** onder
Toegang en controle. Daar stel je de bewaartermijnen van gesprekken, uploads,
prompts en gemaakte afbeeldingen in (het paneel gaat nu voor `.env`), en de
gegevens voor de metagegevens van het archief: archiefvormer, selectielijst en
categorie (`GOVCHAT_ARCHIEF_*`). Medewerkers kunnen een gesprek, een
Beleidskompas-casus of een transcriptie downloaden als pakket voor het DMS, met
metagegevens volgens MDTO. De opruimtaak `govchat-retention` schrijft na elke
ronde een regel met aantallen, termijn en grensdatum in
`${GOVCHAT_DATA_ROOT}/archief/vernietiging/`, zonder inhoud; die verantwoording
download je op dezelfde pagina. `librechat-permissions` maakt de nieuwe map
aan; er is niets in te vullen. `make backup` neemt de map mee. Zie
[docs/archief.md](docs/archief.md) en
[docs/compliance/archiefwet.md](docs/compliance/archiefwet.md).
# Lokale en provinciale regelgeving opzoeken (december 2026)

De assistent heeft een nieuw hulpmiddel dat de geldende tekst opzoekt van
verordeningen, beleidsregels en mandaatbesluiten van gemeenten, provincies en
waterschappen, uit de Centrale Voorziening Decentrale Regelgeving van KOOP
(lokaleregelgeving.overheid.nl). Het staat na de update uit. Een beheerder zet
het aan onder **Assistent en modellen** of met
`N8N_ORCHESTRATOR_ENABLE_LOKALE_REGELGEVING`, en vult daar de eigen organisatie
in (`N8N_LOKALE_REGELGEVING_OWN_ORGANISATIONS`). Het hulpmiddel gebruikt
dezelfde openbare adressen als de wettentool. Na de update het beheerpaneel
opnieuw bouwen en de workflows opnieuw importeren. Zie
[docs/lokale-regelgeving.md](docs/lokale-regelgeving.md).

# Healthchecks, begrensde logboeken en geheugengrenzen (december 2026)

Elke dienst die blijft draaien heeft nu een healthcheck, ook LibreChat, de
proxy, Meilisearch, Tika, de RAG-API, beide beheerpanelen en pgAdmin. Diensten
die op een andere wachten, starten pas als die gezond is; de proxy wacht
bijvoorbeeld op een gezonde LibreChat. Alle containers gebruiken dezelfde
logconfiguratie met een vaste grootte en een vast aantal bestanden
(`GOVCHAT_LOG_DRIVER`, `GOVCHAT_LOG_MAX_SIZE`, `GOVCHAT_LOG_MAX_FILES`), zodat
logs de schijf niet meer vullen. Elke dienst heeft een geheugengrens
(`GOVCHAT_MEM_<DIENST>`, `0` = geen grens). De migratie
`20261220-geheugengrenzen` kijkt vóór het starten hoeveel geheugen de draaiende
diensten gebruiken, en zet een ruimere grens in `.env` voor een dienst die al
dicht bij de nieuwe standaard zit, en neemt een geheugengrens uit een eigen
`docker-compose.local.yml` over in `.env`, zodat Compose niet weigert te
starten omdat twee grenzen verschillen. Docker maakt bij deze update alle containers
opnieuw aan, omdat hun logconfiguratie verandert; dat geeft een korte
onderbreking. Zie
[docs/deployment-configuration.md](docs/deployment-configuration.md#gezondheid-logboeken-en-geheugen).

# Nieuwe app Alt-teksten (december 2026)

Er is een app **Alt-teksten** bij gekomen. Medewerkers krijgen daarin per
afbeelding een voorstel voor een alt-tekst, ook voor de afbeeldingen in een
Word-document of PDF, en zetten de goedgekeurde teksten terug in het document.
De app staat uit. Er is niets om te doen: je zet hem aan in GovChat Admin →
Alt-teksten of met `ALT_TEKSTEN_ENABLED=true`, met een model in LiteLLM dat
afbeeldingen kan lezen (`ALT_TEKSTEN_MODEL`). De proxy krijgt de nieuwe pagina
`/alt-teksten/` via de bestaande migratie `20261218-proxyconfig-vernieuwen`.
Zie [docs/alt-teksten.md](docs/alt-teksten.md).

# Zes nieuwe externe koppelingen voor de assistent (december 2026)

De assistent kan nu ook uitspraken van de Rechtspraak, bedrijfsgegevens uit het
KVK Handelsregister, bestemmingsplannen uit de Ruimtelijke Plannen API, weer- en
klimaatgegevens van het KNMI, rijksmonumenten en beschermde gezichten (RCE via
PDOK) en Europese aanbestedingen uit TED opzoeken. Alle zes staan standaard uit;
een beheerder zet ze aan in **Assistent en modellen** of met
`N8N_ORCHESTRATOR_ENABLE_<BRON>`. Op dezelfde pagina staat een nieuwe kaart
**Externe koppelingen** met instellingen per bron en een knop om de verbinding te
testen. Ruimtelijke plannen en KNMI werken alleen met een eigen gratis sleutel in
`.env`; KVK zoekt op naam alleen met een eigen betaalde sleutel. Er is niets om te
doen zolang je ze niet aanzet. Zet je ze aan, sta dan uitgaand verkeer naar de
bron toe. Zie [docs/externe-koppelingen.md](docs/externe-koppelingen.md).
# Vernieuwd dashboard in GovChat Admin (december 2026)

Het **Dashboard** heeft een nieuwe uitstraling, met een licht en een donker thema en bovenaan kerncijfers met het verloop per dag. De blokken tonen de kerncijfers
groot en de details als balken en grafieken in plaats van tabellen. Met
tabbladen bekijk je een voorinstelling zonder iets op te slaan. Aanpassen gebeurt
op het dashboard zelf: per blok kies je de grootte, de volgorde of verwijder je
het, en blokken voeg je met één klik toe. De instellingen voor alle beheerders
staan ingeklapt onderaan. Een periodekiezer met tijdlijn bepaalt over welke dagen fouten, hulpmiddelen en apps gaan, met een vergelijking met de periode ervoor. Met **Presenteren** toon je het dashboard schermvullend.

Nieuw is het blok **Mogelijke aanvallen**: het paneel herkent patronen zoals wachtwoord raden, een geslaagde aanmelding na raden, verspreid wachtwoorden proberen, een onmogelijke reis en pieken in mislukte aanmeldingen, met uitleg en advies. Het blokkeert zelf niets. Een vondst met ernst *waarschuwing* of *ernstig* geeft ook een signaal en een melding. Het blok over plaatsen is nu een **wereldbol** met de plaatsen van de kaart, nooit adressen. Beide staan in de voorinstelling Cybersecurity; *Mogelijke aanvallen* ook in Overzicht.

Opgeslagen indelingen en instellingen blijven werken; er is niets om te doen. Een eigen indeling krijgt de nieuwe blokken niet vanzelf: voeg ze toe met *Aanpassen*. Zie [docs/dashboard.md](docs/dashboard.md) en [docs/beveiliging.md](docs/beveiliging.md#mogelijke-aanvallen).

# Fouten per soort en aanroepen van hulpmiddelen (december 2026)

**Inzicht → Foutmeldingen** toont nu hoeveel fouten er waren per foutcode, over
24 uur, 7 of 30 dagen. **Inzicht → Gebruik** toont per hulpmiddel van de
assistent (wetten, PDOK, CBS, nieuws, grafieken, Office-documenten, datasets,
handleiding en zo verder) hoeveel aanroepen slaagden en mislukten, met de
foutcodes en de duur. Beide staan ook als blok op het dashboard (in de
voorinstellingen Overzicht en Gebruik) en in het maandrapport. Een nieuw signaal
waarschuwt als 20% of meer van de aanroepen van een hulpmiddel mislukt. Het
paneel bewaart alleen tellingen per dag in `private/tool-calls.json`; geen
vragen, antwoorden of gebruikers. Er is niets om te doen; de telling van
aanroepen begint bij deze versie. Een eigen dashboard krijgt de nieuwe blokken
niet vanzelf: voeg ze toe met *Blok toevoegen*.
Zie [docs/referentiecodes.md](docs/referentiecodes.md) en
[docs/inzicht-gebruik.md](docs/inzicht-gebruik.md).

# Proxy krijgt nieuwe pagina's na een update (december 2026)

Na een update kon de proxy (`librechat-proxy`) nog met zijn oude
nginx-configuratie draaien. Compose maakt die container niet opnieuw aan als
alleen `nginx/librechat-overlay.conf` verandert, en nginx leest die configuratie
alleen bij het starten. Een nieuwe pagina zoals `/anonimiseren/` of `/vertaler/`
kwam dan bij LibreChat uit, dat een eigen 404-melding toonde. De proxy legt nu
vast met welke configuratie hij is gestart. De migratie
`20261218-proxyconfig-vernieuwen` vergelijkt dat bij elke update met de
repository en maakt de proxy alleen opnieuw aan als hij verouderd is. Dat geeft
een onderbreking van een paar seconden. De eerste keer na deze versie gebeurt
dat altijd, omdat een draaiende proxy de vingerafdruk nog niet heeft.

# Eigen dashboard en maandrapport in GovChat Admin (december 2026)

GovChat Admin heeft een nieuwe pagina **Dashboard**, direct onder Overzicht.
Elke beheerder met volledig beheer stelt daar een eigen overzicht samen uit
blokken over beveiliging, gebruik en kosten, of kiest een voorinstelling
(Overzicht, Cybersecurity, Gebruik, Kosten). Een beheerder kan een indeling
opslaan als standaard voor iedereen en die vastzetten
(`GOVCHAT_DASHBOARD_PRESET`, `GOVCHAT_DASHBOARD_LOCKED`). Met
`GOVCHAT_DASHBOARD_HOME` opent na het aanmelden het dashboard in plaats van het
overzicht. Vanaf het dashboard maak je een maandrapport dat je als PDF opslaat.
Er is niets om te doen; het overzicht met tegels blijft de startpagina.
Zie [docs/dashboard.md](docs/dashboard.md).

# Meer inzicht in gebruik: apps, responstijd, uploads en budget (december 2026)

**Inzicht → Gebruik** toont nu ook het gebruik van de apps buiten de chat
(Vertaler, Versimpelaar, Anonimiseren, Transcriptie, Office-documenten), de
responstijd per model met een waarschuwing als een model trager wordt, uploads
per week en soort, adoptie, kosten per actieve gebruiker en een maandbudget
(`GOVCHAT_USAGE_TARGET_USERS`, `GOVCHAT_USAGE_MONTHLY_BUDGET`,
`GOVCHAT_USAGE_SLOW_FACTOR`). De tellingen van de apps beginnen bij deze versie.
Voor de uploads krijgt het leesaccount van Inzicht leesrecht op de collectie
`files`; dat doet de migratie `20261219-inzicht-uploads`. Budget, trage modellen
en apps met veel mislukte taken geven ook een signaal op de pagina Signalering.
Zie [docs/inzicht-gebruik.md](docs/inzicht-gebruik.md).

# Pagina Signalering in GovChat Admin (december 2026)

GovChat Admin heeft een nieuwe pagina **Toegang en controle → Signalering** met
signalen (mislukte aanmeldingen, geweigerde toegang, fouten, teksten die het
filter van de AI-aanbieder tegenhield, kostenpieken, de back-up) en de leeftijd
van sleutels en tokens. De pagina staat direct aan en verstuurt niets.

Standaard uit: meldingen per mail (`GOVCHAT_ALERTS_ENABLED`, de mailserver in
`GOVCHAT_SMTP_*`), naar een webhook (`GOVCHAT_ALERT_WEBHOOK_URL`) en het
doorsturen van het wijzigingslogboek naar een SIEM (`GOVCHAT_SIEM_SYSLOG`). De
leeftijd van sleutels telt vanaf de eerste start met deze versie. Leg in het
verwerkingsregister vast als je het logboek naar een SIEM stuurt. Zie
[docs/signalering.md](docs/signalering.md).

# Pagina Beveiliging in GovChat Admin (december 2026)

GovChat Admin heeft een nieuwe pagina **Toegang en controle → Beveiliging** met
aanmeldingen, een controle van de instellingen, gevoelige wijzigingen en de
actieve sessies. Die staat direct aan en leest alleen het wijzigingslogboek.

Nieuw en standaard uit: een kaart per plaats van aanmeldingen en bezoek
(`GOVCHAT_SECURITY_MAP_ENABLED`, met een plaatsdatabase op de eigen server via
`scripts/plaatsdatabase-bijwerken.sh`), bezoekregels van nginx naar het paneel
(`GOVCHAT_VISIT_LOG_ENABLED` en `GOVCHAT_VISIT_LOG_PORT`) en het paneel beperken
tot vaste netwerken (`GOVCHAT_ADMIN_ALLOWED_NETWORKS`). Met
`GOVCHAT_ADMIN_TRUSTED_PROXIES` ziet het paneel het echte adres van de bezoeker
achter de proxy; zonder die waarde blijft het zoals het was, met het adres van
de proxy in het logboek. Werk de DPIA bij voordat je de bezoekregels aanzet.
Zie [docs/beveiliging.md](docs/beveiliging.md).

# Afbeeldingen in PDF's worden beschreven (december 2026)

De uitleesdienst voor uploads (`docker-compose.tika-upload.yml`) stuurt pagina's
met een grafiek, schema of foto als afbeelding naar een visionmodel via
LiteLLM. De beschrijving komt onder de tekst van het document, zodat de
assistent ook vragen over die figuren kan beantwoorden. Dit staat standaard aan. Zonder eigen `DOCUMENT_FIGURES_MODEL` gebruikt de uitleesdienst
het visionmodel van de assistent (`N8N_ORCHESTRATOR_VISION_MODEL`). Per PDF
gaan hooguit tien pagina's met een afbeelding naar dat model: dat zijn extra
modelaanroepen. Kent LiteLLM het model niet, dan gaan uploads gewoon door
zonder beschrijvingen. Wil je het niet, zet dan `DOCUMENT_FIGURES_ENABLED=false`
of haal het vinkje weg in het beheerpaneel onder **Assistent en modellen →
Tekstherkenning in documenten**. Zie
[docs/tekstherkenning.md](docs/tekstherkenning.md#afbeeldingen-in-pdfs-beschrijven).
De uitleesdienst heeft een nieuwe afhankelijkheid (`pypdfium2`) en wordt
opnieuw gebouwd. Er is niets om te doen.

# Betere tekstherkenning in documentuploads (december 2026)

De uitleesdienst voor uploads (`docker-compose.tika-upload.yml`) kan gescande
pagina's laten lezen door een OCR-model via LiteLLM, zoals Azure Document
Intelligence of Mistral OCR, in plaats van door Tesseract. Tesseract blijft de
terugval. Dit staat standaard uit en verandert niets totdat je het aanzet met
`DOCUMENT_OCR_PROVIDER` en `DOCUMENT_OCR_MODEL` of in het beheerpaneel onder
**Assistent en modellen → Tekstherkenning in documenten**. Met het OCR-model
aan verlaten documenten met gescande pagina's de eigen server: werk eerst de
DPIA bij. Er is niets om te doen. Zie [docs/tekstherkenning.md](docs/tekstherkenning.md).

# Vectordatabases delen tussen omgevingen (december 2026)

Er is een nieuwe, optionele dienst `vector-sync` (profiel `vector-sync`, zit niet
in `volledig`). Prod zet gevulde Qdrant-collecties, zoals OpenBesluitvorming,
regelmatig als release in een private GitHub-repository; dev haalt die op en
wisselt pas na controle een alias om. Zonder het profiel en `VECTOR_SYNC_MODE`
verandert er niets. Het token tussen beheerpaneel en dienst
(`VECTOR_SYNC_API_TOKEN`) vult `scripts/migrate-function-tokens.sh`. GovChat
Admin heeft een pagina **Kennis en bronnen → Vectordatabases**. Zie
[docs/vectordatabases-synchroniseren.md](docs/vectordatabases-synchroniseren.md).

# Wat is er nieuw in de rondleiding (december 2026)

Na een update toont de rondleiding gebruikers die haar al hadden één keer de
nieuwe functies die voor hen aan staan, zoals wetten opzoeken of grafieken, met
een voorbeeldvraag die ze met één klik in het invoerveld zetten en zelf
versturen. Dit staat standaard aan in de stand `first-use`. Bij de eerste uitrol
krijgen bestaande gebruikers alle items die voor hen gelden. Zet het uit met
`GOVCHAT_TOUR_WHATS_NEW=false` of op het dashboard onder **Rondleiding**; de
teksten en voorbeeldvragen pas je aan op de pagina Rondleiding. Er is niets om
te doen. Zie [docs/rondleiding.md](docs/rondleiding.md#wat-is-er-nieuw).

# Metrics voor de eigen monitoring (december 2026)

GovChat Admin kan cijfers in het Prometheus-formaat aanbieden op `/metrics`:
verzoeken, antwoordtijden en fouten per onderdeel, zonder gespreksinhoud of
persoonsgegevens. Dit staat standaard uit en verandert niets totdat je het
aanzet met `GOVCHAT_METRICS_ENABLED` of onder **Status** in het beheerpaneel;
opvragen kan alleen met de sleutel uit `GOVCHAT_METRICS_TOKEN`. n8n kan zijn
eigen metrics aanbieden met `N8N_METRICS=true` (standaard uit); de beheeringang
van n8n geeft op `/metrics` voortaan altijd 404. Zie
[docs/monitoring.md](docs/monitoring.md).

# Overzicht van gebruik en kosten in GovChat Admin (december 2026)

GovChat Admin heeft een nieuwe pagina **Inzicht → Gebruik**: per maand het aantal
actieve gebruikers, gesprekken en vragen, het gebruik per app en hulpmiddel, en
de tokens en geschatte kosten per model, te downloaden als CSV. De aantallen
komen uit de gesprekkendatabase met het leesaccount van de waardering. Voor de
kosten maakt de migratie `20261218-gebruik-kostensleutel` in LiteLLM een sleutel
die alleen mag lezen en zet die in `.env` (`make migraties FASE=na-start`); maak
daarna het beheerpaneel opnieuw aan. Zonder die sleutel toont de pagina alles
behalve de kosten. Zie [docs/inzicht-gebruik.md](docs/inzicht-gebruik.md).

# Overzicht van de waardering in GovChat Admin (december 2026)

GovChat Admin heeft een nieuwe pagina **Inzicht → Waardering**: hoe vaak
gebruikers een antwoord met duim omhoog of omlaag waarderen, per week en per
model, app en hulpmiddel. De pagina leest de gesprekkendatabase met een eigen
account dat alleen tellingen mag opvragen. De migratie
`20261217-inzicht-leesaccount` maakt dat account aan en zet het adres in `.env`
(`make migraties FASE=na-start`); maak daarna het beheerpaneel opnieuw aan. Zonder
die stap blijft de pagina leeg met uitleg. Zie
[docs/inzicht-waardering.md](docs/inzicht-waardering.md).

# Instellingen overzetten van de testserver naar productie (december 2026)

Naast `export` en `vergelijk` heeft `lib/settings-export.js` nu `importeer`,
`reservekopieen` en `terugzetten`. Er is niets om te doen; bestaande exports
werken ook bij het importeren. Zie
[docs/instellingen-vergelijken.md](docs/instellingen-vergelijken.md#instellingen-overzetten).

# Inrichtingsoverzicht in GovChat Admin (december 2026)

Bovenaan het overzicht van GovChat Admin staat een blok **Inrichting** met per
onderdeel of het is ingesteld, nog op de standaard staat of bewust standaard
is gelaten. Er is niets om te doen. De nieuwe variabele
`GOVCHAT_ADMIN_SETUP_ACCEPTED` is optioneel. Zie
[docs/beheerpaneel.md](docs/beheerpaneel.md#eerste-stap-na-de-installatie-inrichting).

# Helm-chart voor Kubernetes (december 2026)

GovChat-NL is nu ook met een Helm-chart op Kubernetes te installeren, met
dezelfde instellingen als bij Docker Compose. Zie
[docs/kubernetes.md](docs/kubernetes.md). Voor een installatie met Docker
Compose verandert er niets: de proxy kent drie nieuwe variabelen
(`GOVCHAT_PROXY_RESOLVER`, `GOVCHAT_LIBRECHAT_UPSTREAM` en
`GOVCHAT_ADMIN_UPSTREAM`), maar hun standaardwaarden zijn precies wat de proxy
tot nu toe vast gebruikte. CI bouwt een nieuw image, `bestanden`, dat alleen de
chart gebruikt.

# Functionaliteiten los aan- en uitzetten (december 2026)

De Versimpelaar, de Vertaler, Transcriptie, Anonimiseren, het Beleidskompas en
Afbeeldingen maken zijn nu losse functionaliteiten met één schakelaar:
`GOVCHAT_FUNCTIONALITEITEN` in `.env`, of GovChat Admin → Functionaliteiten.
Een bestaande installatie merkt niets: zonder die regel in `.env` staat alles
aan zoals voorheen. Een nieuwe installatie vanuit `.env.example` begint met alles
uit. Zie [docs/functionaliteiten.md](docs/functionaliteiten.md).

# Referentiecodes bij foutmeldingen (december 2026)

Elke foutmelding in de chat en in de apps toont nu een referentiecode van tien
tekens. De helpdesk zoekt die op in GovChat Admin onder **Inzicht →
Foutmeldingen**, of op de server met `make referentie CODE=…`. De toegangslog
van de proxy krijgt daarvoor een eigen indeling: met de code (`ref=…`) en het
pad zonder querystring, en zonder verwijzer en browsergegevens. Leest een
logverwerker die regels, pas dan het patroon aan. Er is niets in te vullen; de
proxy en het beheerpaneel nemen de wijziging over bij de volgende
`docker compose … up -d`. Zie [docs/referentiecodes.md](docs/referentiecodes.md).

# Kern en profielen (december 2026)

GovChat-NL start zonder profiel nu alleen de kern: LibreChat, de database, de
proxy, het opruimen van oude gesprekken en LiteLLM. n8n, de bridge, Tika,
Qdrant, de statistiekdienst en het beheerpaneel van LibreChat horen bij een
profiel. Een bestaande installatie merkt daar niets van: de migratie
`20261216-compose-profielen.sh` zet `COMPOSE_PROFILES='volledig'` in `.env`, en
dat start precies wat er tot nu toe draaide. Wie de stack met `--profile
admin-overlay` (of een andere bestaande profielnaam) start, krijgt ook zonder
migratie de volledige stack. Compose 2.20 of nieuwer is nodig. Zie
[docs/kern-en-profielen.md](docs/kern-en-profielen.md).

# AVG-verzoeken in GovChat Admin (december 2026)

GovChat Admin heeft een pagina **AVG-verzoeken**: alle gegevens van één
medewerker exporteren of verwijderen, over de chat en de apps heen, met een
controle achteraf. Het beheerpaneel en de werker `govchat-retention` delen
daarvoor de nieuwe map `${GOVCHAT_DATA_ROOT}/privacy`. De container
`librechat-permissions` maakt die map aan bij `docker compose … up -d`. Er zijn
geen nieuwe instellingen. Maak `govchat-retention` en het beheerpaneel opnieuw
aan; dat gebeurt vanzelf bij `up -d` omdat hun configuratie is veranderd. Zie
[docs/avg-verzoeken.md](docs/avg-verzoeken.md).

# Beheerders met een eigen account en een rol (december 2026)

GovChat Admin kan beheerders laten aanmelden met hun eigen account bij de
identiteitsprovider van de organisatie, met een rol per groep: volledig beheer,
teksten en mededelingen, apps en toegang, of alleen lezen. Het
wijzigingslogboek toont dan wie wat heeft gewijzigd. Dit staat standaard uit;
zonder de nieuwe `GOVCHAT_ADMIN_OIDC_*`-variabelen werkt aanmelden met het
gedeelde wachtwoord precies als voorheen, met volledig beheer. Het logboek
heeft een nieuwe kolom *Beheerder*; oude regels laten die leeg. Zie
[docs/beheerders-en-rollen.md](docs/beheerders-en-rollen.md).

# Tika 4 (december 2026)

Apache Tika 3 krijgt tot maart 2027 updates. Alle Tika-containers draaien nu op
Tika 4.3.0, vastgepind met digest: de gedeelde `tika` in `docker-compose.yml`,
de upload-Tika voor de documentextractor en de decoder-image. De configuratie is
`services/tika/tika-config.json` (Tika 4 leest geen XML meer).

Wat je merkt:

- Tekst die n8n, TOPdesk, OpenBesluitvorming en de documentbibliotheek via
  `/tika` ophalen, komt nu als Markdown: koppen, vet en tabellen blijven
  herkenbaar. Wat al in een kennisbank staat, blijft staan; nieuwe en gewijzigde
  documenten komen als Markdown binnen.
- De documentextractor en de paginagewijze PDF-extractie lezen de nieuwe
  metadata van Tika 4. Ze werken niet meer met Tika 3.
- De migratie `20261216-tika-4` maakt `TIKA_VERSION` en
  `GOVCHAT_UPLOAD_TIKA_IMAGE` leeg als ze nog op een oude Tika 3-waarde staan.
  Een eigen waarde blijft staan; die moet dan een Tika 4-image zijn.
- Bouw de upload-Tika opnieuw (`docker compose … up -d --build`) of haal hem uit
  CI. De lokale tag is nu `govchat-tika-nl:4.3.0`.

Zie [docs/tika-upload-processing.md](docs/tika-upload-processing.md).

# pypdf 7.4 in de OpenBesluitvorming-ingest (december 2026)

De ingest gebruikt pypdf 7.4.0 in plaats van 7.2.0. Staat de paginagewijze
PDF-extractie aan (`OBV_PDF_PAGEWISE=1`), dan worden gecachte pagina's na deze
update niet meer hergebruikt; een PDF die opnieuw geleverd wordt, wordt opnieuw
gelezen. Ongewijzigde documenten blijven ongemoeid. Staat de paginagewijze
extractie uit (de standaard), dan merk je niets. Zie
[docs/pagewise-pdf-extraction.md](docs/pagewise-pdf-extraction.md).

# Beheerpaneel op Node 24 (december 2026)

GovChat Admin draaide op Node 20, dat sinds april 2026 geen beveiligingsupdates
meer krijgt. De image is nu gebouwd op Node 24 (LTS), vastgepind met digest.
Er verandert niets aan de instellingen of de gegevens. Wie de image zelf bouwt,
krijgt de nieuwe basis bij de volgende `docker compose … up -d --build`; wie de
image uit CI gebruikt, krijgt hem bij de volgende `pull`. Zie
[docs/images-uit-ci.md](docs/images-uit-ci.md).

# Inlogpagina van LibreChat v0.8.9 bleef leeg (december 2026)

LibreChat v0.8.9 vraagt bij de eerste paginaweergave ruim honderd bestanden
tegelijk op. De proxy beantwoordde een deel daarvan met 429, waardoor de
inlogpagina leeg bleef. De bestanden onder `/assets/` hebben nu een eigen,
ruimere grens. Er is niets om te doen behalve de proxy opnieuw te starten, wat
bij `docker compose … up -d` vanzelf gebeurt als de configuratie is veranderd.
Zie [docs/nginx-security.md](docs/nginx-security.md).

# Versienummer, wijzigingsoverzicht en vastgepinde images (december 2026)

GovChat-NL krijgt een versienummer in de vorm `JJ.MM.patch`. Het staat in het
nieuwe bestand `VERSION` en is te zien in GovChat Admin, onderaan de zijbalk en
op de pagina **Status**. Wat er per versie verandert, staat in `CHANGELOG.md`.
Zie [docs/releases.md](docs/releases.md).

De images van LiteLLM, de RAG API, het LibreChat-beheerportaal en pgAdmin staan
nu op een vaste versie met digest in plaats van op `latest` of `main-stable`.
LiteLLM komt voortaan van `ghcr.io/berriai/litellm-database` (versie 1.110.4,
dezelfde image als het huidige `main-stable`). De GovChat-bridge bouwt Compose
uit een vaste commit van de bridge-repository; een losse checkout in
`../n8n-openai-bridge-main` is niet meer nodig. De migratie
`20261216-vastgepinde-images` maakt de oude standaardwaarden voor
`ADMIN_PANEL_IMAGE`, `N8N_OPENAI_BRIDGE_BUILD_CONTEXT` en
`N8N_OPENAI_BRIDGE_IMAGE` in `.env` leeg; een eigen keuze blijft staan. Maak na
het bijwerken het beheerpaneel opnieuw aan, zodat het `VERSION` ziet. Bij de
eerste start bouwt Compose de bridge opnieuw; daarvoor moet de server
`github.com` kunnen bereiken.

# Leesrechten na een update met strenge umask (december 2026)

Op een server met een strenge `umask` (zoals `077`) maakte `git pull` bestanden
die alleen de eigenaar kon lezen. De containers lezen veel van die bestanden als
een andere gebruiker; de proxy gaf dan een 403 op het startscherm, de
rondleiding en de bestandskaart, en LibreChat liep vast na het inloggen. De
nieuwe migratie `20261216-leesrechten-repository` maakt de bestanden die git
volgt weer leesbaar, bij elke update opnieuw als dat nodig is. `.env` en andere
bestanden die git niet volgt blijven zoals ze zijn. Draai de migraties als de
eigenaar van de bestanden. Zie [docs/migraties.md](docs/migraties.md).

# Migraties als script (december 2026)

Handelingen bij het bijwerken komen voortaan als script in `migraties/`, in
plaats van als stappenlijst hieronder. Draai bij elke update
`make migraties FASE=voor-start` vóór `docker compose up -d`, en
`make migraties FASE=na-start` na het laden van de workflows. Een migratie die
al gedaan is, wordt overgeslagen. De migratie voor de eigen tokens per functie
staat er al in. Zie [docs/migraties.md](docs/migraties.md).

# Credentials in n8n volgen .env (december 2026)

De bootstrap van n8n zet de credentials die hij zelf beheert nu bij elke run
gelijk aan `.env`: de bridge (`N8N_WEBHOOK_TOKEN`), LiteLLM, de embeddings en,
als de variabelen gezet zijn, TOPdesk en JEMS. Eerder bleef een bestaande
credential staan, waardoor een vervangen token in n8n op de oude waarde bleef
(403 op de orkestrator en lege antwoorden). Er is niets om te doen bij het
bijwerken. Heb je een van deze credentials met de hand in n8n gewijzigd, zet die
waarde dan in `.env`, anders wordt hij bij de volgende run overschreven. Zie
[Credentials in n8n](docs/interne-tokens.md#credentials-in-n8n).

# Oude live-transcriptie verwijderd (december 2026)

Het ingebouwde venster "Live transcriptie", de spraakbrug en de oude sessieroute
zijn verwijderd; de Transcriptie-app op `/transcriptie/` vervangt ze. Bouw het
beheerpaneel opnieuw, herlaad de proxy en draai `make reload-workflows`, zodat de
twee oude transcriptiewebhooks in n8n worden uitgezet. Stond er in de apps-editor
ooit een webhooktoken bij de app "Live transcriptie", vervang dat token dan: het
was zonder inlog leesbaar. Zie [docs/transcriptie.md](docs/transcriptie.md) voor
de variabelen die uit `.env` kunnen en het bestand met oude sessies.

# Eigen token per functie (december 2026)

De interne tokens vallen niet meer terug op `N8N_WEBHOOK_TOKEN`. Elke functie heeft
een eigen token nodig, anders weigert hij. Doe dit bij het bijwerken, vóór je de
stack opnieuw start:

1. Maak een back-up van `.env`.
2. Draai `scripts/migrate-function-tokens.sh`. Het vult ontbrekende tokens met een
   nieuwe willekeurige waarde en laat bestaande eigen waarden staan.
3. Maak n8n, de runners, het beheerpaneel, de bridge, LibreChat en de
   statistiekdienst opnieuw aan en draai `make reload-workflows`. De workflows
   moeten opnieuw worden geladen, omdat de tokencontrole in de workflows zelf zit.

Zonder stap 2 start de statistiekdienst niet en geven de Versimpelaar, de
utility- en Office-tools, de kennisbanktool en de crawler een fout.
`BELEIDSKOMPAS_N8N_WEBHOOK_TOKEN` is vervallen. Alle details staan in
[Interne tokens](docs/interne-tokens.md).

# PR #13 bovenop dev installeren

> De algemene stappen voor een upgrade staan in [GovChat-NL bijwerken](docs/bijwerken.md). Dit document bevat de aanvullende notities bij één eerdere wijziging.

## Optional document-library rollout is separate

The central library remains disabled unless explicitly configured and enabled.
For this feature, do **not** use the broad rollout/bootstrap instructions below:
follow the [targeted operator rollout and rollback](docs/document-library.md),
preserving unrelated workflows and existing durable state. Review the
[user guide](docs/document-library-user-guide.md), parser isolation prerequisites,
state + Qdrant + key backups, and explicit watch-profile activation first.

## Instellingenzichtbaarheid

Voor de onafhankelijke zichtbaarheid van alle native LibreChat-instellingen, de
volledige catalogus en deploymentvoorbeelden: [settings-visibility.md](docs/settings-visibility.md).
Account/Langfuse en de genoemde destructieve acties worden alleen in de UI verborgen.
De @-opdracht en endpointwisseling worden gericht uit afgedwongen; herinneringen
gebruiken native configuratie. Er worden geen gebruikersgegevens verwijderd.
Hermaak LibreChat na configuratiewijzigingen en valideer de echte image bij upgrades.

Dev is de leidende basis. Deze PR voegt de startpagina en de eerste versie van
Beleidskompas toe; bestaande Mongo-opslag, modelaliases en deploymentinstellingen
blijven behouden. Maak vóór de uitrol een consistente back-up van configuratie,
databases en uploads. De PR verplaatst geen bestaande gebruikers of gesprekken.

## Wat blijft behouden

- De Mongo-bindmount via de bestaande dataroot: geen overstap naar een leeg volume.
- De bestaande Azure-modelconfiguratie en aliases, inclusief het vision-model.
- De configureerbare workflowdirectory, vertrouwde proxies en SSO-only-policy.
- De dev-versies van documentcontext, prompt-/naambeheer, afbeeldingsauthenticatie
  en de native chatfooter. De losse pagina's zijn geen nieuwe autorisatiegrens.

## Wat komt erbij

- De configureerbare startpagina en de aparte Beleidskompas-pagina.
- Een extra LibreChat-endpoint en bridge-route voor Beleidskompas.
- Modulaire overlayassets, die de proxy read-only uit de broncheckout serveert.
- Gegroepeerde workflowexports en een recursieve bootstrap. Bestaande workflow-IDs
  blijven hetzelfde; utility- en TOPdesk-exports blijven op hun dev-paden staan.
- Een nieuwe bootstrapmarker zodat de gewijzigde workflows eenmaal worden geladen.

## Uitrol

1. Lees de uiteindelijke PR-diff en maak een consistente back-up.
2. Controleer de samengestelde deployment inclusief eigen private overrides.
3. Hermaak de LibreChat-applicatie, proxy, bridge en eventuele overlay-admin zodat
   het extra endpoint, de routes en de modulaire assets worden geladen.
4. Start de workflowbootstrap met `make reload-workflows` en wacht op een succesvolle exit. Herstart daarna
   n8n wanneer de bootstrap aangeeft dat publicatiewijzigingen dat vereisen.
5. Controleer login/SSO, beide losse pagina's, de chattegel, eerdere casussen,
   gewone chat, document-/afbeeldingsverwerking en het gekozen model.

De proxy moet de modulaire bronassets read-only mounten. De overlay-admin publiceert
nu configuratie en handleidingen, geen kopieën van JavaScript of stylesheets.
Gebruik de nieuwe proxy en overlay-admin daarom samen. De startpagina is alleen
actief als de bestaande appconfiguratie die inschakelt en tegels selecteert.
Bij de eerste installatie zonder overlay-admin blijven de gewone chat en login
werken; een ontbrekende appconfiguratie mag geen redirectlus veroorzaken.

## Beperkingen van deze eerste versie

Beleidskompas-stap 1 gebruikt nog voorbeeldpassages. Stappen 2–4 zijn nog niet volledig
uitgewerkt. Feedbackopslag en verdere productiehardening verdienen afzonderlijke
review; deze conflictresolutie maakt van de eerste versie geen volledig afgeronde
beleidsapplicatie. Test echte modelaanroepen en interactieve SSO in de eigen omgeving.
