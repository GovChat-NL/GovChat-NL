-- The section a chunk is part of: a heading with the text below it. An agent
-- asks for the text around a chunk by its section. A chunk that is already
-- stored is a section of its own, until its document is indexed again.

ALTER TABLE document_chunks ADD COLUMN IF NOT EXISTS section_number integer;
UPDATE document_chunks SET section_number = chunk_number WHERE section_number IS NULL;
ALTER TABLE document_chunks ALTER COLUMN section_number SET NOT NULL;
