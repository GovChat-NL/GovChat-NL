-- What kind of message the feedback is about, for a message the page draws
-- in a way of its own: "instrumenten" for the scores of the instruments.
-- Empty for feedback on an ordinary answer.

ALTER TABLE answer_feedback ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT '';
