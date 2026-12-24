-- fragment: ownedCase
id = $1 AND user_id = $2

-- fragment: reportBehind
EXISTS (
  SELECT 1 FROM conversation_turns t
  WHERE t.case_id = r.case_id AND r.substep_id = ANY(t.new_information)
    AND t.created_at > r.created_at
)

-- fragment: reportNew
NOT EXISTS (
  SELECT 1 FROM substeps_seen s
  WHERE s.case_id = r.case_id AND s.substep_id = r.substep_id
    AND s.seen_at >= r.created_at
)

-- fragment: reportProgress
substring(r.text from '(?in)^\**Voortgang:?\**\s*(\d{1,3})\s*%')

-- name: getOwned
SELECT id, user_id, title, created_at, updated_at FROM cases WHERE {{ownedCase}}

-- name: touch
UPDATE cases SET updated_at = now() WHERE id = $1

-- name: ensure
INSERT INTO cases (id, user_id, template_version_id) VALUES ($1, $2, (SELECT version_id FROM live WHERE key = 'live')) ON CONFLICT (id) DO NOTHING

-- name: latestText
SELECT version, text, created_at FROM case_texts WHERE case_id = $1 ORDER BY version DESC LIMIT 1

-- name: insertText
INSERT INTO case_texts (case_id, version, text)
SELECT $1, COALESCE(MAX(version), 0) + 1, $2 FROM case_texts WHERE case_id = $1
RETURNING version

-- name: insertReport
INSERT INTO reports (case_id, substep_id, version, text, retrieval_trace)
SELECT $1, $2, COALESCE(MAX(version), 0) + 1, $3, $4::jsonb FROM reports WHERE case_id = $1 AND substep_id = $2
RETURNING version

-- name: insertTurn
INSERT INTO conversation_turns (case_id, seq, role, step_id, asked_from, text, new_information, kind, data)
SELECT $1, COALESCE(MAX(seq), 0) + 1, $2, $3, $4, $5, $6, $7, $8::jsonb FROM conversation_turns WHERE case_id = $1
RETURNING seq

-- name: setTitle
UPDATE cases SET title = $3 WHERE {{ownedCase}} RETURNING id

-- name: setStarred
UPDATE cases SET starred = $3 WHERE {{ownedCase}} RETURNING id

-- name: markSeen
WITH seen AS (
  UPDATE cases SET seen_at = now() WHERE {{ownedCase}} RETURNING id
), substep AS (
  INSERT INTO substeps_seen (case_id, substep_id)
  SELECT id, $3::text FROM seen WHERE $3::text IS NOT NULL
  ON CONFLICT (case_id, substep_id) DO UPDATE SET seen_at = now()
)
SELECT id FROM seen

-- name: deleteOwned
DELETE FROM cases WHERE {{ownedCase}} RETURNING id

-- name: latestReports
SELECT DISTINCT ON (substep_id)
       substep_id, version, text, retrieval_trace, created_at,
       {{reportBehind}} AS behind,
       {{reportNew}} AS new,
       {{reportProgress}} AS progress
FROM reports r WHERE case_id = $1
ORDER BY substep_id, version DESC

-- name: latestTurns
SELECT seq, role, step_id, asked_from, text, kind, data, created_at FROM (
  SELECT * FROM conversation_turns WHERE case_id = $1 ORDER BY seq DESC LIMIT $2
) latest ORDER BY seq ASC

-- name: listDocuments
SELECT id::text, filename, index_status, index_error, summary FROM documents WHERE case_id = $1 ORDER BY id

-- name: listByOwner
SELECT id, title, created_at, updated_at, starred, template_version_id,
       ARRAY(
         SELECT DISTINCT coalesce(t.asked_from, '') FROM conversation_turns t
         WHERE t.case_id = cases.id AND t.role = 'assistant' AND t.created_at > cases.seen_at
         UNION
         SELECT r.substep_id FROM reports r
         WHERE r.case_id = cases.id AND {{reportNew}}
       ) AS new_substeps,
       (
         SELECT json_object_agg(substep_id, json_build_object('progress', progress, 'behind', behind))
         FROM (
           SELECT DISTINCT ON (substep_id) substep_id,
                  {{reportProgress}} AS progress,
                  {{reportBehind}} AS behind
           FROM reports r WHERE r.case_id = cases.id
           ORDER BY substep_id, version DESC
         ) newest
       ) AS reports
FROM cases WHERE user_id = $1
ORDER BY starred DESC, updated_at DESC
LIMIT $2
