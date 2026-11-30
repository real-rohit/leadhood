-- Missing-info: let a rule name the questions it cares about. Empty (default) = every blank question, as before.
-- Additive only.
ALTER TABLE "missing_info_rules" ADD COLUMN IF NOT EXISTS "question_keys" jsonb DEFAULT '[]'::jsonb NOT NULL;
