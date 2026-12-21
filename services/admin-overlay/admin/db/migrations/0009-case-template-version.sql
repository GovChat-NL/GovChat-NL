-- The template version that was live when the case started. The page
-- compares it with the version that is live now: a case of another version
-- was made with other steps or texts.

ALTER TABLE cases ADD COLUMN IF NOT EXISTS template_version_id INTEGER;
