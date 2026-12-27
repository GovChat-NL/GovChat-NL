# GovChat-NL in je eigen monitoring

Wil je GovChat-NL opnemen in de monitoring van je organisatie, dan kun je cijfers ophalen in het Prometheus-formaat: hoe druk het is, hoe lang antwoorden duren, welke onderdelen fouten geven en wanneer er iets misgaat. Dat werkt met Prometheus en Grafana, en met elk ander systeem dat dit formaat leest (zoals Zabbix, Datadog of een OpenTelemetry Collector met een Prometheus-receiver).

De [statuspagina](statuspagina.md) laat zien of de onderdelen nu werken. Dit document gaat over cijfers door de tijd en over meldingen in je eigen monitoring. Het [overzicht van gebruik en kosten](inzicht-gebruik.md) is bedoeld voor bestuur en budget, niet voor monitoring.

Alles staat standaard uit.

## Welke cijfers er zijn

| Bron | Wat | Aanzetten |
| --- | --- | --- |
| GovChat Admin | Verzoeken, antwoordtijden en fouten van het beheerpaneel en de apps (chat-koppelingen, Vertaler, Versimpelaar, Vergelijken, Anonimiseren, Transcriptie, Beleidskompas), mislukte taken per foutcode, geheugen | `GOVCHAT_METRICS_ENABLED` of GovChat Admin → Status, plus `GOVCHAT_METRICS_TOKEN` |
| n8n | Workflows, uitvoeringen, wachtrij en het Node.js-proces van n8n | `N8N_METRICS=true` |
| LiteLLM | Verzoeken, tokens, kosten, wachttijd en fouten per model en leverancier | De Prometheus-callback in `litellm/config.yaml` (zie hieronder) |

De metrics van GovChat Admin:

| Metric | Soort | Labels | Betekenis |
| --- | --- | --- | --- |
| `govchat_http_requests_total` | teller | `part`, `method`, `status` | Verzoeken per onderdeel, methode en statusklasse (`2xx`, `4xx`, `5xx`) |
| `govchat_http_request_duration_seconds` | histogram | `part` | Antwoordtijd per onderdeel |
| `govchat_errors_total` | teller | `source`, `part` | Fouten met een [referentiecode](referentiecodes.md): op de server, in de browser van de gebruiker of in een taak |
| `govchat_task_failures_total` | teller | `part`, `code` | Mislukte taken van de apps per foutcode, zoals `PROVIDER_TIMEOUT` |
| `govchat_admin_build_info` | gauge | `version` | Versie van GovChat-NL |
| `govchat_admin_start_time_seconds` | gauge | | Starttijd; een sprong betekent een herstart |
| `govchat_admin_resident_memory_bytes`, `govchat_admin_heap_used_bytes` | gauge | | Geheugengebruik |
| `govchat_admin_event_loop_delay_seconds` | gauge | | Vertraging van de event loop; hoog betekent dat het beheerpaneel overbelast is |

`part` is altijd een van deze vaste waarden: `chat`, `vertaler`, `versimpelaar`, `anonimiseren`, `alt-teksten`, `vergelijken`, `transcriptie`, `beleidskompas`, `start`, `beheer` of `overig`.

## Privacy

- Er komen geen paden, id's van gesprekken of documenten, namen, e-mailadressen, referentiecodes, IP-adressen of gespreksinhoud in een metric van GovChat Admin. Paden worden ingedeeld in een vast onderdeel; foutcodes zijn vaste codes uit de code van GovChat-NL.
- GovChat Admin bewaart de cijfers alleen in het geheugen; na een herstart beginnen de tellers opnieuw bij nul. Prometheus kan daar mee omgaan.
- **LiteLLM** zet standaard ook het gebruikers-id van LibreChat als label `end_user` in zijn metrics. Zet daarom `disable_end_user_cost_tracking_prometheus_only: true` in `litellm_settings` (zie hieronder). Dan staan er alleen modellen, leveranciers en gehashte sleutels in.

## Aanzetten

1. Maak een sleutel en zet hem in `.env`, samen met de schakelaar:

   ```sh
   echo "GOVCHAT_METRICS_TOKEN='$(openssl rand -hex 32)'" >> .env
   ```

   Zet `GOVCHAT_METRICS_ENABLED='true'` in `.env`, of zet in GovChat Admin onder **Status → Eigen monitoring** het vinkje aan. Wat je in het beheerpaneel opslaat, gaat voor `.env` en werkt zonder herstart. De sleutel staat alleen in `.env`.

2. Maak het beheerpaneel opnieuw aan: `docker compose up -d --force-recreate govchat-overlay-admin`.

3. Wil je ook de cijfers van n8n, zet dan `N8N_METRICS='true'` in `.env` en maak n8n opnieuw aan. n8n biedt ze aan op poort 5678, alleen op het Docker-netwerk: de beheeringang van n8n geeft op `/metrics` bewust niets terug.

4. Wil je ook de cijfers van LiteLLM, voeg dan dit toe aan `litellm/config.yaml` en maak LiteLLM opnieuw aan:

   ```yaml
   litellm_settings:
     callbacks: ["prometheus"]
     disable_end_user_cost_tracking_prometheus_only: true
   ```

   LiteLLM biedt ze aan op `/metrics/` op poort 4000, zonder sleutel. Die poort is alleen bereikbaar op de server zelf en op het Docker-netwerk.

GovChat Admin geeft op `/metrics`:

- `404` als de metrics uit staan;
- `503` als ze aan staan maar `GOVCHAT_METRICS_TOKEN` leeg is;
- `401` zonder of met een verkeerde sleutel;
- de cijfers met `Authorization: Bearer <GOVCHAT_METRICS_TOKEN>`.

## Prometheus en Grafana

In [`docs/monitoring/`](monitoring/) staan voorbeelden:

- [`prometheus-scrape.yml`](monitoring/prometheus-scrape.yml): de scrape-configuratie voor GovChat Admin, n8n en LiteLLM. Zet de sleutel in een bestand en verwijs daarnaar met `credentials_file`, niet in de configuratie zelf.
- [`prometheus-alerts.yml`](monitoring/prometheus-alerts.yml): meldingen als GovChat Admin onbereikbaar is, als een onderdeel meer dan 5% serverfouten geeft, als taken herhaald mislukken, als antwoorden traag worden en als gebruikers veel fouten in de chat zien.
- [`grafana-dashboard.json`](monitoring/grafana-dashboard.json): een dashboard met verzoeken, foutpercentage en antwoordtijd per onderdeel, fouten per bron, mislukte taken en geheugen. Importeer het in Grafana via **Dashboards → Nieuw → Importeren** en kies je Prometheus-bron.

Draait Prometheus niet op hetzelfde Docker-netwerk, haal de cijfers dan op via de poort van GovChat Admin op de server zelf (`127.0.0.1:3002`) met een tunnel of een interne reverse proxy. Maak `/metrics` nooit bereikbaar via de openbare chatomgeving; nginx stuurt alleen `/govchat-api/` door naar GovChat Admin, dus dat gebeurt niet vanzelf.

Bij een melding over fouten zoek je de details op onder **Inzicht → Foutmeldingen** in GovChat Admin, met de referentiecode die gebruikers zien.

## OpenTelemetry

GovChat Admin levert geen traces. Gebruik je een OpenTelemetry Collector, lees de cijfers dan met de [Prometheus-receiver](https://github.com/open-telemetry/opentelemetry-collector-contrib/tree/main/receiver/prometheusreceiver) met dezelfde scrape-configuratie en stuur ze door naar je eigen backend.

## Instellingen

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_METRICS_ENABLED` | `false` | GovChat Admin biedt `/metrics` aan. In het beheerpaneel te wijzigen (Status). |
| `GOVCHAT_METRICS_TOKEN` | leeg | Sleutel waarmee de monitoring `/metrics` opvraagt. Alleen via `.env`. |
| `N8N_METRICS` | `false` | n8n biedt zijn eigen metrics aan op het Docker-netwerk. |

## Grenzen

- De bridge tussen LibreChat en n8n en de Python-diensten (zoals de documentverwerking en Anonimiseren) leveren nog geen eigen metrics. Hun verzoeken via GovChat Admin tellen wel mee, en problemen zie je op de [statuspagina](statuspagina.md).
- De tellers van GovChat Admin gelden per container. Draai je meerdere exemplaren, tel ze dan op in Prometheus.

## Gezondheid van de containers

Naast deze cijfers heeft elke dienst in `docker-compose.yml` een healthcheck van Docker. Je monitoring kan die status lezen met `docker inspect --format '{{.State.Health.Status}}' <container>` of via de Docker-API (bijvoorbeeld met cAdvisor of de Docker-integratie van Zabbix of Datadog). Zie [gezondheid, logboeken en geheugen](deployment-configuration.md#gezondheid-logboeken-en-geheugen) voor wat elke healthcheck controleert en hoe je geheugengrenzen en logboeken instelt.
