-- fragment: templateVersionIds
SELECT id FROM template_versions WHERE template_id = $1

-- fragment: liveVersion
FROM live JOIN template_versions version ON version.id = live.version_id

-- name: lockTemplate
SELECT * FROM templates WHERE id = $1 FOR UPDATE

-- name: insertVersion
INSERT INTO template_versions (template_id, version, note, snapshot)
SELECT $1, COALESCE(MAX(version), 0) + 1, $2, $3::jsonb FROM template_versions WHERE template_id = $1 RETURNING *

-- name: linkDocuments
INSERT INTO version_documents (version_id, document_id) SELECT $1, id FROM documents WHERE id = ANY($2::int[]) AND template_id = $3

-- name: insertPrompts
INSERT INTO prompts (version_id, text) SELECT $1, unnest($2::text[]) RETURNING id, text

-- name: saveSnapshot
UPDATE template_versions SET snapshot = $2::jsonb WHERE id = $1

-- name: listNames
SELECT name FROM templates

-- name: insertTemplate
INSERT INTO templates (name) VALUES ($1) RETURNING id

-- name: getState
SELECT
  COALESCE((SELECT jsonb_agg(t ORDER BY t.id) FROM templates t), '[]') AS templates,
  COALESCE((SELECT jsonb_agg(v ORDER BY v.template_id, v.version DESC) FROM template_versions v), '[]') AS versions,
  COALESCE((SELECT jsonb_agg(jsonb_build_object('version_id', vd.version_id, 'id', d.id::text, 'filename', d.filename))
            FROM version_documents vd JOIN documents d ON d.id = vd.document_id WHERE NOT d.available), '[]') AS deleted_documents,
  (SELECT row_to_json(l) FROM live l WHERE key = 'live') AS live,
  (SELECT data FROM settings WHERE key = 'settings') AS settings,
  COALESCE((SELECT jsonb_object_agg(id, text) FROM prompts), '{}') AS prompts

-- name: getLiveDocumentIds
SELECT COALESCE(step->'document_ids', '[]'::jsonb) AS document_ids,
       (SELECT substep->'document_ids' FROM jsonb_array_elements(step->'substeps') substep WHERE substep->>'id' = $2) AS substep_document_ids
{{liveVersion}}
CROSS JOIN jsonb_array_elements(version.snapshot->'steps') step
WHERE step->>'id' = $1

-- name: getLiveSnapshot
SELECT version.snapshot {{liveVersion}}

-- name: lockLive
LOCK TABLE live IN EXCLUSIVE MODE

-- name: getVersionWithPrompts
SELECT snapshot, (SELECT COALESCE(jsonb_object_agg(id, text), '{}') FROM prompts WHERE version_id = v.id) AS prompts
FROM template_versions v WHERE id = $1 AND template_id = $2

-- name: hasDeletedDocuments
SELECT 1 FROM version_documents vd JOIN documents d ON d.id = vd.document_id WHERE vd.version_id = $1 AND NOT d.available LIMIT 1

-- name: setLive
INSERT INTO live (template_id, version_id) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET template_id = EXCLUDED.template_id, version_id = EXCLUDED.version_id

-- name: isLive
SELECT 1 FROM live WHERE template_id = $1

-- name: deleteVersionDocuments
DELETE FROM version_documents WHERE version_id IN ({{templateVersionIds}})

-- name: deletePrompts
DELETE FROM prompts WHERE version_id IN ({{templateVersionIds}})

-- name: deleteVersions
DELETE FROM template_versions WHERE template_id = $1

-- name: deleteTemplate
DELETE FROM templates WHERE id = $1

-- name: saveSettings
INSERT INTO settings (data) VALUES ($1::jsonb) ON CONFLICT (key) DO UPDATE SET data = settings.data || EXCLUDED.data RETURNING data
