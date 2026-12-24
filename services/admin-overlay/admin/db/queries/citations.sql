-- fragment: selectCitations
SELECT number, source, document_id::text, filename, heading, location, page, text, quote_start, quote_end FROM citations

-- name: findNumber
SELECT number FROM citations
WHERE case_id = $1 AND document_id = $2::int AND text = $3
  AND quote_start IS NOT DISTINCT FROM $4::int AND quote_end IS NOT DISTINCT FROM $5::int

-- name: insert
INSERT INTO citations (case_id, number, source, document_id, filename, heading, location, page, text, quote_start, quote_end)
SELECT $1, COALESCE(MAX(number), 0) + 1, $2, $3::int, $4, $5, $6, $7::int, $8, $9::int, $10::int FROM citations WHERE case_id = $1
RETURNING number

-- name: getByNumbers
{{selectCitations}} WHERE case_id = $1 AND number = ANY($2::int[]) ORDER BY number

-- name: listOwned
{{selectCitations}}
JOIN cases ON cases.id = citations.case_id
WHERE citations.case_id = $1 AND cases.user_id = $2
ORDER BY number
