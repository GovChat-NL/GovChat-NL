-- What kind of turn a turn is, for a turn the page draws in a way of its
-- own: "kennisteam" for a referral to the kennisteam, "instrumenten" for
-- the scores of the instruments. NULL for an ordinary question or answer.

ALTER TABLE conversation_turns ADD COLUMN IF NOT EXISTS kind TEXT;

-- A referral used to have its kind in step_id, where an answer has the
-- step that gave it. A referral comes from no step.
UPDATE conversation_turns SET kind = 'kennisteam', step_id = NULL WHERE step_id = 'kennisteam';
