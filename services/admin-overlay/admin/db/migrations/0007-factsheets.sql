-- The factsheet of a substep: the short version of its report, made of the
-- report each time the report is written. Versioned like the reports.

CREATE TABLE IF NOT EXISTS factsheets (
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  substep_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, substep_id, version)
);
