# GovChat-NL op Kubernetes (Haven)

Veel gemeenten, provincies en andere overheden draaien hun applicaties op Kubernetes volgens de [Haven-standaard](https://haven.commonground.nl/) van Common Ground. Voor hen is er een Helm-chart: `charts/govchat-nl`. Docker Compose blijft de standaard voor een installatie op één server; de chart is er voor wie al een cluster heeft.

De chart gebruikt **dezelfde instellingen als Docker Compose**, met dezelfde namen en dezelfde standaardwaarden. Wat je in `.env` zou zetten, zet je in de waarden van de chart (`env:`) of, als het een geheim is, in een Kubernetes Secret.

## Wat de chart installeert

De kern van GovChat-NL, zoals die met Docker Compose draait:

| Onderdeel in Kubernetes | Soort | Wat het doet |
| --- | --- | --- |
| `librechat-proxy` | Deployment en Service | De proxy voor LibreChat; de enige ingang van buiten |
| `librechat` | Deployment en Service | De chat |
| `govchat-retention` | Deployment | Ruimt oude gesprekken en bestanden op ([bewaarbeleid](retention-policy.md)) |
| `mongodb`, `redis`, `meilisearch` | StatefulSet en Service | Database, cache en zoekindex van LibreChat |
| `litellm` en `litellm-postgres` | Deployment, StatefulSet | De verbinding met de taalmodellen |
| `n8n`, `n8n-runners`, `n8n-postgres` | Deployment, StatefulSet | De assistent en zijn hulpmiddelen |
| `n8n-bootstrap-<revisie>-<vingerafdruk>` | Job | Laadt de workflows in n8n na elke installatie en upgrade |
| `n8n-log-pruner` | Deployment | Ruimt oude n8n-logs op (uit te zetten) |
| `n8n-openai-bridge` | Deployment en Service | De bridge tussen LibreChat en n8n |
| `govchat-overlay-admin` | Deployment en Service | Het beheerpaneel (GovChat Admin; uit te zetten) |

De Kubernetes-namen van de onderdelen zijn dezelfde als de servicenamen in `docker-compose.yml`. Daardoor werken de interne adressen uit de configuratie en de workflows (zoals `http://n8n:5678` en `http://litellm:4000`) ongewijzigd. Het gevolg is dat er per namespace één installatie van GovChat-NL kan staan.

De chart volgt de [Compose-profielen](kern-en-profielen.md) niet: hij installeert altijd de kern met de orkestrator (n8n en de bridge), wat bij Compose het profiel `orkestrator` is. Het beheerpaneel en de opruimer van de n8n-logs zet je uit met `enabled: false`.

Nog niet in de chart: Tika, Qdrant, OpenBesluitvorming, de kennisbank, anonimiseren en de andere optionele onderdelen uit de aparte Compose-bestanden. Die volgen als opties (issue #41). Zonder die onderdelen werkt de chat; een hulpmiddel dat zo'n onderdeel nodig heeft, geeft dan een foutmelding.

## Wat je nodig hebt

- Een Kubernetes-cluster dat aan Haven voldoet, of in elk geval:
  - opslag met **ReadWriteMany** (Haven eist dat het cluster dat aanbiedt). LibreChat, het beheerpaneel, n8n en de proxy delen een map met uploads, afbeeldingen, logs en de gepubliceerde instellingen;
  - een ingress-controller, en bij voorkeur cert-manager voor het TLS-certificaat.
- Helm 3.
- Rechten om in één namespace objecten te maken. De chart maakt geen objecten buiten zijn namespace en vraagt geen rechten op clusterniveau.
- De images van GovChat-NL (zie [De images](#de-images)).

## Installeren

### 1. Namespace

```sh
kubectl create namespace govchat
```

### 2. Geheimen

De chart maakt zelf **geen** Secret en leest geen geheimen uit de waarden. Zo staan er geen geheimen in Git, in de waarden of in de Helm-release. Je maakt het Secret vooraf, met dezelfde sleutelnamen als in `.env`. Heb je al een `.env` van een Compose-installatie, dan neem je daar de geheimen uit over. Anders maak je nieuwe, zoals in de [README](../README.md#snel-starten) staat (`openssl rand -hex 32`).

Het script `scripts/kubernetes-geheimen.py` maakt het bestand voor je. Het neemt de geheimen over uit je `.env` (bij een overstap van Compose), maakt willekeurige waarden voor verplichte geheimen die nog ontbreken, en noemt de optionele geheimen die je nog niet hebt gezet. Instellingen die geen geheim zijn, laat het weg: die horen onder `env:` in de waarden. Het script print nooit een waarde.

```sh
python3 scripts/kubernetes-geheimen.py geheimen.env --van .env   # of zonder --van voor een nieuwe installatie
kubectl -n govchat create secret generic govchat-geheimen --from-env-file=geheimen.env
rm geheimen.env
```

Gebruik voor `MONGO_ROOT_USER`, `MONGO_ROOT_PASS` en `LITELLM_POSTGRES_PASSWORD` alleen letters, cijfers en `.`, `_`, `~` of `-`. Die waarden komen in een verbindingsadres (`mongodb://gebruiker:wachtwoord@…`), en een teken als `@` of `/` breekt dat adres. Het script weigert zulke waarden. Zonder eigen `LITELLM_API_KEY` zet het script die gelijk aan `LITELLM_MASTER_KEY`; maak daarna in LiteLLM een eigen sleutel met een budget en zet die in het Secret.

Gebruik je een kluis, zoals OpenBao, Vault of de External Secrets Operator, laat die dan een Secret met deze naam en sleutels maken. De naam stel je in met `secret.name`.

Deze sleutels zijn verplicht. Ontbreekt er een, dan start de pod niet en meldt Kubernetes welke sleutel ontbreekt:

`MONGO_ROOT_USER`, `MONGO_ROOT_PASS`, `JWT_SECRET`, `JWT_REFRESH_SECRET`, `CREDS_KEY`, `CREDS_IV`, `MEILI_MASTER_KEY`, `LITELLM_MASTER_KEY`, `LITELLM_SALT_KEY`, `LITELLM_API_KEY`, `LITELLM_POSTGRES_PASSWORD`, `N8N_POSTGRES_PASSWORD`, `N8N_ENCRYPTION_KEY`, `N8N_RUNNERS_AUTH_TOKEN`, `N8N_WEBHOOK_TOKEN`, `N8N_OPENAI_BRIDGE_BEARER_TOKEN`.

De andere geheimen zijn optioneel, net als bij Compose: zet ze als je de functie gebruikt. Bijvoorbeeld `OPENID_CLIENT_SECRET` en `OPENID_SESSION_SECRET` voor inloggen met Microsoft Entra ID, `AZURE_OPENAI_API_KEY` voor de modellen, `GOVCHAT_ADMIN_PASSWORD` voor het beheerpaneel en de interne tokens uit [interne-tokens.md](interne-tokens.md). Welke sleutels de chart leest, staat in `govchat.secretKeys` in `charts/govchat-nl/templates/_gegenereerd.tpl`.

Een paar sleutels vallen bij Compose terug op een andere als je ze niet zet: `API_PROXY_TOKEN` op `CRAWLER_INTERNAL_TOKEN`, en `N8N_LITELLM_IMAGE_API_KEY`, `TRANSCRIPTIE_LITELLM_API_KEY`, `VERTALER_LITELLM_API_KEY`, `ANONIMISEREN_LITELLM_API_KEY`, `ALT_TEKSTEN_LITELLM_API_KEY` en `VERGELIJKEN_LITELLM_API_KEY` op `LITELLM_API_KEY`. De chart doet hetzelfde. Zet je zo'n sleutel wel apart in het Secret, noem hem dan onder `secret.optionalKeys`.

### 3. Waarden

Maak een eigen waardenbestand, bijvoorbeeld `govchat-waarden.yaml`. Zet het niet in de repository: het hoort bij jouw omgeving.

```yaml
env:
  # Alle instellingen uit .env die geen geheim zijn, met dezelfde naam.
  APP_TITLE: "GovChat"
  ENTRA_TENANT_ID: "00000000-0000-0000-0000-000000000000"
  OPENID_CLIENT_ID: "00000000-0000-0000-0000-000000000000"
  AZURE_OPENAI_API_BASE: "https://<jouw-resource>.openai.azure.com"
  GOVCHAT_OVERLAY_CORS_ORIGIN: "https://govchat.example.nl"

ingress:
  enabled: true
  className: nginx
  host: govchat.example.nl
  tlsSecretName: govchat-tls
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt

govchatImages:
  digests:
    bestanden: "sha256:…"
    admin: "sha256:…"
    n8n-log-pruner: "sha256:…"

bridge:
  image: "registry.example.nl/govchat/n8n-openai-bridge@sha256:…"

networkPolicy:
  enabled: true
```

Wat je niet zet, krijgt dezelfde standaardwaarde als bij Compose. Zonder `env.PUBLIC_BASE_URL` wordt het adres `https://<ingress.host>`. Alle knoppen staan met uitleg in `charts/govchat-nl/values.yaml`.

Zet getallen en ja/nee-waarden tussen aanhalingstekens, zoals in `.env`. De chart controleert de waarden voordat hij iets installeert. Een geheim onder `env:`, een tikfout in een knop van de chart, een image zonder versie of een verkeerd adres levert een duidelijke foutmelding op.

### 4. Installeren

Vanuit een checkout van de repository, op de versie die je wilt uitrollen:

```sh
helm upgrade --install govchat charts/govchat-nl -n govchat -f govchat-waarden.yaml
kubectl -n govchat get pods -w
```

LiteLLM wacht bij de start met een init-container tot zijn database `litellm-postgres` verbindingen aanneemt, zoals `depends_on: service_healthy` bij Compose. Zonder die stap stopt LiteLLM als de database nog opstart, en dan telt Kubernetes een herstart.

Na de installatie laadt de job `n8n-bootstrap-<revisie>-<vingerafdruk>` de workflows in n8n. Dat duurt een paar minuten. Daarna herstart de job n8n, want n8n zet gepubliceerde workflows en hun webhooks pas bij een herstart aan. Bij Compose doet `make reload-workflows` hetzelfde. Volg het met `kubectl -n govchat logs -f -l app.kubernetes.io/component=n8n-bootstrap --all-containers`.

### 5. Controleren

```sh
helm test govchat -n govchat
```

De test vraagt via de proxy de startpagina en `/health` van LibreChat op.

## Uitrollen met Fleet of Argo CD

Veel organisaties rollen uit vanuit een eigen configuratierepo, zonder met de hand `helm` te draaien: elke wijziging is een pull request, en de merge is de uitrol. De chart werkt zo ook. In de configuratierepo staan alleen de waarden van de organisatie; de geheimen blijven in het Secret.

- **Rancher Fleet** installeert een Helm-chart uit een map in de configuratierepo. Zet daar een kopie van `charts/govchat-nl` van de commit die je uitrolt, je waardenbestand en een `fleet.yaml`. Een voorbeeld staat in [`charts/govchat-nl/voorbeelden/fleet.yaml`](../charts/govchat-nl/voorbeelden/fleet.yaml).
- **Argo CD** haalt de chart rechtstreeks uit deze repository op een vaste commit, en de waarden uit je configuratierepo. Zie [`charts/govchat-nl/voorbeelden/argocd-application.yaml`](../charts/govchat-nl/voorbeelden/argocd-application.yaml).

Argo CD rendert de chart met `helm template`, waarbij de revisie altijd 1 is. De naam van de job die de workflows laadt, bevat daarom ook een vingerafdruk van zijn inhoud. Verandert er iets aan de workflows of de instellingen, dan maakt Argo CD een nieuwe job.

## De images

De meeste images zijn dezelfde als bij Compose, met dezelfde vaste versie. Drie images bouwt GovChat-NL zelf; CI zet ze ondertekend in `ghcr.io/govchat-nl/govchat-nl-<naam>` (zie [Images uit CI](images-uit-ci.md)):

| Naam | Wat erin zit |
| --- | --- |
| `bestanden` | De bestanden uit deze repository die Compose als bind mount in de containers legt: scripts, overlay, workflows, `librechat.yaml`, de LiteLLM- en nginx-configuratie |
| `admin` | Het beheerpaneel |
| `n8n-log-pruner` | Het opruimen van de n8n-logs |

Gebruik per image de **digest** uit `image-digests.json` van de commit die je uitrolt, onder `govchatImages.digests`. Zo weet je zeker dat het image bij de chart hoort. Met `govchatImages.tag` kun je ook een commit als label opgeven; een bewegend label zoals `latest` of `main` weigert de chart.

Het `bestanden`-image hoort bij precies dezelfde commit als de chart: de chart mount bestanden op paden die in die commit staan.

Wil je een ander image voor een onderdeel, bijvoorbeeld uit een eigen registry, zet dan `<onderdeel>.image`, zoals `librechat.image`. Met `imagePullSecrets` geef je inloggegevens voor een afgeschermde registry mee.

### De bridge

De bridge (`n8n-openai-bridge`) staat in een eigen repository. Compose bouwt hem op de server uit een vaste commit; voor Kubernetes bouw je hem één keer zelf en zet je hem in je eigen registry:

```sh
docker build -f docker/Dockerfile.build -t registry.example.nl/govchat/n8n-openai-bridge:fb7c17f8 \
  "https://github.com/GovChat-NL/n8n-openai-bridge.git#fb7c17f855839b531d214eaaa3bb24c4422b3c08"
docker push registry.example.nl/govchat/n8n-openai-bridge:fb7c17f8
```

De commit is dezelfde als in `docker-compose.yml`. Zet daarna `bridge.image`.

## Eigen bestanden

Bij Compose vervang je sommige bestanden met een eigen pad, zoals `LIBRECHAT_CONFIG_PATH`, `LITELLM_CONFIG_PATH` en `NGINX_TRUSTED_PROXIES_CONF_PATH`. In de chart doe je dat met `files:`, met het pad zoals in de repository:

```yaml
files:
  librechat.yaml: |
    # je eigen librechat.yaml
  nginx/trusted-proxies.conf: |
    set_real_ip_from 10.244.0.0/16;
  nginx/trusted-proxies.geo: |
    10.244.0.0/16 1;
```

Een pad dat de chart niet gebruikt, weigert hij. Na een wijziging herstart Helm de onderdelen die het bestand gebruiken.

**Vertrouw de ingress-controller.** De proxy gelooft `X-Forwarded-For` en `X-Forwarded-Proto` alleen van adressen in `nginx/trusted-proxies.conf` en `.geo`. Die zijn standaard leeg. Zet daar het podnetwerk van je ingress-controller, anders ziet de proxy het adres van de controller als het adres van elke gebruiker, en dan gelden de limieten voor iedereen samen. Zie [Beveiliging van de reverse proxy](nginx-security.md).

## Opslag

| Volume | Toegang | Inhoud |
| --- | --- | --- |
| `govchat-gedeeld` | ReadWriteMany | Wat bij Compose onder `GOVCHAT_DATA_ROOT` staat: `uploads`, `images`, `logs`, `overlay/data`, `overlay/publish`, plus de map van n8n |
| `data-mongodb-0`, `data-redis-0`, `data-meilisearch-0`, `data-litellm-postgres-0`, `data-n8n-postgres-0` | ReadWriteOnce | Elke database een eigen volume |

Het gedeelde volume blijft staan als je de release verwijdert (`helm.sh/resource-policy: keep`). Heb je het volume al, zet dan `persistence.gedeeld.existingClaim`. De opslagklasse kies je met `storageClass`.

Bij elke start maakt een init-container de mappen in het gedeelde volume en geeft ze aan gebruiker 1000, zoals `librechat-permissions` bij Compose. Staat je opslag dat niet toe, zet dan `persistence.gedeeld.rechtenZetten: false` en regel de rechten zelf.

**Back-ups.** `make backup` werkt alleen met Compose. Maak op Kubernetes back-ups van de volumes met de middelen van je cluster, bijvoorbeeld Velero of snapshots van je opslag, en van de databases met `mongodump` en `pg_dump`. Wat er in een back-up hoort, staat in [Back-up en herstel](back-up-en-herstel.md).

## Netwerk

- De **proxy** is de enige ingang. De Ingress wijst naar de service `librechat-proxy`.
- Met `networkPolicy.enabled: true` mogen de onderdelen alleen elkaar bereiken, en de proxy daarnaast de ingress-controller. Geef met `networkPolicy.ingressNamespaceSelector` aan in welke namespace je ingress-controller draait.
- De proxy (nginx) zoekt interne namen op met een eigen resolver die de zoekdomeinen van het cluster niet kent. De chart zet daarom `GOVCHAT_PROXY_RESOLVER=auto` (de DNS-server van de pod) en volledige namen in `GOVCHAT_LIBRECHAT_UPSTREAM` en `GOVCHAT_ADMIN_UPSTREAM`. Heeft je cluster een ander domein dan `cluster.local`, zet dan `clusterDomain`.

Deze drie variabelen gelden alleen voor de proxy en hebben bij Compose dezelfde standaard als altijd (`127.0.0.11`, `librechat:3080` en `govchat-overlay-admin:3002`). Je stelt ze niet in via het beheerpaneel: ze bepalen hoe de proxy het netwerk vindt, net als `LC_PORT` en `GOVCHAT_SERVER_NAMES`.

## Beveiliging

- De pods krijgen geen token voor de Kubernetes-API (`automountServiceAccountToken: false`) en draaien met het standaard seccomp-profiel.
- Eén uitzondering: de container `herstart-n8n` in de job `n8n-bootstrap` krijgt een kortlevend token van het serviceaccount `n8n-bootstrap`. De bijbehorende Role mag alleen de Deployment `n8n` lezen en patchen, om n8n te herstarten na het laden van de workflows. Mag je in je namespace geen Role aanmaken, zet dan `n8nBootstrap.herstartN8n.enabled: false` en herstart n8n zelf na elke installatie en upgrade, zodra de job klaar is: `kubectl -n govchat rollout restart deployment/n8n`.
- Geen container mag zijn rechten verhogen (`allowPrivilegeEscalation: false`). LibreChat, n8n en de databases draaien als gewone gebruiker zonder extra rechten. De proxy heeft, net als bij Compose, een alleen-lezen bestandssysteem en alleen de rechten die nginx nodig heeft.
- Een paar images draaien als root, net als bij Compose: het beheerpaneel, LiteLLM, de bridge en de opruimer van de n8n-logs. De init-container die de rechten van het gedeelde volume zet, draait kort als root met alleen de rechten om eigenaar en rechten te wijzigen.
- Per onderdeel pas je dit aan met `podSecurityContext` en `securityContext`.

## Bijwerken

1. Haal de nieuwe versie van de repository op en lees [UPGRADE.md](../UPGRADE.md).
2. Zet de digests van de nieuwe commit in je waardenbestand.
3. `helm upgrade govchat charts/govchat-nl -n govchat -f govchat-waarden.yaml`.

Bij elke upgrade start een nieuwe job `n8n-bootstrap-<revisie>-<vingerafdruk>`, die de workflows opnieuw laadt, net als bij `docker compose up`. De migratiescripts in `migraties/` zijn voor Compose geschreven. Vraagt een release een migratie, dan staat in de beschrijving wat je op Kubernetes doet.

## Verwant: de proef met een modulaire kern

Súdwest-Fryslân werkt binnen de organisatie GovChat-NL aan een proef met een modulaire GovChat (de repositories `swf-modulair-*`). Die kern is alleen LibreChat op de officiële LibreChat-chart, met inloggen via de organisatie en één model; al het andere is een losse app. Deze chart kiest een andere weg: hij installeert de huidige GovChat-NL met alle onderdelen van de Compose-installatie, zodat een organisatie dezelfde functies en instellingen krijgt als op een server met Docker Compose. Uit de proef zijn overgenomen: uitrol vanuit een configuratierepo met Fleet, het onderscheid tussen geheimen die je kunt laten maken en geheimen die je moet aanleveren, en wachtwoorden die veilig zijn in een verbindingsadres.

## Hoe de chart in elkaar zit

De chart volgt `docker-compose.yml` automatisch. Het script `scripts/helm-chart.py` leest per onderdeel de omgevingsvariabelen, de standaardwaarden, de mounts, het commando en het image, en schrijft daaruit:

- `charts/govchat-nl/templates/_gegenereerd.tpl`, met de omgevingsvariabelen en mounts per onderdeel;
- `charts/govchat-nl/bestanden.Dockerfile`, het recept van het `bestanden`-image.

Wijzig die twee bestanden niet met de hand. Pas `docker-compose.yml` aan en draai:

```sh
python3 scripts/helm-chart.py
```

CI controleert met `python3 scripts/helm-chart.py --check` dat de chart bij `docker-compose.yml` past. Een nieuwe variabele in Compose komt zo vanzelf in de chart, met dezelfde standaard. Een variabele met een naam als `…_TOKEN`, `…_KEY`, `…_SECRET` of `…_PASSWORD` behandelt het script als geheim: die komt uit het Secret.

Een bestand dat Compose als bind mount in een container legt (zoals `./scripts/…`), komt in het `bestanden`-image. Een init-container kopieert de bestanden naar een leeg volume, en de containers mounten ze op dezelfde plek als bij Compose.

## Controles in CI

De workflow **Helm-chart** (`.github/workflows/helm.yml`) draait op elke PR:

- **Lint, schema's en charttests.** De chart past bij `docker-compose.yml`; `helm lint --strict`; `kubeconform` controleert alle objecten tegen de schema's van Kubernetes 1.31 tot en met 1.34; `tests/test_helm_chart.py` controleert onder meer dat elke variabele uit Compose in de juiste container komt, dat geheimen alleen uit het Secret komen, dat elke container geen rechten kan verhogen, dat de images dezelfde vaste versie hebben als in Compose en dat verkeerde waarden met een duidelijke melding worden geweigerd.
- **Installatie op een kind-cluster.** CI bouwt de images van de commit, installeert de chart op een tijdelijk cluster met willekeurige geheimen en de nepmodelserver uit de [end-to-end tests](../tests/e2e/README.md), en controleert dat alles draait, dat de proxy de pagina's van de apps en de overlay teruggeeft, dat een vraag via de bridge, n8n en LiteLLM een antwoord krijgt, dat er geen rechtenfouten in de logboeken staan, en dat een tweede `helm upgrade` niets breekt.

Lokaal draai je de charttests met `python3 -m unittest tests.test_helm_chart` (met `helm` op je pad). Met Docker en [kind](https://kind.sigs.k8s.io/) doe je ook de proefinstallatie: maak een cluster met `kind create cluster --name govchat`, bouw en laad de images zoals in de workflow, en draai `tests/kubernetes/kind.sh installeer` en `tests/kubernetes/kind.sh rooktest`.
