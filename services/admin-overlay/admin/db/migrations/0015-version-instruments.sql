-- The instrumentenkoffer belongs to a template version, the way the documents
-- do through version_documents. A saved instrument or image row is never
-- changed again: a version points to the rows it uses, and a new version adds
-- rows only for what changed, so the versions of a template share the rows
-- that stayed the same. The rows keep their template_id, so they go with
-- their template.
-- `position` is the place of an instrument in the list of its version.

CREATE TABLE IF NOT EXISTS version_instruments (
  version_id integer NOT NULL REFERENCES template_versions(id) ON DELETE CASCADE,
  instrument integer NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  position integer NOT NULL,
  PRIMARY KEY (version_id, instrument)
);

CREATE TABLE IF NOT EXISTS version_instrument_images (
  version_id integer NOT NULL REFERENCES template_versions(id) ON DELETE CASCADE,
  image integer NOT NULL REFERENCES instrument_images(id) ON DELETE CASCADE,
  PRIMARY KEY (version_id, image)
);

-- Until now the instruments and images of a template counted for all its
-- versions, so every version gets them all, in their current order.
INSERT INTO version_instruments (version_id, instrument, position)
SELECT v.id, i.id, i.position FROM instruments i JOIN template_versions v ON v.template_id = i.template_id;

INSERT INTO version_instrument_images (version_id, image)
SELECT v.id, im.id FROM instrument_images im JOIN template_versions v ON v.template_id = im.template_id;

-- Two versions can have an instrument with the same key or an image with the
-- same file name in different rows, so the key and the file name are unique
-- per version now (instrument-repository.js checks that), not per template.
-- The order lives in version_instruments.
ALTER TABLE instruments DROP CONSTRAINT IF EXISTS instruments_template_id_instrument_id_key;
ALTER TABLE instruments DROP COLUMN position;
ALTER TABLE instrument_images DROP CONSTRAINT IF EXISTS instrument_images_template_id_filename_key;
