-- Keep a destination private to the migration until its case data is complete.
ALTER TABLE cases ADD COLUMN migration_source_id text,
                  ADD COLUMN migration_digest text,
                  ADD COLUMN migration_pending boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX cases_migration_copy ON cases (migration_source_id, template_version_id, migration_digest)
  WHERE migration_source_id IS NOT NULL;
