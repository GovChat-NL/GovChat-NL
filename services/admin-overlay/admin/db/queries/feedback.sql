-- fragment: newestFirst
ORDER BY created_at DESC, id DESC

-- name: insertAnswer
INSERT INTO answer_feedback (rating, comment, step_id, substep_id, version_id, kind) VALUES ($1, $2, $3, $4, $5, $6)

-- name: trimAnswers
DELETE FROM answer_feedback WHERE id NOT IN (SELECT id FROM answer_feedback {{newestFirst}} LIMIT $1)

-- name: listAnswers
SELECT id::text, rating, comment, step_id, substep_id, version_id, kind, created_at FROM answer_feedback {{newestFirst}}

-- name: purgeGeneral
DELETE FROM general_feedback WHERE created_at < now() - make_interval(days => $1)

-- name: insertGeneral
INSERT INTO general_feedback (email, text, category) VALUES ($1, $2, $3)

-- name: listGeneral
SELECT id::text, email, text, category, created_at FROM general_feedback {{newestFirst}}
