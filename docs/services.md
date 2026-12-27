# Containers in de GovChat-NL-installatie

De hoofdconfiguratie staat in [`docker-compose.yml`](../docker-compose.yml). Met `COMPOSE_PROFILES='volledig'` (de standaard in `.env.example`) start Compose de containers hieronder. Zonder profiel start alleen de kern; welke containers dat zijn en welke profielen er zijn, staat in [Kern en profielen](kern-en-profielen.md).

De demo (`make demo`) start de kern plus één extra container, `govchat-demo-model`: een nepmodel met vaste voorbeeldantwoorden. Die staat in `demo/docker-compose.demo.yml` en draait nooit in een echte installatie. Zie [Demo zonder sleutels](demo.md).

## Standaard gestart (profiel `volledig`)

| Container | Functie |
| --- | --- |
| `librechat` | Webomgeving voor gesprekken, bestanden en agents. |
| `librechat-proxy` | Ontvangt webverkeer en levert de LibreChat-overlay uit `overlay/src/`. |
| `admin-panel` | Beheerpaneel van LibreChat. |
| `n8n-openai-bridge` | Verbindt LibreChat met n8n en geeft live toolgebeurtenissen terug aan de webomgeving. |
| `n8n` | Voert workflows en agents uit. |
| `n8n-runners` | Voert JavaScript-taken voor n8n uit. |
| `n8n-bootstrap` | Laadt de workflows uit `agents/n8n/workflows/` eenmalig in n8n. |
| `litellm` | Verbindt LibreChat en n8n met de ingestelde taalmodellen. |
| `litellm-postgres` | Slaat de gegevens van LiteLLM op. |
| `n8n-postgres` | Slaat n8n-gegevens en -instellingen op. |
| `mongodb` | Slaat de gegevens van LibreChat op. |
| `redis` | Levert sessie- en cacheopslag voor LibreChat. |
| `meilisearch` | Ondersteunt het zoeken binnen LibreChat. |
| `qdrant` | Interne vectoropslag voor de daarvoor ingerichte workflows. De container heeft geen gepubliceerde hostpoort. |
| `tika` | Interne Apache Tika-service die tekst haalt uit bijlagen in de chat (zoals PDF en Office-bestanden) en uit TOPdesk-kennisitembijlagen. De container heeft geen gepubliceerde hostpoort; zie [`chat-document-context.md`](chat-document-context.md) en [`topdesk-knowledge-items.md`](topdesk-knowledge-items.md). |
| `openbesluitvorming-statistics` | Interne, alleen-lezen dienst die aantallen uit de OpenBesluitvorming-collectie levert voor de chat. Start nooit een ingest. Stel de collectie in met `OBV_STATS_*` in `.env`; zie [`openbesluitvorming-statistics-integration.md`](openbesluitvorming-statistics-integration.md). |
| `govchat-retention` | Ruimt gegevens op volgens het ingestelde bewaarbeleid; zie [`retention-policy.md`](retention-policy.md). Voert ook AVG-verzoeken uit het beheerpaneel uit; zie [`avg-verzoeken.md`](avg-verzoeken.md). |
| `n8n-log-pruner` | Beperkt de bewaartermijn en omvang van n8n-logbestanden. |
| `librechat-permissions` | Eenmalige voorbereiding van de rechten op gegevensmappen. |
| `librechat-seed-admin` | Hulpprogramma voor de eerste beheerder in een lokale testomgeving; alleen actief wanneer de ontwikkelinstelling is ingeschakeld. |

Elke container die blijft draaien heeft een healthcheck, een begrensd containerlogboek en een geheugengrens; zie [gezondheid, logboeken en geheugen](deployment-configuration.md#gezondheid-logboeken-en-geheugen).

## Optionele profielen

| Profiel | Extra container(s) | Gebruik |
| --- | --- | --- |
| `rag` | `pgvector`, `rag-api` | Optionele documentzoekfunctie. |
| `admin` | `pgvector`, `pgadmin` | Beheer van de optionele RAG-database. |
| `admin-overlay` | `govchat-overlay-admin` | GovChat Admin: beheer van de orkestrator, de apps en de Office-documenten, en de backend van de apps Versimpelaar, Vertaler, Vergelijken en Transcriptie. Nodig zodra je die apps of de utility-tools van de assistent gebruikt. De poort (`GOVCHAT_OVERLAY_ADMIN_PORT`, standaard 3002) is alleen op `127.0.0.1` bereikbaar. |
| `openbesluitvorming-ingest` | `openbesluitvorming-ingest` | Eenmalige of geplande ingest van raadsinformatie; zie [`openbesluitvorming-ingestion.md`](openbesluitvorming-ingestion.md). |
| `openbesluitvorming-test` | `openbesluitvorming-test-restore` | Zet lokale testdata terug; alleen voor een testomgeving. |

Een profiel start je alleen wanneer de bijbehorende functie is ingericht. Bijvoorbeeld:

```sh
docker compose --env-file .env --profile rag up -d
```

## Gegevens en netwerk

De containers verbinden elkaar via interne Docker-netwerken. Stel alleen de gebruikersinterface en expliciet benodigde beheerroutes beschikbaar. Publiceer databases, n8n en LiteLLM niet rechtstreeks op het internet. De hostpaden, geheimen, proxyinstellingen en back-upafspraken verschillen per organisatie; controleer die vóór ingebruikname.
