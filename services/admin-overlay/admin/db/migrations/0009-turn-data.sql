-- What a turn holds besides its text, for a turn the page draws as more
-- than text: the scores of the instruments, for example. NULL for every
-- other turn.

ALTER TABLE conversation_turns ADD COLUMN IF NOT EXISTS data JSONB;
