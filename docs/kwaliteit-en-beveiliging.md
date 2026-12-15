# Kwaliteit en beveiliging van de repository

Dit document beschrijft welke automatische controles er op deze repository draaien, wat je lokaal kunt draaien en welke instellingen een beheerder van de GitHub-repository nog moet aanzetten. Werkregels voor bijdragers (mensen en AI-assistenten) staan in [AGENTS.md](../AGENTS.md).

## Overzicht van de controles

| Workflow | Wanneer | Wat | Blokkerend |
|---|---|---|---|
| **Kwaliteitschecks** (`kwaliteit.yml`) | Iedere PR, push naar `dev`/`main` | `node --check` op alle JS, Python-compilatie, geldige JSON, Compose-config, Ruff (alleen echte fouten), ShellCheck (foutniveau), statische LLM-eval, n8n-workflowvalidatie, actionlint en zizmor | Ja |
| **Beveiliging** (`beveiliging.yml`) | Iedere PR, push, wekelijks | Dependency review (nieuwe afhankelijkheden met kwetsbaarheid *high* of hoger), gitleaks op nieuwe commits, CodeQL voor JavaScript, Python en Actions | Ja |
| **Orchestrator LLM-eval** (`orchestrator-llm-eval.yml`) | PR's die de orkestrator, standaardprompt of cases raken; wekelijks; handmatig | Laat een klein model (Azure OpenAI of LiteLLM, via secrets) de vaste testvragen beantwoorden en controleert de toolkeuze | Nee, rapporterend |
| **OpenSSF Scorecard** (`scorecard.yml`) | Push naar `main`, wekelijks | Score voor supply-chain-hygiëne | Nee |
| **LibreChat public regression** (`librechat-regression.yml`) | Iedere PR, push naar `dev`/`main` | De regressiesuite (`scripts/run_regressions.py`): Node- en Python-tests in geïsoleerde containers en op de host, zie hieronder | Ja |
| MCP runtime regression | Bestaand | MCP-registry en expressieparser | Ja |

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

## Lokaal draaien

```sh
make lint               # statische checks uit CI (ontbrekende tools worden overgeslagen)
make check              # Compose en n8n-workflowexports; samen met make lint dekt dit de Kwaliteitschecks, op de JSON-controle na
make eval-static        # eval-cases tegen de workflow, zonder model
EVAL_BASE_URL=http://localhost:4000/v1 EVAL_API_KEY=$LITELLM_API_KEY make eval-orchestrator   # toolkeuze via de lokale LiteLLM
python3 scripts/run_regressions.py                     # volledige publieke regressiesuite
```

De regressiesuite kopieert alleen bestanden die git kent. Doe dus eerst `git add` voor nieuwe bestanden; committen hoeft niet. Tests van het beheerpaneel die je los met `node --test` draait, hebben de afhankelijkheden van het paneel nodig: draai eenmalig `npm ci` in `services/admin-overlay/admin` en zet `NODE_PATH` op de map `node_modules` daar.

Optionele tools: `pip install ruff shellcheck-py zizmor` en [actionlint](https://github.com/rhysd/actionlint).

## De LLM-eval van de orkestrator

De orkestrator kiest op basis van de systeemprompt en de toolbeschrijvingen welke tool hij aanroept. Een kleine wijziging in een beschrijving kan die keuze ongemerkt veranderen. De eval bouwt zonder draaiende stack na wat het model ziet en legt een vaste set Nederlandse testvragen voor aan een goedkoop model. Zo zie je per PR of de routering nog klopt. Uitleg, opties en het toevoegen van cases staan in [tests/orchestrator/llm-eval/README.md](../tests/orchestrator/llm-eval/README.md).

Voor de modelrun in CI zijn de secrets `EVAL_BASE_URL` en `EVAL_API_KEY` en de variabele `EVAL_MODEL` nodig (zie de kop van de workflow). Zonder die secrets draait alleen de statische controle.

Zet de modelrun pas op blokkerend als de score een paar weken stabiel is (verwijder dan `continue-on-error` in de workflow).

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

- **`test_openbesluitvorming_transfer.py` faalt op `dev`** (34 van de 45 tests). `scripts/openbesluitvorming-transfer.py` kent de kolom `documents.resumable_claim` niet, die de ingest later heeft gekregen, en weigert daardoor de huidige ingest-database met `sqlite_columns_mismatch`. De test staat daarom met die reden in `NOT_IN_SUITE`. Werk het overdrachtsscript bij en haal de regel dan weg.
- **Een deel van de tests draait nog niet in CI**, omdat ze een eigen harnas nodig hebben: de document-extractor (`tests/document-processing/`), de tika-decoder (`services/tika-decoder/test_decoder.py`), de Entra- en TOPdesk-identiteitstests tegen de bridge (`tests/librechat-entra.test.cjs`, `tests/topdesk-company-graph.test.cjs`, `tests/topdesk-bridge-runtime.test.cjs`). De volledige lijst met redenen staat in `NOT_IN_SUITE`.
- **Er is geen test die de hele stack start** en geen browsertest in CI. De smoketests in `tests/overlay/`, `tests/manual/` en `tests/settings/` draai je met de hand tegen een draaiende omgeving.
- **Ongepinde images in `docker-compose.yml`**: onder meer `librechat-rag-api-dev-lite:latest`, `librechat-admin-panel:latest`, `pgadmin4:latest`, `litellm-database:main-stable` en de bridge op `:main`. Een herstart kan daardoor ongemerkt een andere versie ophalen. Pin ze op een versie (en liefst een digest).
- **Ruff en ShellCheck** draaien nu alleen op het strengste foutniveau, omdat de bestaande code op lagere niveaus meldingen heeft (31 Ruff-meldingen in de `F`-regels, 10 ShellCheck-waarschuwingen). Verhoog het niveau stap voor stap als die zijn opgelost.
