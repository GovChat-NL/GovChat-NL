-- A document of the document library belongs to one template and is deleted
-- with it; a document a user added in a chat belongs to no template. The
-- same file is stored once per template, and once per case. `tags` are short
-- texts an administrator gives a document to find it in the library.

ALTER TABLE documents ADD COLUMN IF NOT EXISTS template_id integer REFERENCES templates(id) ON DELETE CASCADE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}';
DROP INDEX IF EXISTS documents_sha256_case_idx;

-- Until now all templates shared one library. A library document goes to a
-- template that ticks it in one of its versions: the live template when that
-- is one of them, so the live version keeps documents that are indexed.
UPDATE documents d SET template_id = (
  SELECT v.template_id FROM version_documents vd JOIN template_versions v ON v.id = vd.version_id
  WHERE vd.document_id = d.id ORDER BY v.template_id IS DISTINCT FROM (SELECT template_id FROM live), v.template_id LIMIT 1
) WHERE d.case_id IS NULL AND d.template_id IS NULL;

-- Every other template that ticks it gets a copy of its own, which the
-- indexer reads again, and its versions tick that copy.
CREATE TEMP TABLE document_copies ON COMMIT DROP AS
  SELECT document_id AS old_id, template_id, nextval(pg_get_serial_sequence('documents', 'id'))::integer AS new_id
  FROM (SELECT DISTINCT vd.document_id, v.template_id FROM version_documents vd
        JOIN template_versions v ON v.id = vd.version_id
        JOIN documents d ON d.id = vd.document_id
        WHERE v.template_id <> d.template_id) pairs;

INSERT INTO documents (id, sha256, filename, content_type, size, preview_text, content, summary, available, created_at, template_id)
  SELECT c.new_id, d.sha256, d.filename, d.content_type, d.size, d.preview_text, d.content, d.summary, d.available, d.created_at, c.template_id
  FROM document_copies c JOIN documents d ON d.id = c.old_id;

UPDATE version_documents vd SET document_id = c.new_id
  FROM template_versions v, document_copies c
  WHERE v.id = vd.version_id AND c.old_id = vd.document_id AND c.template_id = v.template_id;

-- A step or substep of the snapshot with its document_ids pointing to the
-- copies of template `template_of`. One without document_ids stays as it is.
CREATE OR REPLACE FUNCTION pg_temp.with_copies(item jsonb, template_of integer) RETURNS jsonb LANGUAGE sql AS $$
  SELECT CASE WHEN item ? 'document_ids' THEN jsonb_set(item, '{document_ids}', (
    SELECT COALESCE(jsonb_agg(COALESCE(c.new_id::text, e.id) ORDER BY e.n), '[]')
    FROM jsonb_array_elements_text(item->'document_ids') WITH ORDINALITY e(id, n)
    LEFT JOIN document_copies c ON c.old_id::text = e.id AND c.template_id = template_of
  )) ELSE item END
$$;

UPDATE template_versions v SET snapshot = jsonb_set(snapshot, '{steps}', COALESCE((
  SELECT jsonb_agg(jsonb_set(pg_temp.with_copies(step, v.template_id), '{substeps}', COALESCE((
    SELECT jsonb_agg(pg_temp.with_copies(sub, v.template_id) ORDER BY m)
    FROM jsonb_array_elements(step->'substeps') WITH ORDINALITY s(sub, m)
  ), '[]')) ORDER BY n)
  FROM jsonb_array_elements(snapshot->'steps') WITH ORDINALITY t(step, n)
), '[]'))
WHERE template_id IN (SELECT template_id FROM document_copies);

DROP FUNCTION pg_temp.with_copies(jsonb, integer);

-- A library document that no version ticks belongs to no template.
DELETE FROM documents WHERE case_id IS NULL AND template_id IS NULL;

ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_template_or_case;
ALTER TABLE documents ADD CONSTRAINT documents_template_or_case CHECK ((template_id IS NULL) <> (case_id IS NULL));
CREATE UNIQUE INDEX IF NOT EXISTS documents_sha256_case_template_idx ON documents (sha256, case_id, template_id) NULLS NOT DISTINCT;
