# Wijzigingsoverzicht

Wat er per versie van GovChat-NL is veranderd. Versies heten `JJ.MM.patch` (bijvoorbeeld `27.03.0`); zie [docs/releases.md](docs/releases.md) voor het versieschema, het ritme en hoe een release wordt gemaakt.

De lijsten komen uit de onderwerpregels van de commits (Conventional Commits) en worden gemaakt met `make changelog`. Alleen de sectie "Nog niet uitgebracht" wordt door dat commando overschreven; een uitgebrachte versie pas je zo nodig met de hand aan.

## Nog niet uitgebracht

Sinds versie 26.12.0.

### Nieuw

- **litellm**: uitwijkmodel bij storing of limiet van het hoofdmodel ([#449](https://github.com/govchat-nl/govchat-nl/pull/449))
- **chat**: persoonsgegevens verbergen voordat een bericht naar het taalmodel gaat ([#446](https://github.com/govchat-nl/govchat-nl/pull/446))
- **archief**: Archiefwet: pakket met MDTO naar het DMS, bewaartermijnen in het paneel en verantwoording van vernietiging ([#447](https://github.com/govchat-nl/govchat-nl/pull/447))
- **compose**: healthchecks, begrensde logboeken en geheugengrenzen voor alle diensten ([#445](https://github.com/govchat-nl/govchat-nl/pull/445))
- **alt-teksten**: app voor alt-teksten bij afbeeldingen, Word en PDF ([#451](https://github.com/govchat-nl/govchat-nl/pull/451))
- **orchestrator**: externe koppelingen voor Rechtspraak, KVK, ruimtelijke plannen, KNMI, erfgoed en TED ([#453](https://github.com/govchat-nl/govchat-nl/pull/453))
- **tour**: rondleiding voor startscherm en apps, LibreChat-functies en doorlopende voorbeeldvraag ([#430](https://github.com/govchat-nl/govchat-nl/pull/430))
- **admin**: eigen dashboard met blokken, voorinstellingen en maandrapport ([#422](https://github.com/govchat-nl/govchat-nl/pull/422))
- **admin**: gebruik en kwaliteit van apps, responstijd en uploads ([#420](https://github.com/govchat-nl/govchat-nl/pull/420))
- **admin**: pagina Signalering met meldingen, SIEM en leeftijd van sleutels ([#417](https://github.com/govchat-nl/govchat-nl/pull/417))
- **admin**: pagina Beveiliging met aanmeldingen, kaart per plaats, controle en sessies ([#413](https://github.com/govchat-nl/govchat-nl/pull/413))
- **document-extractor**: afbeeldingen in PDF's standaard beschrijven ([#418](https://github.com/govchat-nl/govchat-nl/pull/418))
- **branding**: gedeelde links krijgen een voorbeeldkaart in eigen huisstijl ([#389](https://github.com/govchat-nl/govchat-nl/pull/389))
- **document-extractor**: afbeeldingen in PDF's laten beschrijven door een visionmodel ([#412](https://github.com/govchat-nl/govchat-nl/pull/412))
- **config**: configuratiecheck vóór het starten ([#357](https://github.com/govchat-nl/govchat-nl/pull/357))
- **orchestrator**: CBS StatLine-tool met hybride zoeken en uitvoer voor grafiek en Office ([#193](https://github.com/govchat-nl/govchat-nl/pull/193))
- **orchestrator**: omgevingsdocumenten opzoeken in het Omgevingsloket (DSO) ([#201](https://github.com/govchat-nl/govchat-nl/pull/201))
- **orchestrator**: officiële bekendmakingen live zoeken via de SRU-dienst van KOOP ([#197](https://github.com/govchat-nl/govchat-nl/pull/197))
- **office**: geüploade Word-, Excel- en PowerPoint-bestanden laten aanpassen ([#270](https://github.com/govchat-nl/govchat-nl/pull/270))
- **document-extractor**: tekstherkenning via OCR-model in LiteLLM, met Tesseract als terugval ([#392](https://github.com/govchat-nl/govchat-nl/pull/392))
- **orchestrator**: adressen en gebieden opzoeken bij PDOK ([#198](https://github.com/govchat-nl/govchat-nl/pull/198))
- **vector-sync**: deel gevulde Qdrant-collecties van prod met dev via GitHub-releases ([#393](https://github.com/govchat-nl/govchat-nl/pull/393))
- **orchestrator**: datasets doorgeven aan grafiek en Excel via dataset_id ([#211](https://github.com/govchat-nl/govchat-nl/pull/211))

### Opgelost

- **helm**: LiteLLM wacht bij de start op litellm-postgres ([#457](https://github.com/govchat-nl/govchat-nl/pull/457))
- **proxy**: stuur Host met poort door naar GovChat Admin ([#431](https://github.com/govchat-nl/govchat-nl/pull/431))
- **apps**: bied een uitgeschakelde app nergens aan ([#432](https://github.com/govchat-nl/govchat-nl/pull/432))
- **admin**: startscherm standaard aan, ook als apps.json geen landing heeft ([#425](https://github.com/govchat-nl/govchat-nl/pull/425))
- **orchestrator**: betere toolkeuze met gesimuleerde medewerkersvragen ([#423](https://github.com/govchat-nl/govchat-nl/pull/423))
- **tour**: markeer bij ingeklapte zijbalk de gespreksknop in plaats van de verborgen lijst ([#424](https://github.com/govchat-nl/govchat-nl/pull/424))
- **transcriptie**: inloggen via Entra ID herkennen en pagina passend in het venster ([#427](https://github.com/govchat-nl/govchat-nl/pull/427))
- **proxy**: proxy opnieuw aanmaken als zijn nginx-configuratie is veranderd ([#426](https://github.com/govchat-nl/govchat-nl/pull/426))
- **utility-tools**: bron opnieuw proberen na een verbroken verbinding ([#421](https://github.com/govchat-nl/govchat-nl/pull/421))
- **config**: regels voor DOCUMENT_FIGURES_* in env-regels.json ([#419](https://github.com/govchat-nl/govchat-nl/pull/419))

### Documentatie

- een PR is pas klaar als docs, handleidingen, website en roadmap mee zijn ([#456](https://github.com/govchat-nl/govchat-nl/pull/456))
- **readme**: schermafbeeldingen van alle apps en functies, met links naar de website ([#416](https://github.com/govchat-nl/govchat-nl/pull/416))
- **governance**: Kevin van Dinther werkt bij de gemeente Meierijstad ([#399](https://github.com/govchat-nl/govchat-nl/pull/399))

Daarnaast 7 interne wijzigingen (onderhoud, tests en CI); zie de git-geschiedenis.

## [26.12.0] - 2026-12-17

De eerste genummerde versie van GovChat-NL. Vanaf nu heeft elke release een nummer (`JJ.MM.patch`), releasenotes en een supportbeleid; de versie staat in GovChat Admin onder **Status** en onderaan de zijbalk. Omdat dit de eerste versie is, staat hieronder alles wat er tot nu toe in GovChat-NL is gekomen. Deze versie stond op 17 december 2026 kort online als `2027.1.0`; dat nummer is ingetrokken toen GovChat-NL overstapte op het gangbare schema jaar.maand, zoals Ubuntu.

**Nieuw sinds de vorige stand van `main` (16 december):** persoonlijke beheerdersaccounts met rollen via de identiteitsprovider, het afhandelen van AVG-verzoeken (export en verwijdering per medewerker), `make backup` en `make restore` met een hersteltest, ondertekende images met SBOM en kwetsbaarhedenscan, een compliancepakket met sjablonen voor DPIA, Algoritmeregister en BIO2, wet- en regelgeving opzoeken via het Basiswettenbestand, een maandoverzicht van gebruik en kosten, een overzicht van de waardering van antwoorden, metrics voor de eigen monitoring, functionaliteiten los aan- en uitzetten, een Helm-chart voor Kubernetes, Tika 4.3, en een kern die zonder n8n kan draaien met de rest via profielen. Alle images van andere partijen staan nu op een vaste versie.

**Let op bij bijwerken:** volg [docs/bijwerken.md](docs/bijwerken.md) en draai `make migraties FASE=voor-start` vóór het starten en `make migraties FASE=na-start` daarna. Deze versie heeft nieuwe migraties, onder meer voor de Compose-profielen, Tika 4 en de vastgepinde images. Lees ook [UPGRADE.md](UPGRADE.md).

Alles tot nu toe; er is nog geen eerdere versie.

### Nieuw

- **orchestrator**: tools combineren in één bericht met instelbaar stappenmaximum ([#194](https://github.com/govchat-nl/govchat-nl/pull/194))
- **orkestrator**: wijzen op de Vertaler bij documenten en lange teksten ([#271](https://github.com/govchat-nl/govchat-nl/pull/271))
- **orkestrator**: verwijzen naar de app Anonimiseren ([#266](https://github.com/govchat-nl/govchat-nl/pull/266))
- **start**: startscherm in de huisstijl met logo, account, tools en Wat is er nieuw ([#386](https://github.com/govchat-nl/govchat-nl/pull/386))
- **overlay**: Wat is er nieuw in de rondleiding, met voorbeeldvragen ([#383](https://github.com/govchat-nl/govchat-nl/pull/383))
- **wetten**: wettenindex om artikelen te vinden zonder de wet te kennen ([#384](https://github.com/govchat-nl/govchat-nl/pull/384))
- **monitoring**: metrics in het Prometheus-formaat voor de eigen monitoring ([#380](https://github.com/govchat-nl/govchat-nl/pull/380))
- **admin**: maandoverzicht van gebruik en kosten met CSV-export ([#379](https://github.com/govchat-nl/govchat-nl/pull/379))
- **admin**: overzicht van de waardering van antwoorden zonder gespreksinhoud ([#371](https://github.com/govchat-nl/govchat-nl/pull/371))
- **admin**: instellingen importeren naast exporteren en vergelijken ([#378](https://github.com/govchat-nl/govchat-nl/pull/378))
- **admin**: inrichtingsoverzicht op het dashboard van GovChat Admin ([#363](https://github.com/govchat-nl/govchat-nl/pull/363))
- **wetten**: geldende wet- en regelgeving opzoeken via het Basiswettenbestand ([#373](https://github.com/govchat-nl/govchat-nl/pull/373))
- **kubernetes**: Helm-chart voor de kern van GovChat-NL ([#364](https://github.com/govchat-nl/govchat-nl/pull/364))
- **functionaliteiten**: functionaliteiten los aan- en uitzetten met één schakelaar ([#368](https://github.com/govchat-nl/govchat-nl/pull/368))
- **crawler**: voorgestelde openbare bronnen, te beginnen met het Algoritmekader ([#360](https://github.com/govchat-nl/govchat-nl/pull/360))
- **tika**: overstap naar Tika 4.3 ([#358](https://github.com/govchat-nl/govchat-nl/pull/358))
- **beheer**: referentiecode bij foutmeldingen ([#351](https://github.com/govchat-nl/govchat-nl/pull/351))
- **compose**: kern zonder n8n en bridge, de rest via profielen ([#362](https://github.com/govchat-nl/govchat-nl/pull/362))
- **admin**: AVG-verzoeken: export en verwijdering van alle gegevens van één medewerker ([#350](https://github.com/govchat-nl/govchat-nl/pull/350))
- **admin**: persoonlijke beheerdersaccounts en rollen via de identiteitsprovider ([#349](https://github.com/govchat-nl/govchat-nl/pull/349))
- **rondleiding**: gratis leeraanbod over AI na de rondleiding en in de handleiding ([#355](https://github.com/govchat-nl/govchat-nl/pull/355))
- **backup**: make backup en make restore met een hersteltest in CI ([#348](https://github.com/govchat-nl/govchat-nl/pull/348))
- **office**: watermerk zoals Concept op Word-documenten en presentaties ([#344](https://github.com/govchat-nl/govchat-nl/pull/344))
- **ci**: images ondertekenen met cosign, met herkomstverklaring, SBOM en kwetsbaarhedenscan ([#342](https://github.com/govchat-nl/govchat-nl/pull/342))
- **release**: versienummer, wijzigingsoverzicht, release-workflow en vastgepinde images ([#330](https://github.com/govchat-nl/govchat-nl/pull/330))
- **anonimiseren**: zoeken met patronen, ongedaan maken en een legenda ([#265](https://github.com/govchat-nl/govchat-nl/pull/265))
- **anonimiseren**: verplichte eindcontrole na elke export ([#260](https://github.com/govchat-nl/govchat-nl/pull/260))
- **anonimiseren**: hele pagina lakken, zoomen en één beslissing voor dezelfde tekst ([#253](https://github.com/govchat-nl/govchat-nl/pull/253))
- **startscherm**: startscherm als werkplek, compact app-menu en vier extra blokken ([#262](https://github.com/govchat-nl/govchat-nl/pull/262))
- **admin**: beheerpaneel met gedeelde stijl en één zijbalknavigatie ([#200](https://github.com/govchat-nl/govchat-nl/pull/200))
- **anonimiseren**: controle-exemplaar voor een tweede beoordelaar ([#246](https://github.com/govchat-nl/govchat-nl/pull/246))
- **anonimiseren**: herken persoonlijke nummers en huisnummers met toevoeging ([#233](https://github.com/govchat-nl/govchat-nl/pull/233))
- **n8n-bootstrap**: workflows gericht laden en bewust uit laten ([#319](https://github.com/govchat-nl/govchat-nl/pull/319))
- **anonimiseren**: Outlook-berichten uploaden (.msg) ([#229](https://github.com/govchat-nl/govchat-nl/pull/229))
- **anonimiseren**: e-mails uploaden (.eml), met de bijlagen erachter ([#227](https://github.com/govchat-nl/govchat-nl/pull/227))
- **anonimiseren**: Word-documenten uploaden (docx, doc, odt, rtf) ([#225](https://github.com/govchat-nl/govchat-nl/pull/225))
- **anonimiseren**: afbeeldingen uploaden (PNG, JPG, TIFF, BMP, WebP) ([#222](https://github.com/govchat-nl/govchat-nl/pull/222))
- **anonimiseren**: scans en tekst in afbeeldingen lezen met tekstherkenning ([#218](https://github.com/govchat-nl/govchat-nl/pull/218))
- **anonimiseren**: app om documenten voor Woo-openbaarmaking te lakken ([#206](https://github.com/govchat-nl/govchat-nl/pull/206))
- **admin**: instellingen van GovChat Admin vergelijken tussen servers ([#316](https://github.com/govchat-nl/govchat-nl/pull/316))
- **transcriptie**: voorlopige tekst uit de browser, alleen lokaal en standaard uit ([#317](https://github.com/govchat-nl/govchat-nl/pull/317))
- **deploy**: migraties als script bij het bijwerken ([#315](https://github.com/govchat-nl/govchat-nl/pull/315))
- **chat**: begrijpelijke statusregels bij toolaanroepen ([#302](https://github.com/govchat-nl/govchat-nl/pull/302))
- **overlay**: teksten en controlevragen van de rondleiding aanpasbaar in het beheerpaneel ([#285](https://github.com/govchat-nl/govchat-nl/pull/285))
- **deploy**: vaste plek voor serverspecifieke Compose-instellingen ([#314](https://github.com/govchat-nl/govchat-nl/pull/314))
- **admin**: wijzigingslogboek van aanmeldingen en wijzigingen in het beheerpaneel ([#292](https://github.com/govchat-nl/govchat-nl/pull/292))
- **versimpelaar**: contract en MCP-server met zes tools ([#286](https://github.com/govchat-nl/govchat-nl/pull/286))
- **chat**: antwoord uit de chat meenemen naar de Versimpelaar of de Vertaler ([#269](https://github.com/govchat-nl/govchat-nl/pull/269))
- **apps**: tekst meenemen naar de chat of een andere app met Verder in… ([#267](https://github.com/govchat-nl/govchat-nl/pull/267))
- **admin**: toegang tot apps per groep of gebruiker ([#268](https://github.com/govchat-nl/govchat-nl/pull/268))
- **overlay**: rondleiding voor nieuwe gebruikers met controlevragen over AI ([#264](https://github.com/govchat-nl/govchat-nl/pull/264))
- **admin**: statuspagina met de bereikbaarheid van de onderdelen ([#205](https://github.com/govchat-nl/govchat-nl/pull/205))
- **admin**: mededeling aan gebruikers boven de chat en de apps ([#204](https://github.com/govchat-nl/govchat-nl/pull/204))
- **admin**: startscherm instellen in het beheerpaneel ([#228](https://github.com/govchat-nl/govchat-nl/pull/228))
- **versimpelaar**: ODT-bestanden uploaden ([#232](https://github.com/govchat-nl/govchat-nl/pull/232))
- **office**: Excel-werkmappen laten maken, met sjablonen ([#186](https://github.com/govchat-nl/govchat-nl/pull/186))
- **orchestrator**: grafieken en kerncijfers in de chat ([#182](https://github.com/govchat-nl/govchat-nl/pull/182))
- **orchestrator**: procesdiagrammen en beslisbomen in de chat ([#185](https://github.com/govchat-nl/govchat-nl/pull/185))
- **office**: PowerPoint-presentaties laten maken met sjablonen ([#184](https://github.com/govchat-nl/govchat-nl/pull/184))
- **office**: Word-documenten laten maken met sjablonen, bestandskaart en voorbeeld ([#180](https://github.com/govchat-nl/govchat-nl/pull/180))
- **document-library**: klikbare kennisbankbronnen met leespaneel en echte PDF in de chat ([#181](https://github.com/govchat-nl/govchat-nl/pull/181))
- **vertaler**: Vertaler-app voor teksten en documenten ([#179](https://github.com/govchat-nl/govchat-nl/pull/179))
- **transcriptie**: stukken bij de vergadering als context ([#178](https://github.com/govchat-nl/govchat-nl/pull/178))
- opt-in LibreChat v0.8.9-buildroute naast v0.8.8 ([#174](https://github.com/govchat-nl/govchat-nl/pull/174))
- **sso**: optionele OPENID_NAME_CLAIM voor de weergavenaam ([#175](https://github.com/govchat-nl/govchat-nl/pull/175))
- **projects**: make check-projects controleert de projectketen op een draaiende stack ([#172](https://github.com/govchat-nl/govchat-nl/pull/172))
- **speech**: spraak-naar-tekst in de chat standaard in het Nederlands ([#161](https://github.com/govchat-nl/govchat-nl/pull/161))
- **orchestrator**: modelkeuze Luna / Terra / Sol ([#148](https://github.com/govchat-nl/govchat-nl/pull/148))
- **projects**: native RAG en projectinstructies naast Tika uploads ([#117](https://github.com/govchat-nl/govchat-nl/pull/117))
- **manual**: responsive handleiding en uniforme header-acties ([#121](https://github.com/govchat-nl/govchat-nl/pull/121))
- centrale documentbibliotheek met automatische ingest en agenttools ([#100](https://github.com/govchat-nl/govchat-nl/pull/100))
- independent native settings visibility and enforced safe defaults ([#106](https://github.com/govchat-nl/govchat-nl/pull/106))
- configurable TOPdesk and manual tool descriptions ([#94](https://github.com/govchat-nl/govchat-nl/pull/94))
- configureerbare gebruikershandleiding en native chatintegratie ([#80](https://github.com/govchat-nl/govchat-nl/pull/80))
- generic internal/external orchestrator with fresh company policy ([#83](https://github.com/govchat-nl/govchat-nl/pull/83))
- add verified n8n Versimpelaar app and shared launcher ([#81](https://github.com/govchat-nl/govchat-nl/pull/81))
- configure public link preview metadata via environment ([#64](https://github.com/govchat-nl/govchat-nl/pull/64))
- authorize TOPdesk by exact Entra company through Microsoft Graph ([#54](https://github.com/govchat-nl/govchat-nl/pull/54))
- **beleidskompas**: first version as its own page, with a start page ([#13](https://github.com/govchat-nl/govchat-nl/pull/13))
- **image**: secure image-to-image generation ([#33](https://github.com/govchat-nl/govchat-nl/pull/33))
- automate LibreChat upgrade checks and validate v0.8.8 rollout
- **orchestrator**: configurable masterprompt and display name ([#27](https://github.com/govchat-nl/govchat-nl/pull/27))
- **ui**: add configurable chat accuracy disclaimer ([#26](https://github.com/govchat-nl/govchat-nl/pull/26))
- **orchestrator**: add configurable calculator, news, holiday and time tools ([#24](https://github.com/govchat-nl/govchat-nl/pull/24))
- synchronize configurable branding and preserve minimal UI welcome text ([#23](https://github.com/govchat-nl/govchat-nl/pull/23))
- make minimal chat UI an opt-in deployment setting
- make deployment ingress and SSO policies configurable
- configurable Dutch LibreChat translations ([#16](https://github.com/govchat-nl/govchat-nl/pull/16))
- add configurable GovChat branding ([#14](https://github.com/govchat-nl/govchat-nl/pull/14))
- run retention policy in dedicated worker
- harden nginx and image access
- improve orchestrator search and chronology guidance
- integrate OpenBesluitvorming into monorepo
- consolidate GovChat stack and workflow bootstrap
- stream n8n tool calls in LibreChat UI
- enhance system message in orchestrator to include user context (username and e-mail)
- add Live transcriptie app with configurable settings
- add .gitignore to exclude local environment files and accidental artifacts
- add .gitignore to exclude dependencies and local environment files
- enhance orchestrator with image processing capabilities and validation suite
- implement experimental GovChat-NL crawler workflow
- **image-jobs**: implement asynchronous image generation with progress updates and API integration
- **image-generation**: make image generation an optional feature
- **agents**: add automatic image-generation tool flow for orchestrator via LiteLLM with env-driven or ui-driven configuration
- add image generator workflow and update orchestrator for image handling
- update .env.example and README for new n8n image tool configuration; add dev-only admin seeder in docker-compose
- importeer n8n workflows via GitHub Raw en bootstrap LiteLLM-credential automatisch
- **n8n**: update input validation and context handling for AI Agent
- sync runtime config and assets with repository defaults on initialization
- **librechat**: integreer n8n + n8n-openai-bridge met auto-bootstrap en streaming koppeling
- **librechat**: replace OpenWebUI frontend with LibreChat + GovChat overlay baseline
- GovChat-NL AdminOverlay met admin panel, app launcher en handleiding

### Opgelost

- **admin**: veilige workflow-id's in het Beleidskompas en bestanden in één stap lezen en aanmaken ([#397](https://github.com/govchat-nl/govchat-nl/pull/397))
- **orkestrator**: doorvragen bij dubbelzinnige verwijzingen en een bruikbaar alternatief als iets niet kan ([#387](https://github.com/govchat-nl/govchat-nl/pull/387))
- **tika-decoder**: JPEG2000-jar eerst van de Google-mirror van Maven Central ([#374](https://github.com/govchat-nl/govchat-nl/pull/374))
- **docs**: schermafbeelding Functionaliteiten toont de functionaliteiten ([#376](https://github.com/govchat-nl/govchat-nl/pull/376))
- **ci**: inlog voor ghcr.io weer vindbaar voor het ondertekenen ([#367](https://github.com/govchat-nl/govchat-nl/pull/367))
- **document-library**: foutantwoord niet verliezen door reset bij sluiten ([#369](https://github.com/govchat-nl/govchat-nl/pull/369))
- **docs**: scherm AVG-verzoeken in het overzicht van het beheerpaneel ([#366](https://github.com/govchat-nl/govchat-nl/pull/366))
- **document-extractor**: health accepteert elke Tika 3.x, tests in CI ([#356](https://github.com/govchat-nl/govchat-nl/pull/356))
- **ci**: Docker Hub anoniem ophalen in plaats van met de inloggegevens van de runner ([#361](https://github.com/govchat-nl/govchat-nl/pull/361))
- **deploy**: bestanden van de repository leesbaar houden bij een strenge umask ([#327](https://github.com/govchat-nl/govchat-nl/pull/327))
- **build**: eigen images leesbaar voor hun gebruiker bij een strenge umask ([#323](https://github.com/govchat-nl/govchat-nl/pull/323))
- **admin**: eigen bestanden ook herkennen bij inloggen via OpenID met hergebruikte tokens ([#321](https://github.com/govchat-nl/govchat-nl/pull/321))
- **anonimiseren**: herken namen met dubbele titels en met de achternaam voorop ([#249](https://github.com/govchat-nl/govchat-nl/pull/249))
- **anonimiseren**: wacht bij een volle wachtrij in plaats van het pakket af te breken ([#245](https://github.com/govchat-nl/govchat-nl/pull/245))
- **overlay**: rondleiding opnieuw starten in LibreChat v0.8.9 en vanuit de handleiding ([#320](https://github.com/govchat-nl/govchat-nl/pull/320))
- **anonimiseren**: maak de documentenlijst geldig voor schermlezers ([#240](https://github.com/govchat-nl/govchat-nl/pull/240))
- **anonimiseren**: neem ingevulde formuliervelden mee in voorstellen en resultaat ([#238](https://github.com/govchat-nl/govchat-nl/pull/238))
- **orchestrator**: onbekend LiteLLM-model niet meer stil laten falen ([#318](https://github.com/govchat-nl/govchat-nl/pull/318))
- **admin**: Versimpelaar en Vertaler vragen LibreChat of de sessie nog geldig is ([#290](https://github.com/govchat-nl/govchat-nl/pull/290))
- **n8n-bootstrap**: beheerde credentials bij elke run gelijkzetten aan .env ([#312](https://github.com/govchat-nl/govchat-nl/pull/312))
- **admin**: beoordelingen alleen na inloggen, configuratie-API niet publiek, CORS alleen als ingesteld ([#287](https://github.com/govchat-nl/govchat-nl/pull/287))
- **beleidskompas**: stappen 2 tot en met 4 controleren het webhooktoken ([#289](https://github.com/govchat-nl/govchat-nl/pull/289))
- **admin**: oude live-transcriptie met tokenveld, spraakbrug en sessieroute verwijderen ([#273](https://github.com/govchat-nl/govchat-nl/pull/273))
- **tokens**: eigen token per functie, geen terugval op N8N_WEBHOOK_TOKEN ([#272](https://github.com/govchat-nl/govchat-nl/pull/272))
- **proxy**: publieke Versimpelaar-webhook van n8n dichtzetten ([#274](https://github.com/govchat-nl/govchat-nl/pull/274))
- **documenten**: tekstbestanden met Windows-codering goed uitlezen ([#234](https://github.com/govchat-nl/govchat-nl/pull/234))
- **admin**: opgeslagen apps blijven bewaard na een herstart ([#220](https://github.com/govchat-nl/govchat-nl/pull/220))
- **afbeeldingen**: venster in gewone taal en leesbare foutmelding ([#230](https://github.com/govchat-nl/govchat-nl/pull/230))
- **start**: tegelteksten in gewone taal en leesbare knoptekst in beide thema's ([#219](https://github.com/govchat-nl/govchat-nl/pull/219))
- **office**: 0,125 in een Excel-tabel is een getal, geen tekst ([#256](https://github.com/govchat-nl/govchat-nl/pull/256))
- **office**: regeleinden en doorgehaalde tekst in een Word-document ([#254](https://github.com/govchat-nl/govchat-nl/pull/254))
- **versimpelaar**: verwijderknop van een woord is 24 pixels groot ([#237](https://github.com/govchat-nl/govchat-nl/pull/237))
- **beleidskompas**: gesprek en uitwerking bruikbaar op een telefoon ([#231](https://github.com/govchat-nl/govchat-nl/pull/231))
- **beleidskompas**: grijze hulptekst leesbaar in het donkere thema ([#223](https://github.com/govchat-nl/govchat-nl/pull/223))
- **beleidskompas**: eerste scherm zegt waar je je casus invoert ([#221](https://github.com/govchat-nl/govchat-nl/pull/221))
- **apps**: hint over bewaren in gewone taal ([#215](https://github.com/govchat-nl/govchat-nl/pull/215))
- **transcriptie**: vaste productnaam uit de deelteksten gehaald ([#214](https://github.com/govchat-nl/govchat-nl/pull/214))
- **transcriptie**: dagquotum voor AI-uitwerkingen telt weer mee ([#195](https://github.com/govchat-nl/govchat-nl/pull/195))
- **admin**: aanroeper kan de grenzen voor afbeeldingen verkleinen niet verhogen ([#250](https://github.com/govchat-nl/govchat-nl/pull/250))
- **seed-admin**: beoordeel registratie op statuscode en inloggen ([#210](https://github.com/govchat-nl/govchat-nl/pull/210))
- **proxy**: lege 400 direct na een gestreamd antwoord voorkomen ([#209](https://github.com/govchat-nl/govchat-nl/pull/209))
- **beleidskompas**: publiceer alleen de teksten die de pagina toont ([#208](https://github.com/govchat-nl/govchat-nl/pull/208))
- **n8n-bootstrap**: ontbrekende scriptmounts voor de workflowmigratie ([#202](https://github.com/govchat-nl/govchat-nl/pull/202))
- **obv-transfer**: kolom resumable_claim accepteren en test in CI opnemen ([#196](https://github.com/govchat-nl/govchat-nl/pull/196))
- **admin**: aanmelding, sessie en schrijfacties van het beheerpaneel aanscherpen ([#199](https://github.com/govchat-nl/govchat-nl/pull/199))
- **office**: sjablooncontrole, Markdown-verwerking en limieten aanscherpen ([#190](https://github.com/govchat-nl/govchat-nl/pull/190))
- **security**: los code-scanningmeldingen op, werk pytest bij en voeg EUPL-1.2 toe ([#177](https://github.com/govchat-nl/govchat-nl/pull/177))
- **overlay**: tooltip van handleiding en apps gelijk aan de deelknop ([#176](https://github.com/govchat-nl/govchat-nl/pull/176))
- **librechat**: modelkiezer toont alleen Luna, Terra en Sol ([#170](https://github.com/govchat-nl/govchat-nl/pull/170))
- **obv-preview**: store report viewer links via the offline enrich tool ([#142](https://github.com/govchat-nl/govchat-nl/pull/142))
- **obv-ingest**: process admitted queue when a source page is rejected ([#143](https://github.com/govchat-nl/govchat-nl/pull/143))
- **obv-ingest**: verify Qdrant count against checkpoints that own a vector ([#141](https://github.com/govchat-nl/govchat-nl/pull/141))
- **obv-preview**: link naar iBabs-rapportweergave i.p.v. vergaderpagina ([#139](https://github.com/govchat-nl/govchat-nl/pull/139))
- **obv-ingest**: send optional Qdrant API key from OBV_QDRANT_API_KEY ([#136](https://github.com/govchat-nl/govchat-nl/pull/136))
- **obv-ingest**: process admitted documents during multi-night refresh inventory ([#135](https://github.com/govchat-nl/govchat-nl/pull/135))
- **manual**: clarify search contract and bounded passage recovery ([#120](https://github.com/govchat-nl/govchat-nl/pull/120))
- **ingest**: make nightly syncs observable and resilient ([#105](https://github.com/govchat-nl/govchat-nl/pull/105))
- **manual**: deployment branding and clearer default user guide ([#107](https://github.com/govchat-nl/govchat-nl/pull/107))
- configurable iBabs document previews ([#104](https://github.com/govchat-nl/govchat-nl/pull/104))
- **admin**: preserve navigation behind path-stripping proxies ([#101](https://github.com/govchat-nl/govchat-nl/pull/101))
- **obv**: align search with nightly ingest and resolve document references ([#98](https://github.com/govchat-nl/govchat-nl/pull/98))
- **versimpelaar**: require clear language simplification intent
- **mcp**: support native n8n registry and authorization runtimes ([#97](https://github.com/govchat-nl/govchat-nl/pull/97))
- **manual**: betrouwbaar contextgebruik en minder dubbele documentreads ([#96](https://github.com/govchat-nl/govchat-nl/pull/96))
- correcte handleidingverwijzing en gerichte fallback ([#93](https://github.com/govchat-nl/govchat-nl/pull/93))
- behoud OpenID-identiteitscookie voor handleiding en chat ([#88](https://github.com/govchat-nl/govchat-nl/pull/88))
- repair Tika document uploads and preserve image LLM routing ([#65](https://github.com/govchat-nl/govchat-nl/pull/65))
- **orchestrator**: verduidelijk toolintentie en OpenBesluitvorming
- **image**: propagate trusted owner context to generation tool ([#31](https://github.com/govchat-nl/govchat-nl/pull/31))
- **chat**: preserve document context and add dynamic admin limits ([#29](https://github.com/govchat-nl/govchat-nl/pull/29))
- **ui**: replace custom disclaimer overlay with native chat footer ([#28](https://github.com/govchat-nl/govchat-nl/pull/28))
- require chronological source reporting in orchestrator answers
- return official Limburg document links with download provenance
- prevent premature n8n expression closure in TOPdesk ingest
- prevent retention worker startup restart loop ([#17](https://github.com/govchat-nl/govchat-nl/pull/17))
- remove hardcoded image generation popup
- make OpenBesluitvorming bootstrap compatible
- preserve sequential live tool steps
- activate live tool event overlays in base stack
- update registration settings and improve upload permissions in docker-compose for image gen
- correct typo in nginx configuration for connection upgrade mapping
- update workflow paths for image generator and orchestrator scripts
- lowercase Docker image name to fix CI build

### Sneller

- **anonimiseren**: sla gelakte tekstpagina's op in zestien grijstinten ([#252](https://github.com/govchat-nl/govchat-nl/pull/252))
- **ci**: regressiesuite haalt images tegelijk op en draait testgroepen parallel ([#192](https://github.com/govchat-nl/govchat-nl/pull/192))
- **openbesluitvorming**: project metadata dependencies and adapt scan batches

### Documentatie

- **governance**: maintainers bij naam en maandelijks stuurgroepoverleg ([#391](https://github.com/govchat-nl/govchat-nl/pull/391))
- geanonimiseerde DPIA van de Provincie Limburg voor de nieuwe stack ([#390](https://github.com/govchat-nl/govchat-nl/pull/390))
- **functionaliteiten**: antwoorden op de toetsvragen per functionaliteit, met een test ([#375](https://github.com/govchat-nl/govchat-nl/pull/375))
- **compliance**: sjablonen voor DPIA, verwerkingsregister, Algoritmeregister en BIO2 ([#365](https://github.com/govchat-nl/govchat-nl/pull/365))
- hoe GovChat-NL werkt, uitrolrepository, toetsvragen en controle op instellingen ([#346](https://github.com/govchat-nl/govchat-nl/pull/346))
- **community**: releasebericht in het releaseproces en links naar de communitypagina's ([#359](https://github.com/govchat-nl/govchat-nl/pull/359))
- **governance**: rollen, maintainers, besluitvorming en roadmapoverleg ([#353](https://github.com/govchat-nl/govchat-nl/pull/353))
- gedragscode, issueformulieren en publiccode.yml ([#329](https://github.com/govchat-nl/govchat-nl/pull/329))
- README herindelen, overzicht van alle documentatie en werkende links ([#216](https://github.com/govchat-nl/govchat-nl/pull/216))
- **apps**: richtlijn voor het aansluiten van apps, met CONTRIBUTING.md ([#275](https://github.com/govchat-nl/govchat-nl/pull/275))
- corrigeer feitelijke fouten uit de testlezing ([#239](https://github.com/govchat-nl/govchat-nl/pull/239))
- vertaal ontwikkelaarsdocumenten naar het Nederlands ([#251](https://github.com/govchat-nl/govchat-nl/pull/251))
- vertaal beheerdocumenten naar het Nederlands ([#247](https://github.com/govchat-nl/govchat-nl/pull/247))
- vertaal de gebruikershandleiding van de kennisbank ([#244](https://github.com/govchat-nl/govchat-nl/pull/244))
- **versimpelaar**: overzicht van de instellingen voor beheerders ([#243](https://github.com/govchat-nl/govchat-nl/pull/243))
- voeg een algemene upgradehandleiding toe ([#242](https://github.com/govchat-nl/govchat-nl/pull/242))
- **admin-overlay**: herschrijf de README voor de huidige stack ([#241](https://github.com/govchat-nl/govchat-nl/pull/241))
- **afbeeldingen**: beheerdersdocument over aanzetten, grenzen en bewaren ([#236](https://github.com/govchat-nl/govchat-nl/pull/236))
- **beleidskompas**: beheerdersdocument over gebruik, opslag en instellen ([#235](https://github.com/govchat-nl/govchat-nl/pull/235))
- **env**: variabelen uit docker-compose die in .env.example ontbraken ([#226](https://github.com/govchat-nl/govchat-nl/pull/226))
- bewaartermijnen in het Nederlands en correcties in de beheerdocs van de apps ([#217](https://github.com/govchat-nl/govchat-nl/pull/217))
- **manual**: bewaartermijnen, limieten en knopnamen in de handleiding kloppen met de apps ([#213](https://github.com/govchat-nl/govchat-nl/pull/213))
- stappengids voor een nieuwe tool en correcties uit de testlezing ([#212](https://github.com/govchat-nl/govchat-nl/pull/212))
- improve Dutch GovChat-NL feature summary ([#12](https://github.com/govchat-nl/govchat-nl/pull/12))
- rewrite main readme in Dutch ([#11](https://github.com/govchat-nl/govchat-nl/pull/11))
- reflect completed GovChat-NL rename ([#10](https://github.com/govchat-nl/govchat-nl/pull/10))
- maak LibreChat de standaard voor GovChat-NL ([#9](https://github.com/govchat-nl/govchat-nl/pull/9))
- clarify internal Qdrant service
- maak README representatief voor huidige stack en apps
- markeer repository als niet-productierijp en inspiratie
- expliciteer niet-productierijp status en inspiratie-doel
- disable default LibreChat context/token usage UI for n8n flow and update documentation
- verduidelijk AGENTS env-variabelen
- verduidelijk orchestrator-architectuur, streaming/webhook-flow en bijdrage-richtlijnen

### Overig

- Toegankelijkheid: toets in CI, gevonden problemen opgelost en een voorbeeldverklaring ([#352](https://github.com/govchat-nl/govchat-nl/pull/352))
- Transcriptie: appnaam in de AI-vermelding onder uitwerkingen ([#171](https://github.com/govchat-nl/govchat-nl/pull/171))
- Transcriptie: opname voortzetten, nieuwste tekst bovenaan, sneller knippen ([#169](https://github.com/govchat-nl/govchat-nl/pull/169))
- Transcriptie-app: vergaderingen opnemen, uitschrijven en notuleren ([#167](https://github.com/govchat-nl/govchat-nl/pull/167))
- LibreChat v0.8.9: projectinstructies en -bestanden via de n8n-orchestrator (opt-in) ([#137](https://github.com/govchat-nl/govchat-nl/pull/137))
- Update: Azure-deploymentnamen voor Terra/Sol via env in plaats van in de repo ([#162](https://github.com/govchat-nl/govchat-nl/pull/162))
- Versimpelaar: altijd leveren in plaats van 'Niet veilig afgerond', plus UX-verbeteringen ([#144](https://github.com/govchat-nl/govchat-nl/pull/144))
- Support macro-enabled Excel uploads and larger documents ([#78](https://github.com/govchat-nl/govchat-nl/pull/78))
- Simplify MCP hub to native n8n workflows with JEMS and verified Entra rights ([#47](https://github.com/govchat-nl/govchat-nl/pull/47))
- Fix OpenBesluitvorming: expliciete filters, ingest-statistieken en zoekbevestiging ([#51](https://github.com/govchat-nl/govchat-nl/pull/51))
- OpenBesluitvorming: exacte metadata-statistieken en synchronisatiestatus in chat ([#48](https://github.com/govchat-nl/govchat-nl/pull/48))
- OpenBesluitvorming: robuuste ingest, metadata, refresh en serveroverdracht ([#45](https://github.com/govchat-nl/govchat-nl/pull/45))
- Add opt-in TOPdesk knowledge-item search and ingestion ([#18](https://github.com/govchat-nl/govchat-nl/pull/18))
- Consolidate Compose stack and default tool cards
- docs+workflows: update beleidskompas/transcriptie and publish status note
- Add new workflows for transcription and title generation
- Add orchestrator management features and update dashboard layout
- Delete docker-compose.yaml
- Update docker-compose.govchat.yaml
- Create .env.example
- Create docker-compose.yml

Daarnaast 31 interne wijzigingen (onderhoud, tests en CI); zie de git-geschiedenis.
