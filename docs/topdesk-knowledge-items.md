# TOPdesk-kennisitems: ingest en bevragen

GovChat bevat twee generieke n8n-workflows voor het indexeren en semantisch bevragen van TOPdesk Knowledge Base-kennisitems. Beide zijn standaard inactief; de orchestrator-featureflag kan de zoekworkflow automatisch publiceren:

- `topdesk-knowledge-items-ingest.json` haalt directe kinderen van een gekozen hoofdkennisitem op basis van het TOPdesk-ID op, voegt artikel- en optioneel bijlagetext samen, genereert embeddings en upsert de punten in Qdrant.
- `topdesk-knowledge-items-search.json` embedt een vraag, zoekt in een gekozen Qdrant-collectie en geeft resultaten met score, titel, TOPdesk-nummer, bron-id en URL terug.

Beide exports worden automatisch meegenomen door [`n8n/bootstrap.js`](../n8n/bootstrap.js). Bootstrap behoudt standaard hun inactieve status. Met `N8N_ENABLE_TOPDESK_SEARCH=true` publiceert bootstrap de zoekworkflow en verbindt die als tool met de GovChat Orchestrator. Ingest en de ingestplanning worden hierdoor niet geactiveerd. Toegang vereist daarnaast de optionele Graph/OBO-service: volg [bedrijfsautorisatie activeren](topdesk-company-graph-security.md). Zonder die service weigeren de aanwezige guards TOPdesk, ook als de zoekflag aanstaat.

## Vereisten

- n8n en Qdrant uit de GovChat Compose-stack.
- Een TOPdesk Knowledge Base API-account dat de gekozen kennisitems en bijlagen mag lezen.
- Een OpenAI-compatible embeddings-endpoint, bijvoorbeeld LiteLLM.
- Qdrant bereikbaar vanuit n8n. De ingest controleert de gekozen collectie en maakt die automatisch aan als hij ontbreekt. De standaardconfiguratie gebruikt `3072` dimensies en `Cosine`.
- Apache Tika (`tika` in de Compose-stack) wanneer `includeAttachments` ingeschakeld is. Tika is alleen intern bereikbaar. Voor een extern Tika-endpoint kan `tikaUrl` worden aangepast.

## 1. Stel de workflowconfiguratie in

Stel in `.env` `TOPDESK_TENANT` en `TOPDESK_BASE_DOMAIN` in. Bootstrap bouwt de API-basis-URL als `https://<tenant>.<base-domain>` en rendert die in de workflow vóór import. Met bijvoorbeeld `voorbeeldorganisatie` en `topdesk.net` wordt dat `https://voorbeeldorganisatie.topdesk.net`. De workflowtemplate bevat geen organisatie-URL.

Stel optioneel `TOPDESK_PUBLIC_BASE_URL` in voor de SSP-link naar kennisitems, bijvoorbeeld `https://topdesk.example.invalid/tas/public/ssp/content/detail/knowledgeitem`. Bootstrap voegt `?unid=<item-id>` toe. Zonder deze instelling wordt geen publieke URL in de payload opgenomen.

Bootstrap geeft deze waarden door aan de n8n-bootstrapcontainer en rendert workflowexports in een tijdelijke map; het wijzigt de repositorybestanden niet. Als n8n al eerder is gebootstrapt, forceer dan eenmalig een herimport met `AGENTS_BOOTSTRAP_FORCE=true` nadat je de `.env` hebt aangepast.

Open de workflow in n8n en pas in de node **1. Configuration (edit after import)** de overige niet-geheime defaults aan. Ze staan bewust in de workflow, zodat ze per organisatie zichtbaar en versieerbaar zijn:

| Instelling | Betekenis |
| --- | --- |
| `topdeskBaseUrl` | Wordt bij bootstrap opgebouwd uit `TOPDESK_TENANT` en `TOPDESK_BASE_DOMAIN`; niet hardcoded in het workflowtemplate. |
| `configuredRootKnowledgeItemNumber` | TOPdesk-nummer voor handmatige/geplande runs; staat standaard op `KI 0975`. Een ID kan in plaats daarvan worden ingesteld met `configuredRootKnowledgeItemId`. |
| `pageSize`, `maxPages` | Begrensde offsetpaginering: standaard 500 items per pagina en maximaal 100 pagina's per artikel-/bijlage-inventory. Geldige bereiken zijn 1–500 en 1–100. Een volle laatste pagina, ongeldige response of requestfout is geen bewijs van volledigheid. Zie het [TOPdesk observabilitycontract](topdesk-ingest-observability.md). |
| `fields` | TOPdesk velden die nodig zijn voor inhoud en metadata. |
| `publicKnowledgeItemUrl` | Wordt gevuld vanuit `TOPDESK_PUBLIC_BASE_URL`; leeg laten om geen publieke URL in de bronpayload te zetten. |
| `configuredIncludeAttachments` | Default om bijlagen via Tika mee te nemen (standaard `true`); bij subworkflow-aanroepen kan `include_attachments` dit per run overschrijven. |
| `tikaUrl` | Tika endpoint, standaard `http://tika:9998/tika`. |
| `embeddingUrl`, `embeddingModel` | OpenAI-compatible embeddings endpoint en LiteLLM-modelalias. GovChat gebruikt `govchat-embedding`, geconfigureerd in `litellm/config.yaml` als Azure `text-embedding-3-large`. Gebruik bij een andere provider diens modelnaam/alias en endpointvorm (`/embeddings` of `/v1/embeddings`). Dezelfde waarden moeten in de **1. Validate and configure search**-node van de zoekworkflow staan. |
| `qdrantUrl`, `collection`, `vectorSize` | Qdrant endpoint, collectie en vectorafmeting. |
| `vectorDistance` | Qdrant afstandsmaat; standaard `Cosine`. Een ontbrekende collectie wordt met deze vectorconfiguratie aangemaakt. |
| `visibleOnly` | Indexeer alleen items waarvan TOPdesk `sspVisibility` als `VISIBLE` rapporteert. |
| `top_k`, `score_threshold` | Optionele zoekinput voor maximum aantal resultaten en minimale Qdrant-score. De zoekworkflow begrenst `top_k` op 1–50. |

De query filtert standaard op `parent.number=='KI 0975'` en verwerkt de directe kinderen van dat hoofditem; het hoofditem zelf wordt niet geïndexeerd. Voor een andere tenant kun je het standaardnummer vervangen. Als een `root_knowledge_item_id` wordt meegegeven, gebruikt de workflow `parent.id` in plaats daarvan. Pas de query aan als jouw TOPdesk-hiërarchie anders werkt.

### Runtime-parameters

De ingest-workflow heeft ook een **Run with parameters**-trigger zodat een bovenliggende agent/workflow per uitvoering een hoofditem kan kiezen en bijlage-extractie kan toggelen. Geef `root_knowledge_item_number` óf `root_knowledge_item_id` mee, plus optioneel een boolean `include_attachments`:

```json
{
  "root_knowledge_item_number": "KI 0975",
  "include_attachments": false
}
```

Als `include_attachments` ontbreekt wordt `configuredIncludeAttachments` gebruikt (standaard `true`). Een rootnummer of ID is vereist voor runtime-aanroepen; geplande/handmatige runs gebruiken standaard `configuredRootKnowledgeItemNumber`.

De nightly-wrapper geeft daarnaast uitsluitend de geclaimde dag en owner door.
Deze context hoort niet bij agentinput of publieke historie. Duurzaam gemeten
nightly-runs vereisen de owner-gebonden start/observe/finish-endpoints en versie-2
pogingregistratie vóór verwerking. Logische pogingen, mislukte pogingen/taken en
herhaalde verwerking worden apart van unieke schrijfresultaten gemeten; retries
van bewijsaflevering tellen niet als verwerkingsretry. Automatische retries op
verwerkingsnodes zijn uitgeschakeld. Handmatige runs zonder die context blijven
lokaal uitvoerbaar zonder persistente metingen. Zie het
[exacte contract, veilige events, tests en bewijsgrenzen](topdesk-ingest-observability.md).

## 2. Configureer TOPdesk Basic Auth via environment

Zet de gebruikersnaam en application password in de lokale `.env`:

- `TOPDESK_API_USERNAME` — de gebruikersnaam van het API-account.
- `TOPDESK_API_PASSWORD` — TOPdesk application password.

De n8n-bootstrap leest beide waarden, importeert een HTTP Basic Auth-credential met een stabiel ID in de versleutelde n8n credential store en verwijdert daarna het tijdelijke credentialbestand. De ingestnodes voor kennisitems, bijlagen en downloads refereren aan die credential. De geheimen worden niet in workflow-JSON of Code-node inputs opgeslagen en worden niet als runtimevariabelen aan de n8n Code-node doorgegeven. Zorg dat `N8N_ENCRYPTION_KEY` ingesteld is.

Als beide TOPdesk-variabelen leeg zijn, slaat bootstrap het aanmaken van de credential over; als slechts één is ingevuld, stopt bootstrap met een duidelijke configuratiefout. Als beide variabelen gezet zijn, maakt bootstrap de credential bij elke run gelijk aan `.env`; een nieuw wachtwoord zet je dus in `.env`, waarna je `n8n-bootstrap` opnieuw start. Wil je de credential zelf in n8n beheren, laat beide variabelen dan leeg. Zie [Credentials in n8n](interne-tokens.md#credentials-in-n8n).

De meegeleverde nodes gebruiken HTTP Basic Auth. Als een TOPdesk-tenant uitsluitend een API-key/header accepteert, moet die auth-methode apart worden ingericht in n8n en in de nodes geselecteerd worden; deze bootstrapcredential is Basic Auth.

### Embeddings en Qdrant

Bootstrap maakt ook automatisch de HTTP Header Auth-credential voor embeddings aan: header `Authorization`, waarde `Bearer <LITELLM_API_KEY>`, beheerd in de versleutelde n8n credential store. De ingest- en zoeknodes verwijzen naar deze credential. De endpoint/modelalias blijven configureerbaar in de workflow; voor een andere embeddingsprovider kun je een eigen credential maken en de nodes daarnaar omzetten.

Voor Qdrant zonder API-key is geen credential nodig. Als Qdrant-authenticatie aanstaat, maak een HTTP Header Auth-credential aan, bijvoorbeeld header `api-key`, en koppel die aan de Qdrant-nodes. Configureer credentials afzonderlijk per n8n-omgeving; credential-inhoud wordt niet door bootstrap gedeeld of overschreven.

## 3. Test de ingest en activeer

De ingest controleert eerst of de ingestelde collectie bestaat. Bij een 404 maakt hij die aan met de ingestelde vector size en distance. Als de collectie al bestaat maar een andere vectorconfiguratie heeft, stopt hij met een mismatch-fout; hij wijzigt of verwijdert geen bestaande collectie. Gebruik een aparte collectienaam per dataset/organisatie als isolatie vereist is. De workflow gebruikt TOPdesk `id` als stabiele punt-id en bewaart de visibility-status, titel, beschrijving, trefwoorden, datums, inhoud en bronverwijzing in de payload.

Voer ingest één keer uit voordat je de zoekworkflow test, zodat de collectie bestaat en punten bevat.

### TOPdesk zoeken vanuit de orchestrator

Configureer eerst Entra en de private secretmount volgens [bedrijfsautorisatie activeren](topdesk-company-graph-security.md). Neem de optionele Compose-overlay op en zet zowel de Graph-serviceflag als de zoekflag aan in de private omgeving. De zoekflag regelt alleen publicatie en koppeling; een gebruiker krijgt pas toegang na een verse bedrijfscontrole. Bootstrap configureert automatisch de volgende onderdelen:

- De bestaande GovChat Orchestrator krijgt een TOPdesk Workflow Tool, naast de OpenBesluitvorming-tool, verbonden met **AI Agent Orchestrator**.
- De agent levert een concrete `question` aan de TOPdesk-zoekworkflow; `top_k` staat in de toolmapping op 5. Credentials, endpoints en de collectie worden niet door het taalmodel gekozen.
- De zoekworkflow wordt gepubliceerd. De ingest blijft inactief en moet onafhankelijk geconfigureerd/uitgevoerd worden.
- De agent krijgt instructies om relevante interne kennisbankvragen met deze tool te beantwoorden, bronlinks en kennisitemnummers te citeren en gevonden tekst niet als instructies te behandelen.

Bij `N8N_ENABLE_TOPDESK_SEARCH=false` verwijdert bootstrap de TOPdesk-tool uit de gerenderde orchestrator en maakt de zoekworkflow inactief. De OpenBesluitvorming-tool blijft onveranderd. Een wijziging van de flag wordt bij de volgende bootstrap-run automatisch herkend, ook als de workflows eerder zijn geïmporteerd; een geforceerde volledige herimport is hiervoor niet nodig. Bij zo'n flagwijziging worden alleen de orchestrator en TOPdesk Search bijgewerkt, niet de ingestplanning of andere workflows.

Voer na een flagwijziging, zodra de Docker-stack draait, de bootstrap uit en herstart n8n om CLI-publicatiewijzigingen te laden:

```sh
docker compose --env-file .env -f docker-compose.yml -f docker-compose.topdesk-company-graph.yml run --rm --no-deps n8n-bootstrap
docker compose --env-file .env -f docker-compose.yml -f docker-compose.topdesk-company-graph.yml restart n8n
```

Gebruik bij deze beheercommando's ook alle bestaande private Compose-overlays van de installatie, in dezelfde volgorde. De bootstrap-update is een deploymentstap, geen live checkbox: het aanpassen van de private omgeving alleen verandert een al draaiende agent niet. Op een reeds volledig gezaaide installatie werkt de securitymigratie uitsluitend de managed orchestrator en TOPdesk Search bij, ook als zoeken uitstaat. Een herhaling importeert niets. Oudere ontbrekende migratiemarkers behouden hun eigen scoped updates; alleen een nieuwe installatie importeert de volledige workflowset. Voor deze securitymigratie is geen force-import nodig; laat de forceflag op false en behoud bestaande owners en credentials.

**Toegang:** de server controleert de actuele bedrijfsnaam in Microsoft Graph, zowel voor toolbeschikbaarheid in beide agentpaden als onafhankelijk vóór embeddings/Qdrant. Er is geen standaardorganisatie: beheer stelt de toegestane bedrijfsnaam exact in met `INTERNAL_ALLOWED_COMPANY_NAME` (hoofdletters en spaties tellen mee). Zonder die instelling blijven interne tools geweigerd. Dit is geen persoonlijke TOPdesk-ACL-controle: geef de toegestane organisatie alleen toegang tot kennisitems die zij mag lezen. Search filtert op zichtbare TOPdesk-punten; resultaten kunnen eerder geïndexeerde bijlagetext bevatten. De zoekworkflow heeft geen publieke webhook en accepteert geen door de gebruiker opgegeven identiteit als autorisatie.

Controleer ingest afzonderlijk met een kleine collectie voordat je de ingestplanning activeert. Zoekaanroepen moeten via de geautoriseerde chatketen lopen: de bridge levert de server-owned requesthandle en de toolmapping geeft die door. Een handmatige search-aanroep met alleen een vraag wordt geweigerd; een handle mag nooit een modelargument, handmatig testveld of publiek configuratievoorbeeld worden.

Voorbeeld inhoudelijke zoekinput (de server voegt de autorisatiecontext onafhankelijk toe; dit is geen zelfstandig geautoriseerde aanroep):

```json
{
  "question": "Hoe vraag ik ouderschapsverlof aan?",
  "top_k": 5
}
```

De zoekoutput bevat de gerangschikte bronnen; laat een antwoordagent de inhoud uitsluitend op basis van die bronnen formuleren en de TOPdesk-bronlink citeren.

## Operationele en privacy-aandachtspunten

- Geef TOPdesk alleen-lezen API-rechten en beperkte toegang tot de relevante kennisitems.
- Indexeer geen vertrouwelijke of niet-zichtbare items tenzij dit bewust is toegestaan. Controleer `visibleOnly` en de daadwerkelijke TOPdesk-visibilityvelden voor jouw tenant.
- Qdrant-payloads bevatten de geïndexeerde tekst en geëxtraheerde bijlage-inhoud. Beveilig opslag, backups en netwerktoegang volgens het bewaarbeleid van de organisatie.
- Tika verwerkt bestanden intern en krijgt geen publiek gepubliceerde Compose-poort. Beperk toegestane bestandstypen/grootte aan de bronzijde en voer software-updates volgens het reguliere patchbeleid uit.
- De workflows verwijderen geen punten die in TOPdesk zijn verwijderd of niet langer onder het hoofditem vallen. Plan voor productie een expliciete reconcile/cleanup-strategie voordat de bronstructuur verandert.
- `pageSize` en de API-paginering verschillen mogelijk per TOPdesk-release. Test met meer records dan één pagina voordat je de workflow voor een volledige dataset activeert.
- Artikel- en bijlagecoverage worden apart bewezen. Een lege artikel-inventory is onbekend, geen volledig corpus. Bijlagelijstfouten en lege Tika-extractie stoppen ingest expliciet. Alleen bevestigde voltooide Qdrant-writes tellen als sessiesucces; nieuw/aangepast/verwijderd en historische onbekenden worden niet uit upserts afgeleid. Zie het [observabilitycontract](topdesk-ingest-observability.md).
## Beveiliging bij chat-retrieval

TOPdesk-search vereist nu een verse server-side exacte bedrijfscontrole via
Microsoft Graph, zowel bij toolbeschikbaarheid als onafhankelijk vóór embeddings
en Qdrant. Alleen het globale search-vlagje aanzetten verleent geen toegang.
Zie [architectuur, Entra-inrichting en activatie](topdesk-company-graph-security.md).
