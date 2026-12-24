-- name: createLedger
CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())

-- name: listApplied
SELECT name FROM schema_migrations

-- name: recordApplied
INSERT INTO schema_migrations (name) VALUES ($1)
