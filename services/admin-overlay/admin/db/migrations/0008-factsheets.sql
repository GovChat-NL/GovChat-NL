-- The factsheet of a substep: the short version of its report. It belongs
-- to the version of the report it was made of.

CREATE TABLE IF NOT EXISTS factsheets (
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  substep_id TEXT NOT NULL,
  report_version INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, substep_id, report_version)
);
