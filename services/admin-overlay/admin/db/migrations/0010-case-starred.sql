-- A case the user starred stays at the top of the list of cases.

ALTER TABLE cases ADD COLUMN IF NOT EXISTS starred BOOLEAN NOT NULL DEFAULT false;
