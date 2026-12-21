# Convenience wrapper around the docker compose stack.
# Run `make help` for the list of targets.

COMPOSE := docker compose

.PHONY: help env controleer-config up up-kern demo demo-stop demo-wissen opruimen-uitgezet up-n8n down logs referentie reload-workflows reload-workflows-gericht check-projects check-compose-files migraties migraties-controleren rebuild-admin check librechat-vooruitblik lint publiccode eval-static eval-orchestrator e2e e2e-unit ronde ronde-inloggen test-beleidskompas generate-stap1 changelog release-voorbereiden release-volgende images-controleren backup restore backup-controleren hersteltest

help: ## Show this help
	@grep -E '^[a-zA-Z0-9_-]+:.*## ' $(MAKEFILE_LIST) | sed -E 's/:.*## /: /' | sort

env: ## Create .env from .env.example if it doesn't exist yet
	@test -f .env || (cp .env.example .env && echo "Created .env - fill in the required secrets (see README.md)")

controleer-config: ## Controleer .env vóór het starten: ontbrekende, voorbeeld- en ongeldige waarden (alleen lezen; toont nooit waarden)
	python3 scripts/controleer-config.py

# Stopt bij fouten in .env; met CONFIG_NEGEREN=1 start de stack toch.
CONFIG_VOOR_START = @python3 scripts/controleer-config.py --stil || { test -n "$(CONFIG_NEGEREN)" && echo "CONFIG_NEGEREN staat aan: toch starten."; }

up: env ## Start the full stack (checks .env first; CONFIG_NEGEREN=1 starts anyway)
	$(CONFIG_VOOR_START)
	$(COMPOSE) up -d

up-kern: env ## Start alleen de kern: chat via LiteLLM, zonder n8n en bridge (zie docs/kern-en-profielen.md)
	COMPOSE_PROFILES= LIBRECHAT_CONFIG_PATH=./librechat.kern.yaml $(COMPOSE) up -d

demo: ## Demo in tien minuten: kern met nepmodel en verzonnen gebruiker, zonder .env of sleutels; niet voor productie (zie docs/demo.md)
	scripts/demo.sh start

demo-stop: ## Stop de demo; gesprekken en het demo-account blijven bewaard
	scripts/demo.sh stop

demo-wissen: ## Stop de demo en verwijder al zijn gegevens en geheimen
	scripts/demo.sh wissen

opruimen-uitgezet: ## Toon containers van uitgezette profielen; met UITVOEREN=ja stoppen en verwijderen
	UITVOEREN="$(UITVOEREN)" scripts/opruimen-uitgezet.sh "$(COMPOSE)"

up-n8n: env ## Start only n8n and LiteLLM (to test workflows without the full UI)
	$(CONFIG_VOOR_START)
	$(COMPOSE) up -d n8n-postgres litellm-postgres litellm n8n n8n-runners

down: ## Stop and remove all containers and the network (keeps the data volumes and /opt/librechat)
	$(COMPOSE) down

logs: ## Tail the logs of all services, or of one: make logs service=n8n
	$(COMPOSE) logs -f $(service)

referentie: ## Read-only: zoek de referentiecode uit een foutmelding op in de logregels: make referentie CODE=3f9a1c07be
	@python3 scripts/referentie-zoeken.py "$(CODE)" --compose "$(COMPOSE)"

reload-workflows: ## Re-import and publish the workflows from agents/n8n/workflows, then restart n8n
	AGENTS_BOOTSTRAP_FORCE=true $(COMPOSE) up -d --force-recreate n8n-bootstrap
	$(COMPOSE) wait n8n-bootstrap
	$(COMPOSE) restart n8n

reload-workflows-gericht: ## Alleen BESTANDEN="map/a.json map/b.json" plus de orchestrator opnieuw laden
	@test -n "$(BESTANDEN)" || { echo 'Geef BESTANDEN="..." mee (paden binnen agents/n8n/workflows)'; exit 2; }
	AGENTS_IMPORT_FILES="$(BESTANDEN)" $(COMPOSE) up -d --force-recreate n8n-bootstrap
	$(COMPOSE) wait n8n-bootstrap
	$(COMPOSE) restart n8n

check-projects: ## Read-only check that LibreChat v0.8.9 projects reach n8n in the running stack
	COMPOSE="$(COMPOSE)" scripts/check-project-context.sh

check-compose-files: ## Read-only check that this server uses one fixed list of Compose files and has no local changes in tracked files
	python3 scripts/check-compose-files.py

migraties: ## Run pending deployment migrations from migraties/ in order (optional: FASE=voor-start or FASE=na-start)
	python3 scripts/migraties.py uitvoeren $(if $(FASE),--fase $(FASE))

migraties-controleren: ## Read-only: show which deployment migrations are still pending (exit 1 if any)
	python3 scripts/migraties.py controleren $(if $(FASE),--fase $(FASE))

backup: ## Back-up van de draaiende installatie maken (databases, bestanden, .env); zie docs/back-up-en-herstel.md
	COMPOSE="$(COMPOSE)" python3 scripts/backup.py maken $(if $(DOEL),--doel "$(DOEL)")

restore: ## Een back-up terugzetten: make restore BACKUP=pad/naar/govchat-backup-....tar (JA=1 slaat de bevestiging over)
	@test -n "$(BACKUP)" || { echo "Gebruik: make restore BACKUP=pad/naar/govchat-backup-JJJJMMDD-UUMMSS.tar"; exit 2; }
	COMPOSE="$(COMPOSE)" python3 scripts/backup.py terugzetten "$(BACKUP)" $(if $(JA),--ja)

backup-controleren: ## Een back-up controleren zonder iets te wijzigen: make backup-controleren BACKUP=...
	@test -n "$(BACKUP)" || { echo "Gebruik: make backup-controleren BACKUP=pad/naar/back-up"; exit 2; }
	python3 scripts/backup.py controleren "$(BACKUP)"

hersteltest: ## Wegwerpinstallatie met verzonnen gegevens back-uppen, weggooien en terugzetten (needs Docker)
	python3 tests/herstel/hersteltest.py

rebuild-admin: ## Rebuild and restart the overlay admin
	$(COMPOSE) up -d --build govchat-overlay-admin

check: ## Validate the compose file, the workflow exports and the scripts (no running stack needed)
	$(COMPOSE) --env-file .env.example config --quiet
	node tests/agents/validate-workflows.js
	node --check n8n/bootstrap.js
	node --check services/admin-overlay/admin/server.js

librechat-vooruitblik: ## Check whether GovChat's hooks still fit a LibreChat source tree: make librechat-vooruitblik LIBRECHAT_SRC=/path/to/LibreChat
	@test -n "$(LIBRECHAT_SRC)" || { echo "Geef de map met de LibreChat-broncode: make librechat-vooruitblik LIBRECHAT_SRC=/pad/naar/LibreChat"; exit 2; }
	node scripts/librechat-upstream-contract.js "$(LIBRECHAT_SRC)"

lint: ## Static checks without a stack, as in the Kwaliteitschecks CI workflow (optional tools are skipped when missing)
	git ls-files -z '*.js' '*.cjs' '*.mjs' | xargs -0 -n1 node --check
	git ls-files -z '*.py' | xargs -0 python3 -m py_compile
	$(COMPOSE) --env-file .env.example config --quiet
	@if command -v ruff >/dev/null; then git ls-files -z '*.py' | xargs -0 ruff check --select E9,F63,F7,F82; else echo "ruff ontbreekt: pip install ruff"; fi
	@if command -v shellcheck >/dev/null; then git ls-files -z '*.sh' | xargs -0 shellcheck --severity=error; else echo "shellcheck ontbreekt: pip install shellcheck-py"; fi
	@if command -v reuse >/dev/null; then reuse lint --quiet && echo "REUSE: alle bestanden hebben een licentie"; else echo "reuse ontbreekt: pip install reuse"; fi
	@if command -v actionlint >/dev/null; then actionlint; else echo "actionlint ontbreekt: zie https://github.com/rhysd/actionlint"; fi
	@if command -v zizmor >/dev/null; then zizmor --offline .github/workflows/; else echo "zizmor ontbreekt: pip install zizmor"; fi
	node tests/orchestrator/llm-eval/run.js --static
	node --test tests/orchestrator/llm-eval/llm-eval.test.js
	python3 scripts/check-docs-index.py
	python3 scripts/check-instellingen.py
	python3 scripts/release.py check
	python3 -m unittest tests.test_image_pins tests.test_controleer_config
	@$(MAKE) --no-print-directory publiccode

publiccode: ## Validate publiccode.yml with publiccode-parser (go install github.com/italia/publiccode-parser-go/v5/publiccode-parser@v5.4.3)
	@if command -v publiccode-parser >/dev/null; then publiccode-parser -no-network publiccode.yml && echo "publiccode.yml is geldig"; else echo "publiccode-parser ontbreekt: go install github.com/italia/publiccode-parser-go/v5/publiccode-parser@v5.4.3"; fi

changelog: ## Rewrite the "Nog niet uitgebracht" section of CHANGELOG.md from the commits since the last release
	python3 scripts/release.py changelog --write

release-voorbereiden: ## Prepare a release on dev: make release-voorbereiden VERSIE=27.03.0 (sets VERSION and the CHANGELOG.md section)
	@test -n "$(VERSIE)" || { echo "Gebruik: make release-voorbereiden VERSIE=27.03.0"; exit 2; }
	python3 scripts/release.py prepare "$(VERSIE)"

release-volgende: ## After a release, on dev: make release-volgende VERSIE=27.06.0 (VERSION becomes 27.06.0-dev)
	@test -n "$(VERSIE)" || { echo "Gebruik: make release-volgende VERSIE=27.06.0"; exit 2; }
	python3 scripts/release.py next-dev "$(VERSIE)"

images-controleren: ## Check signature, provenance and SBOM of CI-built images: make images-controleren DIGESTS=image-digests.json (needs cosign and gh)
	@test -n "$(DIGESTS)" || { echo "Gebruik: make images-controleren DIGESTS=image-digests.json"; exit 2; }
	python3 scripts/controleer-images.py controleer --digests "$(DIGESTS)"

eval-static: ## Validate the orchestrator LLM-eval cases against the workflow (no model needed)
	node tests/orchestrator/llm-eval/run.js --static

eval-orchestrator: ## Run the orchestrator LLM-eval against a model; set EVAL_API_KEY (and EVAL_BASE_URL/EVAL_MODEL for LiteLLM)
	node tests/orchestrator/llm-eval/run.js --judge $(EVAL_ARGS)

e2e: ## Start a throwaway stack, replay the end-to-end scenarios with the model stub and remove the stack (needs Docker; see tests/e2e/README.md)
	node tests/e2e/run.js all

e2e-unit: ## Run the unit tests of the end-to-end harness, including the secret-leak test (no Docker needed)
	node --test tests/e2e/e2e-unit.test.js tests/e2e/gebruikersronde-browser.test.js

ronde: ## Gebruikersronde: simulated users log in, follow the tour, ask a question and open every app; set E2E_BASE_URL to run it against an existing server such as dev (see docs/gebruikersronde.md)
	node tests/e2e/run.js ronde

ronde-inloggen: ## Log in once yourself (e.g. via Entra) on E2E_BASE_URL and keep the session for make ronde
	node tests/e2e/run.js ronde-inloggen

test-beleidskompas: ## Run the Beleidskompas unit tests: step 1 logic and the page (no Docker needed)
	cd agents/beleidskompas && node --test
	cd overlay/src/apps/beleidskompas && node --test

generate-stap1: ## Regenerate the Beleidskompas step workflows (stap1 to stap4) from agents/beleidskompas
	cd agents/beleidskompas && node generate-workflow.js
