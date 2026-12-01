-- What a general feedback item is about: Beleidskompas in general, the
-- process it supports, or the app itself. Items from before this column
-- are general.

ALTER TABLE general_feedback ADD COLUMN IF NOT EXISTS category text NOT NULL DEFAULT 'generic'
  CHECK (category IN ('generic', 'process', 'app'));
