-- A document a user added in a chat belongs to that case and is deleted
-- with it. A document of the document library has no case. The same file
-- is stored once per case, and once in the library. `summary` says in a
-- few sentences what a document of a case is about.

ALTER TABLE documents ADD COLUMN IF NOT EXISTS case_id text REFERENCES cases(id) ON DELETE CASCADE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS summary text NOT NULL DEFAULT '';
ALTER TABLE documents DROP CONSTRAINT IF EXISTS documents_sha256_key;
CREATE UNIQUE INDEX IF NOT EXISTS documents_sha256_case_idx ON documents (sha256, case_id) NULLS NOT DISTINCT;
