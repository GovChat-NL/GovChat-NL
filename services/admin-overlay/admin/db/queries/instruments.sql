-- fragment: versionInstruments
FROM version_instruments vi JOIN instruments i ON i.id = vi.instrument WHERE vi.version_id = $1 ORDER BY vi.position

-- fragment: versionImages
FROM version_instrument_images vi JOIN instrument_images im ON im.id = vi.image
WHERE vi.version_id = $1 ORDER BY im.filename

-- fragment: liveInstruments
FROM live JOIN version_instruments vi ON vi.version_id = live.version_id JOIN instruments i ON i.id = vi.instrument
ORDER BY vi.position

-- fragment: hasDescription
jsonb_array_length(i.sections) > 0 AS has_description

-- name: insert
INSERT INTO instruments (template_id, instrument_id, name, category, profile, sections) VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb) RETURNING id::text

-- name: getByIds
SELECT id::text, template_id::text, instrument_id, name, category, profile, sections FROM instruments WHERE id = ANY($1::int[])

-- name: linkInstruments
INSERT INTO version_instruments (version_id, instrument, position) SELECT $1, id, n - 1 FROM unnest($2::int[]) WITH ORDINALITY AS t(id, n)

-- name: getImagesByIds
SELECT id::text, template_id::text, filename FROM instrument_images WHERE id = ANY($1::int[])

-- name: copyImage
INSERT INTO instrument_images (template_id, filename, content_type, size, content) SELECT $1, filename, content_type, size, content FROM instrument_images WHERE id = $2 RETURNING id::text

-- name: linkImages
INSERT INTO version_instrument_images (version_id, image) SELECT $1, unnest($2::int[])

-- name: versionExists
SELECT 1 FROM template_versions WHERE id = $1 AND template_id = $2

-- name: listVersionInstruments
SELECT i.id::text, i.instrument_id, i.name, i.category, {{hasDescription}}
{{versionInstruments}}

-- name: listVersionImages
SELECT im.id::text, im.filename, im.content_type AS mime_type, im.size {{versionImages}}

-- name: exportInstruments
SELECT i.instrument_id, i.name, i.category, i.profile, i.sections
{{versionInstruments}}

-- name: exportImages
SELECT im.filename, im.content_type AS mime_type, im.content {{versionImages}}

-- name: insertImage
INSERT INTO instrument_images (template_id, filename, content_type, size, content) VALUES ($1, $2, $3, $4, $5) RETURNING id::text, filename, content_type AS mime_type, size

-- name: getImage
SELECT filename, content_type AS mime_type, content FROM instrument_images WHERE id = $1

-- name: getInstrument
SELECT id::text, name, category, sections FROM instruments WHERE id = $1

-- name: getLatestVersionImages
SELECT im.id::text, im.filename FROM version_instrument_images vi JOIN instrument_images im ON im.id = vi.image
WHERE vi.version_id = (SELECT MAX(version_id) FROM version_instruments WHERE instrument = $1)

-- name: liveProfiles
SELECT i.id::text, {{hasDescription}}, i.instrument_id, i.name, i.category, i.profile
{{liveInstruments}}

-- name: liveDescriptions
SELECT i.name, i.category, i.sections
{{liveInstruments}}

-- name: hasInstruments
SELECT 1 FROM instruments LIMIT 1

-- name: findDefaultTemplate
SELECT id FROM templates WHERE name = 'SiS 4.0' ORDER BY id LIMIT 1

-- name: linkDefaultInstruments
INSERT INTO version_instruments (version_id, instrument, position)
SELECT v.id, t.id, t.n - 1 FROM template_versions v CROSS JOIN unnest($2::int[]) WITH ORDINALITY AS t(id, n) WHERE v.template_id = $1
