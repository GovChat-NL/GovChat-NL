#!/usr/bin/env sh
# Called by make replenish-beleidskompas-db after confirmation.
set -eu
cd "$(dirname "$0")/.."
SQL_DIR=services/admin-overlay/admin/db

cat "$SQL_DIR/replenish.sql" "$SQL_DIR/migrations/0001-init.sql" "$SQL_DIR/migrations/0004-case-documents.sql" "$SQL_DIR/migrations/0007-document-available.sql" "$SQL_DIR/migrations/0013-prompts.sql" "$SQL_DIR/migrations/0014-instruments.sql" "$SQL_DIR/migrations/0014-template-documents.sql" "$SQL_DIR/migrations/0015-version-instruments.sql" "$SQL_DIR/migrations/0016-instrumentenkiezer-prompts.sql" "$SQL_DIR/migrations/0017-step-agent-tool.sql" "$SQL_DIR/migrations/0018-factsheets.sql" |
  docker compose --profile admin-overlay exec -T beleidskompas-postgres sh -c \
    'psql --single-transaction -v ON_ERROR_STOP=1 -q -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
