-- The instrumentenkoffer: the policy instruments of a template, and the
-- images their descriptions show. Each template has its own instruments, so
-- two templates can describe the same instrument differently.
-- `instrument_id` is the stable key of an instrument within its template: an
-- import replaces the instrument with the same key. `profile` is what the
-- Instrumentenkiezer scores a case against; `sections` is the description
-- the page shows on the card of the instrument.

CREATE TABLE IF NOT EXISTS instruments (
  id serial PRIMARY KEY,
  template_id integer NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  instrument_id text NOT NULL,
  name text NOT NULL,
  category text NOT NULL DEFAULT '',
  position integer NOT NULL,
  profile jsonb NOT NULL,
  sections jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, instrument_id)
);

-- An image piece of a description names an image by its file name.
CREATE TABLE IF NOT EXISTS instrument_images (
  id serial PRIMARY KEY,
  template_id integer NOT NULL REFERENCES templates(id) ON DELETE CASCADE,
  filename text NOT NULL,
  content_type text NOT NULL,
  size integer NOT NULL,
  content bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (template_id, filename)
);
