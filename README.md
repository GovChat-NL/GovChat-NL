
> **Opt-in Tika upload processing:** extract documents once on upload and reuse
> LibreChat's stored text as chat context, without embeddings or RAG. The repair
> includes bounded OCR resources and selective fail-closed upload handling. See
> [activation, tests and acceptance boundaries](docs/tika-upload-processing.md).
> **Repair candidate, not accepted:** three complete warm client/upload-handler
> cycles now pass; see [current repair status](docs/tika-upload-repair-status.md).
> The [retained local UI](docs/tika-local-app.md) proves document browser/storage/model
> delivery, image analysis and a scan/OCR probe; broader release acceptance remains open.

<p align="center">
  <a href="https://govchat-nl.github.io/">
    <img src="https://govchat-nl.github.io/img/banner.png" alt="GovChat-NL — AI voor de Nederlandse overheid" width="100%" />
  </a>
</p>

GovChat-NL is een open platform waarmee Nederlandse overheidsorganisaties AI-toepassingen kunnen beheren en gebruiken. De webomgeving is gebaseerd op LibreChat. Workflows en agents draaien in n8n; LiteLLM verbindt de toepassing met taalmodelaanbieders.

## Waarom GovChat-NL?

- **Chatten met taalmodellen** vanuit de GovChat-NL-webomgeving.
- **Toepassingen en agenten gebruiken** die zijn opgebouwd uit n8n-workflows, waaronder de Versimpelaar en live transcriptie.
- **Zelf de modelaanbieder kiezen** via LiteLLM, bijvoorbeeld Azure OpenAI of andere ondersteunde aanbieders.
- **Verantwoord werken met AI** met aandacht voor AI-geletterdheid en de Nederlandse overheidscontext; zie de [AI-geletterdheidshandleiding](https://govchat-nl.github.io/docs/ai-geletterdheid).
- **De toepassing zelf beheren** met Docker Compose, inclusief de configuratie, verbindingen en workflow-import.

### Inhoudelijke orkestrator-masterprompt beheren

Beheer de inhoudelijke masterprompt via **GovChat Admin → Assistent en modellen**, met veilige tekstpreview, actieve bron, opslaan en reset. Voorrang: private beheerdersoverride → omgevingsvariabele → bestaande GovChat-standaard. Beheerderswijzigingen werken vanaf het volgende verzoek; technische instructies en integraties blijven behouden. Zie [promptbeheer, beveiliging en gerichte uitrol](docs/orchestrator-prompt-management.md).

### Live aanroepen van n8n-hulpmiddelen in de chat

Wanneer een n8n-agent tijdens een gesprek een hulpmiddel gebruikt, toont LibreChat die aanroep direct als een ingebouwde kaart in de chat. De gebruiker ziet het hulpmiddel starten, de voortgang en het resultaat of de foutmelding; de gewone tekst van de assistent blijft leesbaar. Dit werkt door de samenwerking tussen de GovChat-bridge, n8n en de LibreChat-interface.

De architectuur en controlepunten staan in de uitleg over [live aanroepen van hulpmiddelen](docs/live-tool-calling.md).

### Waarschuwing onder de chatinvoer

De ingebouwde LibreChat-footer toont standaard **GovChat-NL kan fouten maken. Controleer belangrijke informatie.**
Configureer de tekst via CUSTOM_FOOTER; een expliciet lege waarde verbergt de hoofdtekst.
Er is geen aparte DOM-overlay of admin-aan/uit-schakelaar nodig. Zie [footerconfiguratie en migratie](docs/chat-disclaimer.md).

De standaard orkestrator heeft ook vijf afzonderlijk configureerbare hulpmiddelen:
de standaard n8n-rekenmachine, NOS- en L1-nieuws per RSS-categorie, feestdagen via
OpenHolidays API en tijd-/datumrekenen met tijdzones en zomer-/wintertijd.
Ze staan standaard aan en worden beheerd via GovChat Admin → Assistent en modellen →
Hulpmiddelen in de chat. Zie [configuratie, ingebruikname en tests](docs/orchestrator-utility-tools.md).

De assistent kan cijfers ook in beeld brengen als grafiek of als blok met kerncijfers. De chat tekent die zelf
uit aangeleverde gegevens, zonder externe dienst en zonder dat er code van het model wordt uitgevoerd.
Aan of uit via `N8N_ORCHESTRATOR_ENABLE_CHART` en GovChat Admin → Assistent en modellen → Hulpmiddelen in de chat (het beheerpaneel wint).
Zie [grafieken in de chat](docs/grafieken-in-de-chat.md).

De assistent kan een beschreven proces ook tekenen als procesdiagram of beslisboom. De chat tekent dat zelf
uit aangeleverde stappen en pijlen, zonder externe dienst en zonder dat er code van het model wordt uitgevoerd.
Aan of uit via `N8N_ORCHESTRATOR_ENABLE_DIAGRAM` en GovChat Admin → Assistent en modellen → Hulpmiddelen in de chat (het beheerpaneel wint).
Zie [procesdiagrammen in de chat](docs/procesdiagrammen-in-de-chat.md).

PDF- en documentbijlagen worden vóór de n8n-chatagent via Apache Tika omgezet naar
begrensde tekstcontext. Zie [documentondersteuning, veilige uitrol en regressietests](docs/chat-document-context.md).

### OpenBesluitvorming Limburg: volledige document-ingest

Een afzonderlijke, opt-in worker verwerkt volledige documenten en bijlagen met
Tika-fallback, behoud van bronmetadata, hervatbare checkpoints en duurzame retries.
Er start geen ingest of planning bij het opstarten van Compose. Zie
[de operatorhandleiding voor fresh/resume/status/retry en de begrensde livevalidatie](docs/openbesluitvorming-ingestion.md).

Exacte aantallen, jaar-/documenttypeverdelingen, metadata en synchronisatiestatus
in normale chat gebruiken een interne read-only statistics-service, los van RAG.
Zie [integratie, serverrollout en werkelijke lokale chatvalidatie](docs/openbesluitvorming-statistics-integration.md),
inclusief de expliciete backend-reviewblokkade voor volledige schemadiscovery.

## Verbonden systemen

| Systeem | Rol binnen GovChat-NL |
| --- | --- |
| [LibreChat](https://www.librechat.ai/) | Webomgeving voor gesprekken, bestanden en agents. |
| [GovChat-bridge voor n8n](https://github.com/GovChat-NL/n8n-openai-bridge) | Verbindt LibreChat via een OpenAI-compatibele koppeling met n8n en geeft gebeurtenissen van hulpmiddelen terug voor de live kaarten. |
| [n8n](https://n8n.io/) | Voert agenten, hulpmiddelen en andere geautomatiseerde workflows uit. De meegeleverde workflows worden bij het starten ingeladen. |
| [LiteLLM](https://github.com/BerriAI/litellm) | Verbindt GovChat-NL en n8n met de gekozen taalmodellen. |
| [OpenBesluitvorming](https://github.com/ontola/openbesluitvorming) · [website](https://openbesluitvorming.nl/) | Project voor het ontsluiten en doorzoeken van openbare besluitvormingsinformatie; GovChat-workflows kunnen hierop aansluiten. |
| [TOPdesk Knowledge Base](https://www.topdesk.com/) | Generieke workflows om directe kinderen van een gekozen hoofdkennisitem in Qdrant te indexeren en semantisch te bevragen. Zie de [configuratiehandleiding](docs/topdesk-knowledge-items.md). |
| Microsoft Entra ID | Optionele SSO-koppeling; vereist inrichting voor de eigen organisatie. |

## Optional central document library

The library is disabled by default and has no public backend port. Deployment
requires explicit overlays/profiles and a private durable state location; folder
watching is a separate opt-in. A dedicated n8n workflow coordinates ingestion and
logs safe attempt metadata; version-bound LLM summaries accompany catalog titles.
See the [operator guide](docs/document-library.md),
[user guide](docs/document-library-user-guide.md), and
[safe environment example](.env.document-library.example). No broad workflow
bootstrap or production deployment is required for configuration tests.

Bronnen uit de kennisbank staan als klikbaar kaartje in de chat en openen in een leespaneel naast het gesprek.
Het paneel toont het echte PDF-bestand en de aangehaalde passage. Stel dit in via `DOCUMENT_LIBRARY_SOURCE_LINKS` en
`DOCUMENT_LIBRARY_SOURCE_ORIGINALS` of GovChat Admin → Documenten → Bronnen in de chat; het adminpaneel gaat voor. Zie [klikbare bronnen](docs/kennisbank-bronnen-in-chat.md).

## Apps en workflows

De installatie bevat onder andere workflows voor:

- **Versimpelaar** — eigen app voor B1/B2, documentupload, bron/resultaatvergelijking en persoonlijke servergeschiedenis. Zie [gebruik, privacy en frontendintegratie](docs/versimpelaar.md). Andere agents en chats kunnen de Versimpelaar gebruiken via een [MCP-server](docs/versimpelaar-mcp.md).
- **Vertaler** — eigen app die tekst en documenten vertaalt, met controle op getallen en beschermde woorden en een persoonlijke geschiedenis. Talen, model, limieten en bewaartermijn zijn instelbaar via `VERTALER_*` in [`.env.example`](.env.example) en via GovChat Admin → Vertaler; het paneel gaat voor. Zie [docs/vertaler.md](docs/vertaler.md).
- **Anonimiseren (Woo)** — eigen app die persoonsgegevens en andere Woo-weigergronden in een PDF, Word-document, e-mail of afbeelding voorstelt, de gebruiker laat beoordelen en een gelakte PDF met inventarislijst levert. Scans en afbeeldingen worden gelezen met tekstherkenning. Detectie en tekstherkenning draaien in een eigen container binnen de omgeving; de app staat standaard uit. Soorten gegevens, uitvoer, limieten en bewaartermijn zijn instelbaar via `ANONIMISEREN_*` in [`.env.example`](.env.example) en via GovChat Admin → Anonimiseren; het paneel gaat voor. Zie [docs/anonimiseren.md](docs/anonimiseren.md).
- **Toegang per groep of gebruiker** — bepaal per app wie hem mag gebruiken, bijvoorbeeld met groepen of app-rollen uit Entra ID of met losse e-mailadressen. Instelbaar via `GOVCHAT_APP_ACCESS_*` in [`.env.example`](.env.example) en via GovChat Admin → Toegang; het paneel gaat voor. Zie [docs/toegang-tot-apps.md](docs/toegang-tot-apps.md).
- **Statuspagina** — beheerders zien in GovChat Admin → Status of de chat, de taalmodellen, de workflows, de documentverwerking en de kennisbank bereikbaar zijn. Geen eigen instellingen; de pagina volgt de adressen die de stack al kent. Zie [docs/statuspagina.md](docs/statuspagina.md).
- **Wijzigingslogboek** — GovChat Admin → Logboek toont aanmeldingen, mislukte aanmeldingen en elke wijziging in het beheerpaneel, met tijdstip, route, uitkomst, sessiecode en adres, zonder de inhoud. Geen eigen instellingen. Zie [docs/wijzigingslogboek.md](docs/wijzigingslogboek.md).
- **Live transcriptie** — zet audio om naar tekst via de geconfigureerde spraak- en modeldiensten. Gebruikers kunnen de presentatie of agenda toevoegen, zodat namen en vaktermen beter worden herkend en notulen de opbouw volgen. Zie [docs/transcriptie.md](docs/transcriptie.md).
- **Verder in een andere app** — bij een resultaat in de Versimpelaar, de Vertaler of Transcriptie, en onder een antwoord in de chat, neemt de gebruiker de tekst met één klik mee naar de chat of een andere app. Het menu volgt de apps uit GovChat Admin → Apps. Zie [docs/verder-in-apps.md](docs/verder-in-apps.md).
- **Afbeeldingsgeneratie** — optioneel in te schakelen.
- **OpenBesluitvorming** — workflows voor zoeken en werken met besluitvormingsinformatie; de organisatie configureert zelf de gegevensbron en toegang.
- **TOPdesk Knowledge Base** — optionele workflows voor ingest en semantisch zoeken van kennisitems. De zoekflag koppelt de tool aan de orchestrator; toegang vereist daarnaast de optionele Graph/OBO-service en een verse exacte bedrijfscontrole (standaard Provincie Limburg). Zonder controleservice weigert TOPdesk retrieval; ingest wordt niet automatisch geactiveerd. Zie [TOPdesk-kennisitems instellen](docs/topdesk-knowledge-items.md) en [bedrijfsautorisatie activeren](docs/topdesk-company-graph-security.md).
- **Beleidskompas** — ondersteunt beleidsafwegingen in vier stappen (SiS 4.0), op een eigen pagina. Stap 1 is uitgewerkt, de andere stappen zijn in ontwikkeling.

Na het inloggen komt de gebruiker op een startscherm. Daar kan hij direct een vraag typen die in een nieuwe chat opent, een app kiezen of verdergaan met recent werk. Via het app-menu rechtsboven (ook met Ctrl+K) wisselt hij tussen de apps. Het vraagveld, de voorbeeldvragen, het blok met opgeslagen opdrachten (standaard uit), het blok "Begin met een document" (standaard uit), het blok "Onderwerpen die je volgt" (standaard uit), het blok "Actielijsten uit je vergaderingen" (standaard uit), het blok met recent werk en de tegels zijn instelbaar via `GOVCHAT_START_*` in [`.env.example`](.env.example) en via GovChat Admin → Apps; het paneel gaat voor. Zie [Apps in het menu en op het startscherm](docs/apps-en-startscherm.md).

## Snel starten

1. Installeer Docker Engine met de Compose-plugin.
2. Maak een lokale `.env` op basis van [`.env.example`](.env.example) en vul sterke, unieke wachtwoorden, tokens en providergegevens in. Deel of commit dit bestand niet. Draai daarna `scripts/migrate-function-tokens.sh`: dat geeft elke interne functie een eigen token (zie [Interne tokens](docs/interne-tokens.md)).
3. Haal de GovChat-bridge op naast deze repository:

   ```sh
   git clone --depth 1 --branch main https://github.com/GovChat-NL/n8n-openai-bridge.git ../n8n-openai-bridge-main
   ```

4. Controleer de Compose-instellingen en start de toepassing:

   ```sh
   docker compose --env-file .env config --quiet
   docker compose --env-file .env up -d
   ```

De [`Makefile`](Makefile) bundelt de gebruikelijke commando's, zoals `make up` om de toepassing te starten. Met `make help` zie je ze allemaal.

Lees daarna de [omgevingsvariabelen](https://govchat-nl.github.io/docs/handleidingen/librechat-omgevingsvariabelen), de [snelle start](https://govchat-nl.github.io/docs/handleidingen/librechat-pre-release) en het [overzicht van de containers](docs/services.md). Open poorten, SSO, secrets, gegevensbewaring en back-ups moeten bij de eigen organisatie-inrichting passen.

De drie configureerbare huisstijlopties en het plaatsen van eigen logo's staan in [Branding configureren](docs/BRANDING.md).

De titel, beschrijving en optionele previewafbeelding voor gedeelde links zijn
instelbaar via [`APP_TITLE`](.env.example:36), [`APP_DESCRIPTION`](.env.example:39)
en [`APP_IMAGE_URL`](.env.example:42). Zie [Linkpreviews configureren](docs/LINK_PREVIEWS.md)
voor defaults, configuratievoorbeelden en het verversen van externe previewcaches.

De LibreChat-overrides en de instelbare Nederlandse vertalingen staan in het [overzicht van overrides](docs/OVERRIDES.md) en [Nederlandse vertalingen](docs/TRANSLATIONS.md). De vertaaloverride staat standaard aan en kan met [`LIBRECHAT_NL_TRANSLATIONS_ENABLED`](.env.example:11) op `false` worden uitgezet.

### Eigen deployment zonder broncode-afwijkingen

Ingress-hostnamen en bindadres, vertrouwde proxies, dataroot, bestaand Docker-netwerk,
database-image, bridge-buildcontext, SSO/adminrolmapping en beheer-subpaden zijn
configureerbaar. Optionele Compose-bestanden voegen SSO-only beleid en
localhost-beheeradapters toe zonder installatiegegevens in de repo op te nemen.
Zie [deploymentconfiguratie](docs/deployment-configuration.md) voor opties, veilige
defaults, migratie van lokale overrides en de bijbehorende tests.

## Documentatie en bijdragen

- [GovChat-NL-documentatie](https://govchat-nl.github.io/)
- [Architectuur](https://govchat-nl.github.io/docs/architectuur/librechat)
- [Containeroverzicht](docs/services.md)
- [GovChat Admin: indeling van het beheerpaneel](docs/beheerpaneel.md)
- [Een bestaande installatie bijwerken](UPGRADE.md)
- [LibreChat-overrides](docs/OVERRIDES.md)
- [Nederlandse LibreChat-vertalingen](docs/TRANSLATIONS.md)
- [Bijdragen aan GovChat-NL](CONTRIBUTING.md)
- [Een app aansluiten op GovChat](docs/apps/aansluiten.md)
- [Bijdragen aan agents en workflows](agents/CONTRIBUTING.md)
- [Werkregels voor bijdragers en AI-assistenten](AGENTS.md)
- [Kwaliteit en beveiliging van de repository](docs/kwaliteit-en-beveiliging.md)
- [Interne tokens: één token per functie](docs/interne-tokens.md)
- [Serverspecifieke instellingen: één vaste plek](docs/serverspecifieke-instellingen.md)
- [Images uit CI gebruiken in plaats van op de server bouwen](docs/images-uit-ci.md)
- [Migraties bij het bijwerken](docs/migraties.md)
- [Workflows gericht laden en bewust uitzetten](docs/workflows-gericht-laden.md) (`N8N_DISABLED_WORKFLOWS` en GovChat Admin → Orchestrator; het beheerpaneel wint)
- [Instellingen van GovChat Admin vergelijken tussen servers](docs/instellingen-vergelijken.md)
- [End-to-end tests van de hele keten](tests/e2e/README.md)
- [Een kwetsbaarheid melden](SECURITY.md)
- [Bridge voor n8n](https://github.com/GovChat-NL/n8n-openai-bridge)

De oude OpenWebUI-installatie staat in [GovChat-NL-legacy](https://github.com/GovChat-NL/GovChat-NL-legacy). Gesprekken, accounts en configuratie uit die installatie worden niet automatisch naar LibreChat overgezet.
# Chatweergavenaam

De publieke orkestratornaam is configureerbaar via N8N_ORCHESTRATOR_DISPLAY_NAME en GovChat Admin → Assistent en modellen.
Adminoverride gaat vóór omgeving en generieke standaard; reset verwijdert de override. Dit verandert geen model-ID of masterprompt.
Zie [naambeheer en veilige uitrol](docs/orchestrator-display-name.md).

Gebruikers kiezen in de chat tussen **Luna**, **Terra** en **Sol** (elk een LiteLLM-model achter dezelfde orkestrator).
Beheer via GovChat Admin → Assistent en modellen → Modelkeuze, met `GOVCHAT_MODEL_*` en `N8N_ORCHESTRATOR_MODEL_*` als standaard.
Zie [modelkeuze](docs/orchestrator-model-choice.md).

# Office-documenten

De assistent kan op verzoek een **Word-document**, een **PowerPoint-presentatie** of een **Excel-werkmap** maken. Het bestand verschijnt in de
chat als bestandskaart, met een voorbeeld van de inhoud en een downloadknop. Beheerders voegen sjablonen in de eigen
huisstijl toe en bepalen per bestandstype of een sjabloon optioneel of verplicht is. Standaardwaarden via
`GOVCHAT_OFFICE_WORD_ENABLED`, `GOVCHAT_OFFICE_WORD_TEMPLATE_MODE`, `GOVCHAT_OFFICE_POWERPOINT_ENABLED`,
`GOVCHAT_OFFICE_POWERPOINT_TEMPLATE_MODE`, `GOVCHAT_OFFICE_EXCEL_ENABLED`, `GOVCHAT_OFFICE_EXCEL_TEMPLATE_MODE` en
`GOVCHAT_OFFICE_FILE_TTL_HOURS`; GovChat Admin → Office-documenten gaat voor.
Zie [Office-documenten laten maken](docs/office-documenten.md).

# Mededeling aan gebruikers

Beheerders tonen een korte mededeling boven de chat, het startscherm en de apps, bijvoorbeeld bij gepland onderhoud of
een storing. Er zijn drie soorten (informatie, waarschuwing, storing), een optionele link en een begin- en eindtijd.
Standaardwaarden via `GOVCHAT_ANNOUNCEMENT_*` in [`.env.example`](.env.example); GovChat Admin → Mededeling gaat voor en
werkt zonder herstart. Zie [mededelingen aan gebruikers](docs/mededelingen.md).

# Spraak-naar-tekst

De microfoonknop in de chat herkent standaard **Nederlands** (`nl-NL`). Kies een andere standaardtaal via
`GOVCHAT_STT_DEFAULT_LANGUAGE` of GovChat Admin → Overzicht → Spraak-naar-tekst; het adminpaneel gaat voor.
Een taal die een gebruiker zelf kiest in de spraakinstellingen blijft gelden.
Zie [standaardtaal voor spraak-naar-tekst](docs/speech-to-text-language.md).

# Rondleiding voor nieuwe gebruikers

Bij het eerste bezoek licht een **rondleiding** de belangrijkste knoppen van de chat één voor één uit, met uitleg en
een knop om over te slaan. Ze sluit af met een paar controlevragen over werken met AI. Gebruikers starten haar opnieuw
via het accountmenu. De rondleiding onthoudt per gebruiker welke stappen hij heeft gehad: ze komt niet terug op een
ander apparaat, en een functie die later bij komt of voor iemand aan gaat, krijgt alleen een korte uitleg met het label
Nieuw. Stel dit in via `GOVCHAT_TOUR_MODE` en `GOVCHAT_TOUR_QUIZ` of GovChat Admin → Dashboard →
Rondleiding; het adminpaneel gaat voor. De teksten en de vragen pas je in het adminpaneel aan je eigen organisatie aan. Zie [rondleiding voor nieuwe gebruikers](docs/rondleiding.md).

## Licentie

GovChat-NL is beschikbaar onder de [European Union Public Licence v. 1.2](LICENSE) (EUPL-1.2).
Onderdelen van derden, zoals LibreChat en n8n, houden hun eigen licentie.

Per bestand staat vast welke licentie geldt, volgens de [REUSE-standaard](https://reuse.software). De uitzonderingen
op de EUPL-1.2 staan in [`REUSE.toml`](REUSE.toml) en de licentieteksten in [`LICENSES/`](LICENSES/):

- `agents/` valt onder Apache-2.0, omdat die map uit een eigen repository met die licentie komt.
- Het Nederlandse OCR-taalmodel in `services/tika/` valt onder Apache-2.0 (tesseract-ocr/tessdata).
- De patches in `overlay/native/` passen LibreChat aan en vallen onder de MIT-licentie van LibreChat.
- De bestanden `scripts/n8n-*.patched.js` zijn aangepaste n8n-bestanden en vallen onder de
  Sustainable Use License van n8n. Die staat gebruik binnen de eigen organisatie toe, maar beperkt commercieel aanbieden.

Voeg je een bestand toe dat niet onder de EUPL-1.2 valt, zet het dan in `REUSE.toml`. De Kwaliteitschecks controleren
dit met `reuse lint`.
