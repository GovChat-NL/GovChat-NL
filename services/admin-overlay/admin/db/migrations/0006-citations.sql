-- A citation says where an agent got something from: which chunk of which
-- document, and which piece of that chunk. A report or an answer points to
-- a citation with a marker, like [^3].

CREATE TABLE IF NOT EXISTS citations (
  case_id TEXT NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  -- The 3 of the marker [^3] in a stored text. Counts up within the case.
  -- A user does not see this number: the page numbers the citations of one
  -- text 1, 2, 3.
  number INTEGER NOT NULL,
  -- Where the document is from: the document library, or the chat of the case.
  source TEXT NOT NULL CHECK (source IN ('library', 'chat')),

  -- The next six columns are a copy of the chunk as the agent read it. A
  -- chunk is replaced when its document is indexed again, and gone when the
  -- document is deleted; the copy stays. `text` is the whole chunk.
  document_id INTEGER NOT NULL,
  filename TEXT NOT NULL,
  heading TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  page INTEGER,
  text TEXT NOT NULL,

  -- The piece of `text` the agent used: it starts at character quote_start
  -- and ends before character quote_end. Both are null when that piece was
  -- not found in the chunk.
  quote_start INTEGER,
  quote_end INTEGER,

  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (case_id, number)
);
