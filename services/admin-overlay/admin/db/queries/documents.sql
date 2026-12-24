-- fragment: metadataColumns
id::text, template_id::text, filename, content_type AS mime_type, size AS size_bytes,
preview_text, tags, index_status, index_error, available, created_at AS uploaded_at

-- fragment: availableLibraryDocument
id = $1 AND case_id IS NULL AND available

-- name: listLibrary
SELECT {{metadataColumns}} FROM documents WHERE case_id IS NULL AND ($1::int IS NULL OR template_id = $1) ORDER BY created_at DESC, id DESC

-- name: upload
INSERT INTO documents (sha256, filename, content_type, size, preview_text, content, case_id, template_id, tags) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
ON CONFLICT (sha256, case_id, template_id) DO UPDATE SET available = true,
  filename = CASE WHEN documents.available THEN documents.filename ELSE EXCLUDED.filename END,
  content_type = CASE WHEN documents.available THEN documents.content_type ELSE EXCLUDED.content_type END,
  content = CASE WHEN documents.available THEN documents.content ELSE EXCLUDED.content END,
  preview_text = CASE WHEN documents.available THEN documents.preview_text ELSE EXCLUDED.preview_text END,
  index_status = CASE WHEN documents.available THEN documents.index_status ELSE 'pending' END,
  created_at = CASE WHEN documents.available THEN documents.created_at ELSE now() END
RETURNING {{metadataColumns}}

-- name: updateMetadata
UPDATE documents SET filename = COALESCE($2, filename), tags = COALESCE($3, tags) WHERE {{availableLibraryDocument}} RETURNING {{metadataColumns}}

-- name: listFiles
SELECT {{metadataColumns}}, content FROM documents WHERE template_id = $1 AND available ORDER BY id

-- name: getDocument
SELECT {{metadataColumns}}, content FROM documents WHERE {{availableLibraryDocument}}

-- name: lockLive
LOCK TABLE live IN SHARE MODE

-- name: getLiveVersion
SELECT t.name, v.version FROM live
JOIN version_documents vd ON vd.version_id = live.version_id AND vd.document_id = $1
JOIN template_versions v ON v.id = live.version_id
JOIN templates t ON t.id = live.template_id

-- name: markUnavailable
UPDATE documents SET available = false, content = '', preview_text = '' WHERE {{availableLibraryDocument}} RETURNING template_id

-- name: deleteChunks
DELETE FROM document_chunks WHERE document_id = $1

-- name: requeueInterrupted
UPDATE documents SET index_status = 'pending' WHERE index_status = 'indexing'

-- name: takePending
UPDATE documents SET index_status = 'indexing', index_error = ''
WHERE id = (SELECT id FROM documents WHERE index_status = 'pending' AND available ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED)
RETURNING id

-- name: getFile
SELECT filename, content, case_id FROM documents WHERE id = $1 AND available

-- name: lockAvailable
SELECT 1 FROM documents WHERE id = $1 AND available FOR UPDATE

-- name: insertChunk
INSERT INTO document_chunks (document_id, chunk_number, heading, text, location, page, embedding, embedding_model, index_version)
VALUES ($1, $2, $3, $4, $5, $6, $7::halfvec, $8, $9)

-- name: setIndexStatus
UPDATE documents SET index_status = $2, index_error = $3 WHERE id = $1

-- name: saveSummary
UPDATE documents SET summary = $2 WHERE id = $1

-- name: requeue
UPDATE documents SET index_status = 'pending', index_error = '' WHERE {{availableLibraryDocument}} RETURNING id

-- name: setIterativeScan
SET LOCAL hnsw.iterative_scan = strict_order

-- name: searchChunks
WITH by_meaning AS (
  SELECT id, row_number() OVER (ORDER BY embedding <=> $1::halfvec) AS place
  FROM document_chunks
  WHERE document_id = ANY($3::int[])
  ORDER BY embedding <=> $1::halfvec
  LIMIT $4
),
by_words AS (
  SELECT c.id, row_number() OVER (ORDER BY ts_rank_cd(c.search_words, q.words) DESC, c.id) AS place
  FROM document_chunks c,
       -- plainto_tsquery asks for every word; a question is a sentence, so one word is enough.
       (SELECT replace(plainto_tsquery('dutch', $2)::text, '&', '|')::tsquery AS words) q
  WHERE c.document_id = ANY($3::int[]) AND c.search_words @@ q.words
  ORDER BY ts_rank_cd(c.search_words, q.words) DESC, c.id
  LIMIT $4
)
SELECT c.id::text, c.document_id::text, d.filename, c.chunk_number, c.heading, c.text, c.location, c.page,
       (1 - (c.embedding <=> $1::halfvec))::float8 AS similarity,
       (COALESCE(1.0 / ($5::int + m.place), 0) + COALESCE(1.0 / ($5::int + w.place), 0))::float8 AS score
FROM by_meaning m
FULL JOIN by_words w USING (id)
JOIN document_chunks c USING (id)
JOIN documents d ON d.id = c.document_id
ORDER BY score DESC, c.id
LIMIT $6

-- name: getChunks
SELECT c.id::text, c.document_id::text, d.filename, c.heading, c.text, c.location, c.page
FROM document_chunks c
JOIN documents d ON d.id = c.document_id
WHERE c.id = ANY($1::bigint[]) AND c.document_id = ANY($2::int[])

-- name: readyCaseDocumentIds
SELECT id::text FROM documents WHERE case_id = $1 AND index_status = 'ready' ORDER BY id

-- name: deleteCaseDocument
DELETE FROM documents d USING cases c
WHERE d.id = $1 AND d.case_id = c.id AND c.id = $2 AND c.user_id = $3 RETURNING d.id

-- name: getCaseFile
SELECT d.filename, d.content_type AS mime_type, d.content FROM documents d
JOIN cases c ON c.id = $2 AND c.user_id = $3
WHERE d.id = $1 AND (d.case_id = c.id OR (d.case_id IS NULL AND EXISTS (
  SELECT 1 FROM version_documents vd JOIN live ON live.version_id = vd.version_id WHERE vd.document_id = d.id)))
