-- The factsheet of a report: its short version, made of that version of the report.

ALTER TABLE reports ADD COLUMN IF NOT EXISTS factsheet TEXT;
