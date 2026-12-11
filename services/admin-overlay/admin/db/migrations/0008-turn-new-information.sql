-- The substeps a turn brought new information about: what the user said in
-- it changes the report of those substeps. Empty for every other turn.

ALTER TABLE conversation_turns ADD COLUMN IF NOT EXISTS new_information TEXT[] NOT NULL DEFAULT '{}';
