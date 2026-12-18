-- When the user last had a substep of a case on the screen. A report of that
-- substep that was written after that is new. The substeps that have a report
-- now start as seen.

CREATE TABLE IF NOT EXISTS substeps_seen (
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  substep_id TEXT NOT NULL,
  seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, substep_id)
);

INSERT INTO substeps_seen (case_id, substep_id) SELECT DISTINCT case_id, substep_id FROM reports ON CONFLICT DO NOTHING;
