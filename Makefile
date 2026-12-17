# Convenience wrapper around the docker compose stack.
# Run `make help` for the list of targets.

COMPOSE := docker compose --profile admin-overlay

.PHONY: help env up down logs n8n-open n8n-close reload-workflows rebuild rebuild-admin check test-beleidskompas test-beleidskompas-db generate-workflows replenish-beleidskompas-db

help: ## Show this help
	@grep -E '^[a-zA-Z0-9_-]+:.*## ' $(MAKEFILE_LIST) | sed -E 's/:.*## /: /' | sort

env: ## Create .env from .env.example if it doesn't exist yet
	@test -f .env || (cp .env.example .env && echo "Created .env - fill in the required secrets (see README.md)")

up: env ## Start the full stack, including the overlay admin
	$(COMPOSE) up -d

down: n8n-close ## Stop and remove all containers and the network (keeps the data volumes and /opt/librechat)
	$(COMPOSE) down

logs: ## Tail the logs of all services, or of one: make logs service=n8n
	$(COMPOSE) logs -f $(service)

# Compose reads the extra setting from stdin, so the setting exists only in the
# n8n container that n8n-open starts.
n8n-open: n8n-close ## Open the n8n editor on http://localhost:5678 (this machine only) and save successful executions (the stack must be running)
	echo '{"services": {"n8n": {"environment": {"EXECUTIONS_DATA_SAVE_ON_SUCCESS": "all"}}}}' | $(COMPOSE) -f docker-compose.yml -f - up -d --no-deps n8n
	docker run --rm -d --name govchat-n8n-editor --network librechat-net -p 127.0.0.1:5678:5678 alpine/socat:1.8.0.3 TCP-LISTEN:5678,fork,reuseaddr TCP:n8n:5678
	@echo "n8n editor: http://localhost:5678 - log in with N8N_OWNER_EMAIL and N8N_OWNER_PASSWORD from .env"

n8n-close: ## Close the n8n editor; successful executions are saved until the next make up
	@docker rm -f govchat-n8n-editor >/dev/null 2>&1 || true

reload-workflows: ## Re-import and publish the workflows from agents/n8n/workflows, then restart n8n and the admin
	AGENTS_BOOTSTRAP_FORCE=true $(COMPOSE) up -d --force-recreate n8n-bootstrap
	$(COMPOSE) wait n8n-bootstrap
	$(COMPOSE) restart n8n
	$(COMPOSE) restart govchat-overlay-admin

rebuild: generate-workflows n8n-close ## Regenerate the workflows, rebuild the images and restart the whole stack, including the overlay admin, with the workflows re-imported (keeps the data)
	$(COMPOSE) down
	AGENTS_BOOTSTRAP_FORCE=true $(COMPOSE) up -d --build
	$(COMPOSE) wait n8n-bootstrap
	$(COMPOSE) restart n8n
	$(COMPOSE) restart govchat-overlay-admin
	$(COMPOSE) ps

rebuild-admin: ## Rebuild and restart the overlay admin
	$(COMPOSE) up -d --build govchat-overlay-admin

check: ## Validate the compose file, the workflow exports and the scripts (no running stack needed)
	$(COMPOSE) --env-file .env.example config --quiet
	node tests/agents/validate-workflows.js
	node --check n8n/bootstrap.js
	node --check services/admin-overlay/admin/server.js

test-beleidskompas: ## Run the Beleidskompas unit tests: the workflows, the page and the store (no Docker needed; run npm ci in services/admin-overlay/admin once)
	cd agents/beleidskompas && node --test
	cd overlay/src/apps/beleidskompas && node --test
	cd services/admin-overlay/admin && node --test

replenish-beleidskompas-db: env ## Recreate versioning tables and load the demo seed (asks for confirmation; keeps user cases)
	@printf "This DROPS all Beleidskompas templates, versions, documents and settings. Type 'yes' to continue: "; \
	read -r answer; [ "$$answer" = yes ] || { echo "Aborted."; exit 1; }
	$(COMPOSE) up -d --wait beleidskompas-postgres
	sh scripts/replenish-beleidskompas-db.sh
	$(COMPOSE) restart govchat-overlay-admin

# Runs every test whose file name ends in -db.test.js. The shell in the
# container expands the pattern, because node 20 does not.
test-beleidskompas-db: ## Run the Beleidskompas store against the real database, inside the admin container (the stack must be running)
	$(COMPOSE) run --rm --no-deps -e BELEIDSKOMPAS_DB_TEST=true -v ./services/admin-overlay/admin/tests:/app/tests:ro govchat-overlay-admin sh -c 'node --test tests/*-db.test.js'

generate-workflows: ## Regenerate the Beleidskompas workflows (orchestrator and the steps) from agents/beleidskompas
	cd agents/beleidskompas && node generate-workflow.js
