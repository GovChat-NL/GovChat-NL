-- A deleted document keeps its row, so a step that ticks it still shows its
-- name. Its file and chunks are gone, and `available` is false.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS available boolean NOT NULL DEFAULT true;
