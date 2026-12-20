# Deploymentconfiguratie zonder lokale broncodepatches

Internal/External routing and MCP use an explicit company policy with no organization
or server defaults. See [internal company deployment and scoped migration](internal-company-deployment.md)
before intentionally migrating existing private values. The historical TOPdesk Graph
overlay also supports internal policy with TOPdesk disabled; it is never implicitly enabled.

The [Tika upload-processing overlay](tika-upload-processing.md) is opt-in, not a
deployment default. It adds a dedicated upload parser without replacing the shared
ingestion parser. Keep generated configurations and operational overlays private;
authenticated deployment acceptance is separate from isolated contract tests.

Instellingen horen in een private `.env` of `docker-compose.local.yml`, niet in
de gedeelde broncode. Leg de lijst met Compose-bestanden vast met `COMPOSE_FILE`
in `.env`; zie [serverspecifieke instellingen](serverspecifieke-instellingen.md). `.env`, `*.local.yml` en `nginx/*.local.conf`/`*.local.geo`
worden genegeerd door Git. Reeds getrackte bestanden worden door een ignore-regel
niet beschermd: controleer altijd de volledige staged diff vóór een commit.
Publiceer geen secrets, tenant/client-ID's, interne hostnamen, ingress-adressen,
browserstates, databasebestanden of deploymentlogs.

## Configuratie controleren

`make up` controleert `.env` voordat de stack start, en stopt bij een fout. Hetzelfde kan los, zonder iets te starten of te wijzigen:

```sh
make controleer-config
```

De controle meldt per variabele:

- **ontbreekt**: een verplichte waarde is leeg. Sommige zijn alleen verplicht in samenhang, bijvoorbeeld `OPENID_CLIENT_SECRET` als `ENTRA_TENANT_ID` is ingevuld, of `POSTGRES_PASSWORD` als het profiel `rag` aan staat (`COMPOSE_PROFILES`);
- **staat nog op de voorbeeldwaarde**: een geheim is gelijk aan de waarde uit `.env.example` of bevat `change_me`;
- **ongeldig formaat**: geen adres (`https://…`), geen getal, geen `true`/`false`, geen e-mailadres, geen geldige JSON, of een sleutel met de verkeerde lengte (zoals `CREDS_KEY`, precies 64 hexadecimale tekens);
- **past niet bij een andere instelling**: bijvoorbeeld `AZURE_OPENAI_API_BASE` zonder `AZURE_OPENAI_API_KEY`;
- **onbekend**: een variabele die nergens in `.env.example` of de Compose-bestanden voorkomt. Vaak is dat een typfout.

Fouten stoppen `make up`; waarschuwingen niet. Een waarschuwing krijg je bijvoorbeeld als niemand kan inloggen (geen SSO en geen testaccount) of als er geen taalmodel is aangesloten. De uitvoer noemt alleen namen, nooit een waarde, zodat je hem veilig kunt delen.

Wil je toch starten, bijvoorbeeld omdat je een onderdeel bewust nog niet gebruikt: `make up CONFIG_NEGEREN=1`. Gebruik je zelf `docker compose up`, draai de controle dan eerst los.

De regels staan in [`env-regels.json`](../env-regels.json), naast `.env.example`. Elke variabele uit `.env.example` staat erin met zijn soort, en zo nodig wanneer hij verplicht is. Een test (`tests/test_controleer_config.py`, ook in `make lint`) faalt als een nieuwe variabele in `.env.example` geen regel heeft. Voeg bij een nieuwe variabele dus ook een regel toe.

Deze controle is niet in het beheerpaneel in te stellen: ze draait vóór het starten, als het beheerpaneel er nog niet is.

## Gezondheid, logboeken en geheugen

Elke dienst die blijft draaien heeft een **healthcheck**: een korte controle in de container zelf, meestal een vast statusadres zoals `/health`. `docker compose ps` toont dan `healthy` of `unhealthy` in plaats van alleen `running`, en een dienst die op een andere wacht, start pas als die gezond is. LibreChat start bijvoorbeeld pas als MongoDB, Redis, Meilisearch en LiteLLM gezond zijn, en de proxy pas als LibreChat gezond is.

Diensten zonder eigen webadres (de opruimtaak `govchat-retention`, `n8n-log-pruner` en `wetten-index`) schrijven regelmatig een tijdstip naar `/tmp/govchat-heartbeat` in hun container. Hun healthcheck slaagt zolang dat tijdstip recent is. De opruimtaak schrijft het alleen zolang hij verbinding heeft met MongoDB. Eenmalige taken, zoals `n8n-bootstrap`, hebben geen healthcheck: Compose wacht op hun einde.

Een `unhealthy` dienst wordt niet vanzelf herstart; Docker doet dat alleen als het proces stopt. Bekijk een ongezonde dienst met `docker inspect --format '{{json .State.Health}}' <container>` en de logboeken.

### Logboeken

Alle containers gebruiken dezelfde logconfiguratie (`x-logging` in `docker-compose.yml`). Docker bewaart per container hooguit een aantal bestanden van een vaste grootte en gooit de oudste weg. Zo kunnen containerlogs de schijf niet meer vullen. Met de standaardwaarden is dat hooguit 50 MB per container.

| Omgevingsvariabele | Standaard | Wat het doet |
| --- | --- | --- |
| `GOVCHAT_LOG_DRIVER` | `local` | Logdriver van Docker. `local` is compact; kies `json-file` als een ander programma de logbestanden van Docker leest. |
| `GOVCHAT_LOG_MAX_SIZE` | `10m` | Grootte van één logbestand per container. |
| `GOVCHAT_LOG_MAX_FILES` | `5` | Aantal logbestanden per container. |

Voor n8n gelden `N8N_LOG_MAX_SIZE` en `N8N_LOG_MAX_FILES` als die ingevuld zijn, anders de algemene waarden. Het eigen logbestand van n8n staat daar los van; zie [bewaartermijnen](retention-policy.md).

### Geheugengrenzen

Elke dienst heeft een geheugengrens. Zo kan één dienst die veel geheugen vraagt, bijvoorbeeld Tika bij een groot document, de rest van de server niet vertragen. Raakt een dienst zijn grens, dan stopt Docker het proces en start het opnieuw (`restart: unless-stopped`). Zie je in `docker compose ps` of `docker inspect` dat een dienst steeds opnieuw start met `OOMKilled`, verhoog dan zijn grens.

De standaardwaarden passen bij een server met 16 GB geheugen of meer waarop niet alle profielen tegelijk zwaar belast worden. Kijk met `docker stats --no-stream` wat elke dienst nu gebruikt en zet de grens ruim daarboven. Een waarde is een Docker-grootte, zoals `512m` of `2g`; `0` betekent geen grens. Een gewijzigde waarde geldt na `docker compose up -d`, dat de container opnieuw aanmaakt.

Bij de update naar deze versie kijkt de migratie `20261220-geheugengrenzen` hoeveel geheugen de draaiende diensten gebruiken. Zit een dienst boven 70% van de nieuwe standaard en staat er nog geen eigen waarde in `.env`, dan zet de migratie een grens van twee keer het huidige gebruik in `.env`. Zet je eigen `docker-compose.local.yml` al een geheugengrens (`deploy.resources.limits.memory` of `mem_limit`), dan neemt de migratie precies die waarde over in `.env`. Compose weigert anders te starten, omdat de twee grenzen verschillen. Je kunt de grens daarna uit `docker-compose.local.yml` halen.

| Omgevingsvariabele | Standaard | Dienst | Wanneer meer nodig |
| --- | --- | --- | --- |
| `GOVCHAT_MEM_LIBRECHAT` | `2g` | `librechat` | Groeit met het aantal gelijktijdige gebruikers. |
| `GOVCHAT_MEM_OPRUIMTAAK` | `1g` | `govchat-retention` | Opruimtaak; meer bij heel veel verlopen gesprekken in één ronde. |
| `GOVCHAT_MEM_PROXY` | `256m` | `librechat-proxy` |  |
| `GOVCHAT_MEM_MONGODB` | `4g` | `mongodb` | Gesprekken en gebruikers. MongoDB gebruikt tot de helft van de grens als cache; meer bij veel gebruikers of een grote database. |
| `GOVCHAT_MEM_REDIS` | `512m` | `redis` |  |
| `GOVCHAT_MEM_MEILISEARCH` | `1g` | `meilisearch` | Zoeken in gesprekken; groeit met het aantal gesprekken. |
| `GOVCHAT_MEM_LITELLM_POSTGRES` | `1g` | `litellm-postgres` |  |
| `GOVCHAT_MEM_LITELLM` | `2g` | `litellm` | Meer bij `LITELLM_NUM_WORKERS` boven 1. |
| `GOVCHAT_MEM_N8N_POSTGRES` | `1g` | `n8n-postgres` |  |
| `GOVCHAT_MEM_N8N` | `2g` | `n8n` | Meer bij grote documenten of veel gelijktijdige vragen aan de orkestrator. |
| `GOVCHAT_MEM_N8N_LOG_PRUNER` | `128m` | `n8n-log-pruner` |  |
| `GOVCHAT_MEM_N8N_RUNNERS` | `2g` | `n8n-runners` | Voert de code van de workflows uit; meer bij grote documenten. |
| `GOVCHAT_MEM_N8N_BOOTSTRAP` | `1g` | `n8n-bootstrap` | Eenmalige taak bij het starten. |
| `GOVCHAT_MEM_N8N_BRIDGE` | `512m` | `n8n-openai-bridge` |  |
| `GOVCHAT_MEM_TIKA` | `4g` | `tika` | Leest documenten uit. Grote PDF's en tekstherkenning vragen veel; Java gebruikt een kwart van de grens per proces. |
| `GOVCHAT_MEM_QDRANT` | `8g` | `qdrant` | Vectoren van OpenBesluitvorming, wetten en de documentbibliotheek. Groeit met de collecties; zet hem ruim boven het gebruik in `docker stats`. |
| `GOVCHAT_MEM_OBV_TEST_RESTORE` | `1g` | `openbesluitvorming-test-restore` | Eenmalige taak. |
| `GOVCHAT_MEM_OBV_STATISTICS` | `512m` | `openbesluitvorming-statistics` |  |
| `GOVCHAT_MEM_OBV_INGEST` | `1g` | `openbesluitvorming-ingest` | Meer bij een hogere `OBV_WORKERS`. |
| `GOVCHAT_MEM_WETTEN_INDEX` | `512m` | `wetten-index` |  |
| `GOVCHAT_MEM_VECTOR_SYNC` | `512m` | `vector-sync` |  |
| `GOVCHAT_MEM_PGVECTOR` | `1g` | `pgvector` | Groeit met het aantal geüploade documenten (profiel `rag`). |
| `GOVCHAT_MEM_RAG_API` | `1g` | `rag-api` |  |
| `GOVCHAT_MEM_ADMIN_PANEL` | `512m` | `admin-panel` |  |
| `GOVCHAT_MEM_GOVCHAT_ADMIN` | `1g` | `govchat-overlay-admin` |  |
| `GOVCHAT_MEM_PGADMIN` | `512m` | `pgadmin` |  |

Deze instellingen staan alleen in `.env`, niet in het beheerpaneel: Docker past ze toe bij het aanmaken van een container, als het beheerpaneel daar nog niet bij kan. De Helm-chart voor Kubernetes heeft eigen probes en grenzen; zie [Kubernetes](kubernetes.md).

## Basis en compatibiliteit

Gebruik Docker Compose v2 en Nginx 1.28 of nieuwer (de standaardimage). Dynamische
upstream-DNS gebruikt `resolve` en een gedeelde upstream-zone. Nginx schrijft de
gegenereerde configuratie en optionele auth-blokkering uitsluitend naar tmpfs;
de containerfilesystem en bronbestanden blijven read-only. Alleen de expliciete
templatevariabelen worden vervangen; Nginx-variabelen blijven intact.

| Instelling | Default / betekenis |
| --- | --- |
| `GOVCHAT_DATA_ROOT` | `/opt/librechat`; hostdirectory voor bestaande bind mounts |
| `GOVCHAT_NETWORK_NAME` | `librechat-net` |
| `GOVCHAT_NETWORK_EXTERNAL` | `false`; `true` gebruikt een reeds bestaand netwerk |
| `MONGO_IMAGE` | `mongo:8.0.20`; compatibiliteitskeuze zonder verplichte upgrade |
| `N8N_OPENAI_BRIDGE_BUILD_CONTEXT` | leeg: bouwt de bridge uit de vaste commit in `docker-compose.yml` (zie [releases.md](releases.md#vastgepinde-images)); alleen invullen voor een eigen checkout |
| `LC_BIND_IP`, `LC_PORT` | Alle interfaces, poort 3080; kies loopback/ingress-interface achter een hostproxy |
| `PUBLIC_BASE_URL` | Bestaande publieke URL voor LibreChat en standaard ingress-hostnaam |
| `GOVCHAT_SERVER_NAMES` | Leeg: host uit publieke URL plus `localhost` en `librechat-proxy`; anders expliciete spatiegescheiden hostnamen |
| `GOVCHAT_PROXY_RESOLVER` | DNS-server van de proxy. Leeg: `127.0.0.11`, de DNS van Docker. `auto`: de eerste `nameserver` uit `/etc/resolv.conf`, voor Kubernetes ([kubernetes.md](kubernetes.md)) |
| `GOVCHAT_LIBRECHAT_UPSTREAM`, `GOVCHAT_ADMIN_UPSTREAM` | Interne adressen (`host:poort`) van LibreChat en GovChat Admin voor de proxy. Leeg: `librechat:3080` en `govchat-overlay-admin:3002` |
| `NGINX_TRUSTED_PROXIES_CONF_PATH` | `./nginx/trusted-proxies.conf` (standaard geen vertrouwen) |
| `NGINX_TRUSTED_PROXIES_GEO_PATH` | `./nginx/trusted-proxies.geo` (standaard geen vertrouwen) |

Onbekende Host-headers blijven geweigerd. Configureer exacte hostnamen, geen
wildcard/catch-all. Deze optie is bedoeld voor DNS-hostnamen, niet IPv6-literals.
Een upstreamrecreatie krijgt na de DNS-cachetijd een nieuwe resolutie zonder
proxyherstart. De optionele overlay-admin wordt pas bij een API-aanroep opgelost.

Maak beide trustlijsten privé en configureer **dezelfde exacte ingress-CIDR's**:
`set_real_ip_from <INGRESS_CIDR>;` in de conf en `<INGRESS_CIDR> 1;` in de geo.
Vervang deze placeholders lokaal; vertrouw nooit alle netwerken. Configureer de
private paden via de twee bovenstaande opties. De proxy gebruikt forwarding-
metadata alleen van expliciet vertrouwde peers. Laat de lijsten leeg totdat de
werkelijke ingressbron is vastgesteld. Het netwerk als geheel vertrouwen is
geen veilige vervanging voor het vaststellen van die bron.

Verander `GOVCHAT_DATA_ROOT` alleen als de data op de nieuwe locatie staat en
rechten/back-ups zijn geregeld; een nieuwe lege directory is geen datamigratie.
MongoDB behoudt de bestaande bindmount onder de dataroot. De startpagina en
Beleidskompas vereisen geen opslagmigratie; zie [de upgrade-instructies](../UPGRADE.md).
Wijzig een database-image pas na een back-up en controle op ondersteunde
upgrade/downgradepaden. Een nieuw instelbaar image impliceert niet dat iedere
databaseversie is getest.

## SSO-only als samenhangend opt-in beleid

```sh
docker compose --env-file .env \
  -f docker-compose.yml -f docker-compose.override.yml \
  -f docker-compose.sso-only.yml config --quiet
```

Gebruik dezelfde bestandsselectie voor `up -d`. Neem `docker-compose.override.yml` altijd op: het regelt de
huisstijl, de Nederlandse vertalingen, de minimale interface en de zichtbaarheid van instellingen.
Zodra `-f` wordt gebruikt, voegt Compose dit bestand niet meer automatisch toe.

Deze policy schakelt lokale registratie, e-maillogin, password reset en de
dev-seeder uit; social login/registratie blijven aan. De proxy blokkeert lokale
auth-API's én de lokale adminlogin met 403, ook bij hoofdlettervarianten of een
trailing slash. OpenID/callback/refreshroutes blijven bereikbaar. `ADMIN_SSO_ONLY`
staat aan en server-side adminverkeer gaat door de proxy, niet rechtstreeks naar
LibreChat. Publiceer de applicatiecontainer nooit buiten de ingress.

De normale basis behoudt het bestaande loginbeleid: lokale login/registratie
volgen `DEV_SEED_ADMIN_ENABLED` (default false), password reset staat aan, social
login/registratie staan aan. Deze flags zijn afzonderlijk configureerbaar via
`ALLOW_*`. `GOVCHAT_BLOCK_PASSWORD_AUTH=false` behoudt het normale ingressgedrag;
alleen dit op `true` zetten regelt niet de volledige SSO-only policy.

| OpenID-optie | Basis | SSO-only |
| --- | --- | --- |
| `OPENID_SCOPE` | `openid profile email offline_access` | `openid profile email` |
| `OPENID_REUSE_TOKENS` | `true` | `false` |
| `USE_ENTRA_ID_FOR_PEOPLE_SEARCH` | `true` | `false` |
| `OPENID_GRAPH_SCOPES` | Bestaande Graph/people-scopes | Leeg |
| `OPENID_ON_BEHALF_FLOW_FOR_USERINFO_REQUIRED` | `true` | `false` |

Deze OpenID-opties kunnen expliciet worden ingesteld als Graph-toegang wél
ingericht is. Een expliciet lege `OPENID_GRAPH_SCOPES` blijft leeg, niet de default.
Stel deze variabelen niet gedachteloos op de basisdefaults in als je de SSO-only
defaults wilt gebruiken. Providerpermissions en tokenaudiences moeten kloppen.

`OPENID_NAME_CLAIM` is standaard leeg: LibreChat gebruikt dan de volledige naam uit de
SSO-gegevens. Zet hem op een claim, bijvoorbeeld `given_name`, als de begroeting en de
profielnaam alleen de voornaam moeten tonen. De waarde geldt bij de volgende login.

`OPENID_ADMIN_ROLE` is standaard leeg: geen nieuwe claimmapping afdwingen.
Voor adminclaimmapping stel je de gewenste rol in, met
`OPENID_ADMIN_ROLE_TOKEN_KIND=id` en `OPENID_ADMIN_ROLE_PARAMETER_PATH=roles`
(of een bewust gekozen alternatieve claimbron). Configureer ook de bestaande
vereiste toegangsrol. De upstreamapp kan ADMIN bij een latere SSO-login intrekken
als de adminclaim ontbreekt: controleer bestaande beheerders vóór migratie.
Configureer beide OpenID-callbacks in de providerregistratie:
`/oauth/openid/callback` en `/api/admin/oauth/openid/callback` op de eigen publieke
app-URL. Roltoewijzing, consent, MFA en interactieve login moeten lokaal worden
getest; proxytests bewijzen die providerstappen niet.

## Optionele minimalistische chatinterface

`GOVCHAT_MINIMAL_UI=false` is de standaard: de bestaande LibreChat-configuratie,
modelselectie en Agents blijven beschikbaar, met de modulaire GovChat-overlay
en het configureerbare startscherm op `/start/` (zie [Apps in het menu en op het startscherm](apps-en-startscherm.md)).
Zet `GOVCHAT_MINIMAL_UI=true` in je eigen `.env` voor één vaste
`govchat-orchestrator`-backend, zonder keuze van een ander endpoint, modelparameters, Agents, extra tools,
spraakbediening of launcher/helpmodal. De keuze tussen de orkestratormodellen (standaard Luna, Terra en Sol)
blijft bestaan. Chatgeschiedenis, accounttoegang,
promptbibliotheek, uploads en bestandsbeheer blijven beschikbaar.

Gebruik altijd zowel `docker-compose.yml` als `docker-compose.override.yml`;
de override bevat het opstartscript dat de backendconfiguratie schakelt.
Dezelfde instelling wordt aan LibreChat en de proxy doorgegeven. Alleen de
stylesheet wijzigen is niet voldoende. Na een wijziging:

```sh
docker compose up -d --no-deps librechat librechat-proxy
```

Bij expliciete `-f`-selectie moet je ook de override en je overige deploymentfiles
opnemen. Gebruik je bestaande Compose-project en deploymentselectie.
De bronconfiguratie (`LIBRECHAT_CONFIG_PATH`) wordt niet overschreven: het script
maakt een privé tijdelijke YAML-variant in de container. Die behoudt je
endpointcredentials, headers en uploadlimieten en vereist een custom endpoint
met de naam `govchat-orchestrator`. In minimale modus worden eventuele andere
custom endpoints niet aangeboden. Ongeldige waarden worden geweigerd bij opstart.
Terug naar `false` en dezelfde services opnieuw aanmaken herstelt de normale
configuratie. Branding en Nederlandse vertalingen zijn onafhankelijke opties.
De losse pagina's blijven statisch bereikbaar, maar minimale modus biedt het
Beleidskompas-endpoint niet aan en injecteert geen launcher of startschermredirect.
Gebruik de normale modus als Beleidskompas beschikbaar moet zijn.

Dit is een deploymentbrede UI-/featurekeuze, geen autorisatiegrens: verborgen
knoppen vervangen geen backendrechten of SSO-/ingressbeleid. De selectors zijn
gericht op de gepinde LibreChat v0.8.8; controleer beide modi bij upgrades.
De optionele browsertest `scripts/test-minimal-chat.py` vereist lokale Docker,
Playwright/Chromium en een bestaande admin. Gebruik uitsluitend een vertrouwde
eigen test-URL: de test gebruikt tijdelijk diens toegangstoken in het geheugen.
Er worden geen accounts, sessies of gesprekken aangemaakt en geen tokens bewaard.

## Beheerinterfaces achter een geauthenticeerde hostproxy

`docker-compose.management.yml` is optioneel. Het voegt HTTP-adapters voor n8n,
Qdrant, MeiliSearch en de bridge toe, plus een 404-sink met `/healthz`. Alle
hostbindings zijn **uitsluitend loopback**. De adapters authenticeren zelf niet;
gebruik een bestaande geauthenticeerde hostproxy via HTTPS. Loopback beschermt
niet tegen andere processen/gebruikers op dezelfde host. Behoud de eigen
backendauthenticatie en beperk toegang tot de host. Verbind deze listeners niet
met een ongeauthenticeerde publieke ingress. De bridge bewaart diens API-auth.

De hostpoorten zijn configureerbaar via `N8N_MANAGEMENT_PORT`,
`QDRANT_MANAGEMENT_PORT`, `MEILI_MANAGEMENT_PORT`, `BRIDGE_MANAGEMENT_PORT` en
`MANAGEMENT_SINK_PORT`. Interne upstreamnamen en poorten veranderen niet.
`MANAGEMENT_FORWARDED_PROTO` is `https` (of bewust `http` voor lokale tests).
Vertrouw dit alleen omdat de buitenste proxy de beveiligingsgrens vormt.

Bij een prefix-strippende proxy (zoals code-server `/proxy/<port>/`) stel je:

- `N8N_PATH` en `N8N_MANAGEMENT_PATH` op het externe editorpad met trailing slash;
- `N8N_EDITOR_BASE_URL` op de volledige externe editor-URL;
- `N8N_PROXY_HOPS` op het werkelijke aantal vertrouwde proxyhops;
- `QDRANT_MANAGEMENT_PATH` op de externe prefix met trailing slash.

De n8n-adapter herschrijft het cookiepad en ondersteunt WebSocket-upgrades.
Qdrant krijgt aangepaste statische dashboardpaden en een correcte redirect;
dit is dashboard-versiegevoelig, voer na upgrades de browsertest uit.
Bij toegang zonder subpad laat je beide managementpaden `/`.
`N8N_WEBHOOK_URL` is **apart** van de editorconfiguratie; n8n's editorpad verplaatst
niet automatisch backend-webhookroutes. De publieke GovChat-proxy blijft alleen
de bestaande toegestane webhook doorgeven, niet de editor of overige n8n-paden.

### Adminpanel onder een subpad

De basis gebruikt `ADMIN_PANEL_IMAGE` en `ADMIN_PANEL_API_SERVER_URL` (standaard
via `librechat-proxy`). Stel `ADMIN_PANEL_PUBLIC_URL` op de bereikbare externe
panel-URL in. De panelhostpoort blijft loopback op `ADMIN_PANEL_PORT`.

Vite vereist het base path tijdens de **build**. Alleen een runtimevariabele is
niet genoeg. Voeg `docker-compose.admin-panel-build.yml` toe en configureer
`ADMIN_PANEL_BASE_PATH` inclusief begin- en eindslash. Dit bestand gebruikt
dezelfde pathwaarde voor buildarg en runtime. De default buildcontext verwijst
naar een publieke, gepinde upstreamrevision; kies desgewenst een andere reviewed
revision via `ADMIN_PANEL_BUILD_CONTEXT`. Gebruik `ADMIN_PANEL_BUILD_IMAGE` als
lokale imagenaam. Bouw opnieuw na een pathwijziging. De externe proxy moet het
padgedrag van het gebouwde panel behouden (code-server: `/absproxy/<port>/`).

## Migratie van een lokale installatie

1. Bewaar de bestaande `.env`, lokale overrides, trustlijsten en alle data privé.
2. Zet elke hardcode om naar bovenstaande variabelen; geen provider-/hostwaarden
   in gedeelde Compose- of Nginx-bestanden opnemen.
3. Selecteer SSO-only, beheeradapters en/of panelbuild expliciet als nodig.
4. Platformspecifieke legacy-TLS-doorverwijzingen kunnen een private
   `docker-compose.local.yml` nodig hebben. Voeg geen providerpoort of IP toe aan
   publieke defaults. Plaats dat bestand als laatste en controleer dat het geen
   securitybeleid opheft. Om een bestaande poortlijst te **vervangen** in plaats
   van uit te breiden is Compose `!override` nodig (Compose 2.24.4+).
5. Controleer eerst `config --quiet`, maak back-ups en plan de daadwerkelijke
   omschakeling afzonderlijk. Controleer HTTPS, toegangsblokkering, SSO,
   dashboardassets/cookies en inference. Dit bestand migreert geen live data.

## Tests

```sh
python3 -m unittest discover -s tests -p 'test_*.py'
GOVCHAT_DOCKER_TESTS=1 python3 -m unittest discover -s tests -p 'test_deployment_configuration.py'
```

De Docker-tests gebruiken tijdelijke containers, een apart netwerk en fictieve
upstreams; geen hostpoorten of productievolumes. Ze controleren rendering,
SSO-only blokkering, hostcontrole, forwardingmetadata, DNS-recreatie en opstart
zonder optionele overlay/adminservices. Vereist de Nginx-testimage lokaal.

`scripts/test-management-access.py` is een optionele interactieve-ingress smoke
test in een Playwright-omgeving. Zet `MANAGEMENT_CODE_URL` expliciet op de eigen
HTTPS-code-server-URL en geef het wachtwoord als JSON via stdin (`password`).
Zet `N8N_MANAGEMENT_PATH`, `QDRANT_MANAGEMENT_PATH`, `ADMIN_PANEL_BASE_PATH` en
de managementpoorten passend bij die ingress. `MANAGEMENT_LEGACY_ADMIN_URL`
is optioneel: alleen als een oude publieke panel-URL 404 moet geven. Het script
slaat geen cookies, screenshots of browserstate op en print geen credentials of
browserexceptiondetails. Testaccounts/credentials horen nooit in Git. De test
bewijst geen Entra-login of workflowuitvoering.
