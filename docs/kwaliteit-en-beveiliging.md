# Kwaliteit en beveiliging van de repository

Dit document beschrijft welke automatische controles er op deze repository draaien, wat je lokaal kunt draaien en welke instellingen een beheerder van de GitHub-repository nog moet aanzetten. Werkregels voor bijdragers (mensen en AI-assistenten) staan in [AGENTS.md](../AGENTS.md).

## Overzicht van de controles

| Workflow | Wanneer | Wat | Blokkerend |
|---|---|---|---|
| **Kwaliteitschecks** (`kwaliteit.yml`) | Iedere PR, push naar `dev`/`main` | `node --check` op alle JS, Python-compilatie, geldige JSON, Compose-config, Ruff (alleen echte fouten), ShellCheck (foutniveau), licentie per bestand (REUSE), statische LLM-eval, n8n-workflowvalidatie, `publiccode.yml` (publiccode-parser), actionlint en zizmor, de tests van de detectieservice voor Anonimiseren en van de documentextractor (contract met Tika, Excel met macro's, uitrol) | Ja |
| **Beveiliging** (`beveiliging.yml`) | Iedere PR, push, wekelijks | Dependency review (nieuwe afhankelijkheden met kwetsbaarheid *high* of hoger), gitleaks op nieuwe commits, CodeQL voor JavaScript, Python en Actions | Ja |
| **Orchestrator LLM-eval** (`orchestrator-llm-eval.yml`) | PR's die de orkestrator, standaardprompt of cases raken; wekelijks; handmatig | Laat een klein model (Azure OpenAI of LiteLLM, via secrets) de vaste testvragen beantwoorden en controleert de toolkeuze | Nee, rapporterend |
| **OpenSSF Scorecard** (`scorecard.yml`) | Push naar `main`, wekelijks | Score voor supply-chain-hygiëne | Nee |
| **End-to-end tests** (`e2e.yml`) | Iedere PR naar `dev`/`main`, elke nacht, handmatig | Start de hele stack op de runner, met LibreChat in de standaardversie, in v0.8.9 en in v0.9.0-rc1, vanuit een checkout met de rechten van een strenge umask. Daarna een rooktest (alle containers draaien en zijn gezond, elk overlaybestand en elke app-pagina geeft 200, geen rechtenfouten in de logboeken), de verzonnen gesprekken door LibreChat, de bridge, n8n, LiteLLM en de tools met een scriptbaar nepmodel, en een browsertest met Playwright: inloggen, startscherm, rondleiding uit het accountmenu en de bestandskaart van een gemaakt Word-document. Optioneel ook met een echt model, zie hieronder | Ja (nepmodel) |
| **LibreChat public regression** (`librechat-regression.yml`) | Iedere PR, push naar `dev`/`main` | De regressiesuite (`scripts/run_regressions.py`): Node- en Python-tests in geïsoleerde containers en op de host, zie hieronder | Ja |
| **LibreChat vooruitblik** (`librechat-vooruitblik.yml`) | Wekelijks, handmatig | Leest de broncode van de ondersteunde LibreChat-versies en van de `dev`-branch van LibreChat en controleert of de haken van GovChat-NL nog passen; zie [Vooruitblik op een nieuwe LibreChat](librechat-vooruitblik.md) | Alleen voor de ondersteunde versies |
| MCP runtime regression | Bestaand | MCP-registry en expressieparser | Ja |
| **Images bouwen** (`images.yml`) | Iedere PR naar `dev`/`main` | Bouwt elk eigen image zonder te pushen, vanuit een checkout met de rechten van een strenge umask, en controleert of de containergebruiker de eigen bestanden kan lezen (`tests/images/leesbaar.sh`) en of de SBOM geldig is en klein genoeg om te ondertekenen. De twee Tika-images krijgen een rooktest (`tests/images/tika-rooktest.py`): tekst uit PDF en Word, OCR op een afbeelding en op een gescande PDF, en de aanroepen zoals de diensten ze doen. `tests/test_images_workflow.py` bewaakt dat elk Dockerfile erin staat | Ja |
| **Build and push Docker images** (`build.yml`) | Push naar `dev`/`main`, handmatig | Bouwt alle eigen images, zet ze in de GitHub Container Registry, ondertekent ze met cosign, zet er een ondertekende herkomstverklaring en SBOM bij, scant ze op bekende kwetsbaarheden (Security-tabblad) en verzamelt de digests in een artifact; zie [Images uit CI](images-uit-ci.md) | Nee |
| **Images scannen** (`images-scannen.yml`) | Elke maandag, handmatig | Scant de images van `main` opnieuw op bekende kwetsbaarheden, zodat het Security-tabblad ook zonder nieuwe build actueel blijft | Nee |

Daarnaast houdt **Dependabot** (`.github/dependabot.yml`) maandelijks GitHub Actions, de npm-afhankelijkheden van de admin, de Python-requirements en de Docker-basisimages bij. Versie-updates gaan naar `dev`. Minor- en patchupdates worden per ecosysteem in één PR gebundeld; een major-update komt als losse PR, zodat je die apart kunt beoordelen. Beveiligingsupdates komen direct binnen, ook buiten het maandschema, en worden per ecosysteem gebundeld.

Een paar upgrades worden bewust genegeerd, omdat ze een geplande migratie vragen:

- **Express 5** in de admin: de routesyntax verandert.
- **Node- en Python-runtimes en Apache Tika** in de Docker-basisimages: alleen patchupdates komen automatisch; een nieuwe Node- of Tika-major of een nieuwe Python-versie (zoals 3.13 → 3.14) voer je los en gepland door.
- **pypdf** in de OpenBesluitvorming-ingest: de versie zit in de cachesleutel van de paginagewijze PDF-extractie (`pdf_pages.py`). Een update laat alle PDF's opnieuw verwerken.

De LibreChat-image valt erbuiten: die volgt het eigen releaseproces (`scripts/librechat_release.py`).

## Welke tests de regressiesuite draait

`scripts/run_regressions.py` kiest de tests met vaste patronen per image (LibreChat, n8n, bridge, admin) en een lijst met Python-tests die op de host draaien. Een test in een nieuwe map valt daar niet vanzelf onder. Daarom bewaakt `tests/test_regression_runner.py` de volledigheid: ieder testbestand (`*.test.js`, `*.test.cjs`, `*.test.mjs`, `test_*.py`) moet óf door de suite gedraaid worden, óf met een reden in `NOT_IN_SUITE` in `scripts/run_regressions.py` staan. Staat een testbestand in geen van beide, dan faalt de suite.

- **Nieuwe test toegevoegd en de suite faalt hierop?** Voeg het bestand of de map toe aan het patroon van de image waarin de test hoort te draaien.
- **`NOT_IN_SUITE` is geen quarantaine.** De lijst maakt zichtbaar welke tests CI nog niet dekt en waarom (een andere workflow draait ze, of ze hebben een harnas nodig dat de suite nog niet biedt). Een falende test repareer je; je parkeert hem daar niet om groen te krijgen.

De suite haalt de images tegelijk op en draait de onafhankelijke testgroepen (per image) naast elkaar, zodat een PR sneller uitsluitsel krijgt. De uitvoer van een opdracht verschijnt dan in één blok zodra die klaar is, met de duur erachter. Met `python3 scripts/run_regressions.py --jobs 1` draait alles na elkaar met directe uitvoer; dat leest makkelijker bij het zoeken naar een fout.

## Docker Hub in CI: anoniem ophalen of met eigen login

De runners van GitHub hebben zelf inloggegevens voor Docker Hub in `~/.docker/config.json`. Die zijn niet van dit project en we beheren ze niet. Weigert Docker Hub ze, dan faalt elke build en elke pull: eerst met `401 incorrect username or password`, en na een paar pogingen met `429 too many failed login attempts`. Een anonieme pull werkt dan nog wel.

Daarom begint elke job die images ophaalt of bouwt met de stap **Docker Hub anoniem**. Die maakt `~/.docker/config.json` op de runner leeg, zodat Docker Hub-pulls anoniem gaan. Het inloggen bij `ghcr.io` (`docker/login-action`) schrijft daarna in hetzelfde bestand. De stap verlegt `DOCKER_CONFIG` bewust niet: het ondertekenen met `actions/attest` leest de inlog voor `ghcr.io` altijd uit `~/.docker/config.json`. `tests/test_build_workflow.py` controleert dat die stap vóór het inloggen staat.

### Eigen Docker Hub-login tegen de pull-limiet

Anoniem ophalen valt onder de lage pull-limiet van Docker Hub per IP-adres. De runners van GitHub delen hun adressen, dus een job faalt soms met `toomanyrequests` terwijl er niets mis is met de code. Met een eigen, alleen-lezen login geldt de limiet van het account.

Maak daarvoor twee repositorysecrets aan onder **Settings → Secrets and variables → Actions → Secrets**:

| Secret | Waarde |
|---|---|
| `DOCKERHUB_USERNAME` | De gebruikersnaam van het Docker Hub-account. |
| `DOCKERHUB_TOKEN` | Een persoonlijk toegangstoken van dat account met alleen de rechten **Public Repo Read-only**. Nooit het wachtwoord. |

Direct na **Docker Hub anoniem** volgt in elke job de stap **Docker Hub-login**. Zijn beide secrets er, dan logt die stap in bij `docker.io`; het token gaat via `--password-stdin`, niet via de opdrachtregel. Ontbreken ze, zoals in forks en bij Dependabot, dan doet de stap niets en blijven pulls anoniem. Mislukt het inloggen, dan geeft de stap een waarschuwing en gaat de job anoniem verder.

`scripts/run_regressions.py` gebruikt een eigen, lege Docker-configuratie. Staan `DOCKERHUB_USERNAME` en `DOCKERHUB_TOKEN` in de omgeving, dan schrijft het script alleen die Docker Hub-login in een aparte map buiten de bronkopie. Die kopie wordt in testcontainers gekoppeld en als bouwcontext gebruikt, dus het token komt daar niet in terecht. Lokaal hoef je niets in te stellen.

Een token intrekken of vervangen doe je in Docker Hub onder **Account settings → Personal access tokens**; werk daarna het secret bij.

## Lokaal draaien

```sh
make lint               # statische checks uit CI (ontbrekende tools worden overgeslagen)
make check              # Compose en n8n-workflowexports; samen met make lint dekt dit de Kwaliteitschecks, op de JSON-controle na
make eval-static        # eval-cases tegen de workflow, zonder model
make publiccode         # publiccode.yml valideren (ook onderdeel van make lint)
EVAL_BASE_URL=http://localhost:4000/v1 EVAL_API_KEY=$LITELLM_API_KEY make eval-orchestrator   # toolkeuze via de lokale LiteLLM
python3 scripts/run_regressions.py                     # volledige publieke regressiesuite
make e2e                # hele stack starten en gesprekken afspelen met het nepmodel (Docker nodig, ongeveer een kwartier)
```

De regressiesuite kopieert alleen bestanden die git kent. Doe dus eerst `git add` voor nieuwe bestanden; committen hoeft niet. Tests van het beheerpaneel die je los met `node --test` draait, hebben de afhankelijkheden van het paneel nodig: draai eenmalig `npm ci` in `services/admin-overlay/admin` en zet `NODE_PATH` op de map `node_modules` daar.

Optionele tools: `pip install ruff shellcheck-py zizmor reuse`, [actionlint](https://github.com/rhysd/actionlint) en, met Go, `go install github.com/italia/publiccode-parser-go/v5/publiccode-parser@v5.4.3`.

## De LLM-eval van de orkestrator

De orkestrator kiest op basis van de systeemprompt en de toolbeschrijvingen welke tool hij aanroept. Een kleine wijziging in een beschrijving kan die keuze ongemerkt veranderen. De eval bouwt zonder draaiende stack na wat het model ziet en legt een vaste set Nederlandse testvragen voor aan een goedkoop model. Zo zie je per PR of de routering nog klopt. Uitleg, opties en het toevoegen van cases staan in [tests/orchestrator/llm-eval/README.md](../tests/orchestrator/llm-eval/README.md).

Voor de modelrun in CI zijn de secrets `EVAL_BASE_URL` en `EVAL_API_KEY` en de variabele `EVAL_MODEL` nodig (zie de kop van de workflow). Zonder die secrets draait alleen de statische controle.

Zet de modelrun pas op blokkerend als de score een paar weken stabiel is (verwijder dan `continue-on-error` in de workflow).

## End-to-end tests

De end-to-end tests starten de hele stack in een wegwerpomgeving en sturen gesprekken door dezelfde route als een gebruiker: LibreChat, de bridge, de orkestrator in n8n, LiteLLM en de tools. Een scriptbaar nepmodel neemt de plaats van het taalmodel in en bepaalt welke tool wordt aangeroepen. Daardoor draaien de tests op iedere PR, zonder sleutel en zonder kosten, en hangt de uitkomst niet van een model af. Uitleg, het toevoegen van scenario's en de maatregelen voor geheimhouding staan in [tests/e2e/README.md](../tests/e2e/README.md).

Dezelfde scenario's kunnen ook tegen een echt model draaien (Claude via de Anthropic API). Dat staat uit totdat een beheerder het aanzet:

1. Maak de environments `e2e-nightly` (alleen de branch `dev`) en `e2e-pr` (met een verplichte reviewer) aan onder **Settings → Environments**.
2. Zet in beide de secrets `E2E_ANTHROPIC_API_KEY` en `E2E_MODEL`.
3. Zet de repositoryvariabele `E2E_MODEL_ENABLED` op `true` (**Settings → Secrets and variables → Actions → Variables**).

Zonder variabele wordt de job overgeslagen; met de variabele maar zonder secret slaat de job de modelrun over en blijft de workflow groen. Per run begrenst LiteLLM de kosten (`E2E_RUN_BUDGET_USD`); stel daarnaast in de Claude Console een bestedingslimiet in voor de workspace van de sleutel.

## Instellingen die een beheerder moet aanzetten

Deze instellingen staan nu **uit** en kunnen niet vanuit de code worden aangezet. Alle onderdelen zijn gratis voor een publieke repository.

1. **Settings → Code security**
   - *Dependency graph*: aan. Zonder dit faalt `Nieuwe afhankelijkheden controleren` met 403; die job staat daarom tijdelijk op `continue-on-error`. Haal dat weg in `beveiliging.yml` zodra de graph aanstaat.
   - *Dependabot alerts*: aan.
   - *Dependabot security updates*: aan. Let op: deze PR's gaan altijd naar de standaardbranch (`main`), niet naar `dev`. Overweeg daarom `dev` de standaardbranch te maken; dan landen ook beveiligingsupdates en externe PR's standaard op de integratiebranch.
   - *Secret scanning* en *Push protection*: aan. Push protection weigert een push met een herkend geheim.
   - *Private vulnerability reporting*: aan (nodig voor [SECURITY.md](../SECURITY.md)).
   - *Code scanning*: laat *default setup* **uit**; de workflow `beveiliging.yml` doet CodeQL al (beide tegelijk geeft een conflict).
2. **Settings → Rules → Rulesets**, een ruleset voor `dev` en `main`:
   - Pull request verplicht, minimaal één goedkeuring (voor `main` ook *Require review from Code Owners*).
   - *Require status checks to pass*: `Syntax en structuur`, `GitHub Actions lint en beveiliging`, `Geheimen (gitleaks)`, `Nieuwe afhankelijkheden controleren`, `CodeQL (javascript-typescript)`, `CodeQL (python)`, `CodeQL (actions)` en `regression`.
   - *Block force pushes* en *Restrict deletions*.
3. **Settings → Actions → General**: *Workflow permissions* op *Read repository contents* (de workflows vragen zelf om meer waar nodig) en *Allow GitHub Actions to create and approve pull requests* uit.
4. **Settings → General**:
   - *Features → Discussions*: aan. De issuesjablonen en [CONTRIBUTING.md](../CONTRIBUTING.md) sturen vragen en losse ideeën daarheen; issues blijven voor afgesproken werk.
   - Beschrijving, website en onderwerpen (het tandwiel bij *About* op de voorpagina). Die maken de repository vindbaar; de waarden staan in het commando hieronder.

Met de GitHub CLI kan het vierde blok zo (als beheerder):

```sh
gh api -X PATCH repos/govchat-nl/govchat-nl \
  -F has_discussions=true \
  -f homepage='https://govchat-nl.github.io/' \
  -f description='Open-source AI-platform voor en door Nederlandse overheidsorganisaties: een assistent in de chat en apps voor vaste taken, in eigen beheer. Gebouwd op LibreChat, n8n en LiteLLM.'
gh api -X PUT repos/govchat-nl/govchat-nl/topics \
  -f 'names[]=overheid' -f 'names[]=government' -f 'names[]=netherlands' -f 'names[]=ai' \
  -f 'names[]=generative-ai' -f 'names[]=llm' -f 'names[]=chatbot' -f 'names[]=librechat' \
  -f 'names[]=n8n' -f 'names[]=litellm' -f 'names[]=publiccode' -f 'names[]=eupl' -f 'names[]=open-source'
```

Met de GitHub CLI kan het eerste blok zo (als beheerder):

```sh
gh api -X PUT repos/govchat-nl/govchat-nl/vulnerability-alerts   # zet ook de dependency graph aan
gh api -X PUT repos/govchat-nl/govchat-nl/automated-security-fixes
gh api -X PUT repos/govchat-nl/govchat-nl/private-vulnerability-reporting
gh api -X PATCH repos/govchat-nl/govchat-nl \
  -f 'security_and_analysis[secret_scanning][status]=enabled' \
  -f 'security_and_analysis[secret_scanning_push_protection][status]=enabled'
```

## Bekende problemen (gevonden bij het opzetten)

- **Een deel van de tests draait nog niet in CI**, omdat ze een eigen harnas nodig hebben: de document-extractor (`tests/document-processing/`), de tika-decoder (`services/tika-decoder/test_decoder.py`), de Entra- en TOPdesk-identiteitstests tegen de bridge (`tests/librechat-entra.test.cjs`, `tests/topdesk-company-graph.test.cjs`, `tests/topdesk-bridge-runtime.test.cjs`). De volledige lijst met redenen staat in `NOT_IN_SUITE`.
- **Er is geen browsertest in CI.** De end-to-end tests starten de hele stack, maar controleren de weergave in de browser niet. De smoketests in `tests/overlay/`, `tests/manual/` en `tests/settings/` draai je met de hand tegen een draaiende omgeving.
- **Ruff en ShellCheck** draaien nu alleen op het strengste foutniveau, omdat de bestaande code op lagere niveaus meldingen heeft (31 Ruff-meldingen in de `F`-regels, 10 ShellCheck-waarschuwingen). Verhoog het niveau stap voor stap als die zijn opgelost.
