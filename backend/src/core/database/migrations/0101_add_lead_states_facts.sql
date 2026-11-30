ALTER TABLE "lead_states" ADD COLUMN IF NOT EXISTS "facts" jsonb DEFAULT '{}'::jsonb NOT NULL;
