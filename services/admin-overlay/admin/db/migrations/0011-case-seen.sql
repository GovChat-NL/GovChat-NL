-- When the user last looked at the case. An answer that came in after that is new in the list of cases.

ALTER TABLE cases ADD COLUMN IF NOT EXISTS seen_at TIMESTAMPTZ NOT NULL DEFAULT now();
