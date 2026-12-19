# GovChat-NL bijwerken

Deze handleiding is voor de beheerder die een bestaande installatie naar een nieuwere versie van GovChat-NL brengt. Ze beschrijft de vaste volgorde: back-up, nieuwe code, configuratie vergelijken, containers bijwerken, workflows laden en controleren.

De stappen zijn afgeleid uit `docker-compose.yml` en de `Makefile`. Oefen een upgrade eerst op een testomgeving met een kopie van de gegevens, zeker als je workflows of configuratie zelf hebt aangepast.

## Wat je vooraf moet weten

- **Versies.** De branch `main` bevat de uitgebrachte versie. `dev` is de ontwikkelversie en kan halverwege een wijziging zitten. Gebruik `dev` niet in productie. Een uitgebrachte versie heeft een nummer zoals `26.12.0`; welke versie een server draait, zie je in GovChat Admin onder **Status**. Zie [Versies en releases](releases.md).
- **Dezelfde Compose-bestanden.** Gebruik bij elk commando dezelfde `-f`-bestanden, profielen en hetzelfde `.env`-bestand als bij de installatie. In deze handleiding staat daarvoor `docker compose …`. Zodra je `-f` gebruikt, voegt Compose `docker-compose.override.yml` niet meer vanzelf toe; noem het dan zelf. Zie [deploymentconfiguratie](deployment-configuration.md). Het eenvoudigst is de lijst vast te leggen met `COMPOSE_FILE` in `.env`; zie [serverspecifieke instellingen](serverspecifieke-instellingen.md). Draai voor en na de update `make check-compose-files`.
- **Instellingen blijven staan.** Wat je in GovChat Admin hebt opgeslagen, staat in de datamap en blijft bij een upgrade bewaard. Het gaat vóór nieuwe standaardwaarden uit `.env`.
- **Workflows worden overschreven.** Stap 6 zet de workflows uit de repository terug in n8n. Wijzigingen die je rechtstreeks in n8n hebt gemaakt, gaan daarbij verloren. Exporteer ze eerst.
- **Onderdelen met een eigen procedure.** De kennisbank rol je apart uit; zie de [beheerhandleiding van de kennisbank](document-library.md). Voor een nieuwe versie van LibreChat zelf, zie [LibreChat bijwerken](librechat-upgrades.md).

## Stap 1: lees wat er verandert

Lees de releasenotes van de versie op GitHub of de sectie in het [wijzigingsoverzicht](../CHANGELOG.md), en de [uitrolnotities](../UPGRADE.md). Let op nieuwe omgevingsvariabelen, nieuwe containers of profielen, en wijzigingen waarvoor een migratie wordt genoemd.

## Stap 2: maak een back-up

```sh
make backup
```

Dat stelt alle databases, bestanden en `.env` in één keer veilig, terwijl de stack draait. Zie [back-up en herstel](back-up-en-herstel.md). Noteer de naam van het bestand.

Gebruik je liever je eigen back-upvoorziening, zorg dan dat die dit allemaal bevat:

- **De datamap** (`GOVCHAT_DATA_ROOT`, standaard `/opt/librechat`). Hierin staan de database van LibreChat, de database van LiteLLM, uploads, afbeeldingen en de gegevens van GovChat Admin en de apps.
- **De Docker-volumes** `n8n-postgres-data`, `n8n-data`, `qdrant-storage` en `openbesluitvorming-ingest-state`. Compose zet de projectnaam ervoor; `docker volume ls` toont de volledige namen.
- **Het bestand `.env`** en je eigen Compose-overlays. Zonder `N8N_ENCRYPTION_KEY` en `CREDS_KEY` zijn opgeslagen inloggegevens na een herstel niet meer te lezen.

De betrouwbaarste back-up maak je terwijl de stack stilstaat:

```sh
docker compose … down
sudo tar -czf govchat-datamap-$(date +%F).tar.gz -C /opt/librechat .
docker run --rm -v <volumenaam>:/bron:ro -v "$PWD":/doel alpine \
  tar -czf /doel/<volumenaam>-$(date +%F).tar.gz -C /bron .
```

Herhaal het laatste commando voor elk volume. Dit is een voorbeeld; gebruik de back-upvoorziening van je eigen organisatie als die er is. `docker compose down` laat de datamap en de volumes staan. Gebruik nooit `down -v`: dat verwijdert de volumes.

Bewaar de back-up op een andere plek dan de server, en behandel hem als vertrouwelijk: er staan gesprekken, documenten en sleutels in.

## Stap 3: haal de nieuwe versie op

Noteer eerst welke versie er nu draait, zodat je terug kunt:

```sh
git rev-parse HEAD
```

Haal daarna de nieuwe code op:

```sh
git fetch origin
git checkout main
git pull --ff-only origin main
```

De GovChat-bridge bouwt Compose uit een vaste commit van de bridge-repository; die commit staat in `docker-compose.yml` en gaat dus vanzelf mee met de nieuwe code. Gebruik je een eigen checkout via `N8N_OPENAI_BRIDGE_BUILD_CONTEXT`, werk die dan zelf bij.

## Stap 4: vergelijk de configuratie

Vergelijk `.env.example` met je eigen `.env` en neem nieuwe variabelen over:

```sh
diff <(grep -oE '^[A-Z0-9_]+' .env.example | sort -u) <(grep -oE '^[A-Z0-9_]+' .env | sort -u)
```

Regels die met `<` beginnen, staan wel in het voorbeeld maar niet in jouw `.env`. Lees bij elke nieuwe variabele het commentaar in `.env.example`. Een lege waarde betekent meestal dat de standaard geldt, maar een nieuw geheim moet je zelf invullen.

Controleer daarna of de samengestelde configuratie geldig is:

```sh
docker compose … config --quiet
```

Dit commando controleert alleen de opbouw van de bestanden. Het merkt niet of een geheim leeg is.

Draai daarna de migraties die vóór het starten moeten gebeuren, zoals een nieuwe variabele die een waarde moet krijgen:

```sh
make migraties FASE=voor-start
```

Deze stap maakt ook de bestanden die `git pull` net heeft geschreven leesbaar voor de containers. Op een server met een strenge `umask` (zoals `077`) krijgen nieuwe bestanden anders rechten waarmee alleen de eigenaar ze kan lezen; de proxy geeft dan een 403 op het startscherm en de rondleiding, en LibreChat kan zijn scripts niet laden. Draai de migraties daarom als de eigenaar van de bestanden, meestal met `sudo`.

Zie [Migraties](migraties.md). Wil je eerst zien wat er gaat gebeuren, gebruik dan `make migraties-controleren`.

## Stap 5: werk de containers bij

```sh
docker compose … up -d --build
```

Compose bouwt de images die bij de repository horen opnieuw (onder meer GovChat Admin en de bridge) en maakt de containers opnieuw aan waarvan de configuratie is veranderd. Gebruikers merken een korte onderbreking.

Compose kijkt daarbij alleen naar de Compose-configuratie, niet naar de inhoud van gekoppelde bestanden. De proxy leest zijn nginx-configuratie uit zo'n bestand en alleen bij het starten. Daarom maakt de migratie `20261218-proxyconfig-vernieuwen` in stap 6 de proxy opnieuw aan als zijn configuratie in de repository is veranderd. Zonder die stap kan een nieuwe pagina, zoals `/anonimiseren/`, een 404-melding van LibreChat geven.

Gebruik je de images die CI heeft gebouwd, zet dan eerst de digests van de nieuwe versie in `.env` en gebruik `pull` en `up -d --no-build`. Zie [Images uit CI](images-uit-ci.md).

Kijk of alles draait:

```sh
docker compose … ps
docker compose … logs --tail=50 librechat n8n govchat-overlay-admin
```

## Stap 6: laad de workflows

De assistent en zijn hulpmiddelen zijn n8n-workflows uit `agents/n8n/workflows`. Na een upgrade laad je ze opnieuw:

```sh
make reload-workflows
```

Dit importeert en publiceert de workflows, wacht tot `n8n-bootstrap` klaar is en herstart n8n. De `Makefile` gebruikt kaal `docker compose`. Gebruik je eigen `-f`-bestanden of profielen, geef die dan mee:

```sh
make reload-workflows COMPOSE="docker compose …"
```

Zonder Make zijn het deze drie commando's:

```sh
AGENTS_BOOTSTRAP_FORCE=true docker compose … up -d --force-recreate n8n-bootstrap
docker compose … wait n8n-bootstrap
docker compose … restart n8n
```

Wil je alleen de gewijzigde workflows laden, of staan op deze server workflows bewust uit (in `.env` of in GovChat Admin → Orchestrator), lees dan [Workflows gericht laden en bewust uitzetten](workflows-gericht-laden.md).

Heb je de kennisbank in gebruik, lees dan eerst de [beheerhandleiding van de kennisbank](document-library.md): die schrijft een gerichte import voor in plaats van deze brede.

Draai daarna de migraties die een draaiende stack nodig hebben:

```sh
make migraties FASE=na-start
```

## Stap 7: controleer

Kijk eerst of alle diensten gezond zijn: `docker compose … ps` toont bij elke dienst die blijft draaien `healthy`. Een dienst die op `starting` blijft staan of `unhealthy` wordt, bekijk je met `docker compose … logs <service>`. Zie [gezondheid, logboeken en geheugen](deployment-configuration.md#gezondheid-logboeken-en-geheugen).

Loop daarna als gebruiker en als beheerder na:

1. Aanmelden werkt, met SSO als je dat gebruikt.
2. Een gewone vraag in de chat krijgt antwoord.
3. Een vraag waarbij de assistent een hulpmiddel gebruikt, werkt. Bijvoorbeeld: "Welke feestdagen zijn er deze maand?"
4. Een vraag over een geüpload document werkt.
5. Elke app in het appmenu opent, en eerder werk staat er nog.
6. GovChat Admin opent en toont je eigen instellingen.
7. Eerdere gesprekken staan er nog.

Laat gebruikers de pagina opnieuw laden; de browser kan oude bestanden vasthouden.

## Teruggaan naar de vorige versie

Werkt de nieuwe versie niet, ga dan terug:

1. Stop de stack: `docker compose … down`.
2. Zet de code terug op de versie uit stap 3: `git checkout <commit>`.
3. Zet de back-up uit stap 2 terug, als de nieuwe versie gegevens heeft gewijzigd: `make restore BACKUP=<bestand>`. Bij twijfel: terugzetten. Dat start de stack ook weer.
4. Start anders opnieuw met `docker compose … up -d --build`, en laad in beide gevallen de workflows zoals in stap 6.

Alleen de code terugzetten is niet altijd genoeg: een nieuwere versie kan gegevens in een vorm hebben opgeslagen die de oudere niet leest.

## Als er iets misgaat

| Wat je ziet | Waar je kijkt |
| --- | --- |
| De chat geeft een verbroken verbinding | Open je de chat op het adres uit `PUBLIC_BASE_URL`? De proxy weigert elk ander adres. |
| De assistent geeft bij elke vraag een fout | Draait `govchat-overlay-admin`? De assistent haalt daar zijn instellingen op. Start met het profiel `admin-overlay`. |
| Een hulpmiddel ontbreekt of doet het oude | Zijn de workflows geladen (stap 6)? Kijk in de log van `n8n-bootstrap`. |
| Een container blijft herstarten | `docker compose … logs <service>`; vaak een lege of ongeldige waarde in `.env`. |
| Een container blijft herstarten met `OOMKilled` | De dienst raakt zijn geheugengrens. Verhoog `GOVCHAT_MEM_<DIENST>` in `.env` en draai `docker compose … up -d`. Zie [geheugengrenzen](deployment-configuration.md#geheugengrenzen). |
| `up` stopt met *dependency failed to start* of *is unhealthy* | Een dienst waar een andere op wacht, werd niet gezond. Bekijk de log van die dienst en `docker inspect --format '{{json .State.Health}}' <container>`. |
| Een instelling uit `.env` lijkt niet te werken | Een opgeslagen waarde in GovChat Admin gaat voor. |
