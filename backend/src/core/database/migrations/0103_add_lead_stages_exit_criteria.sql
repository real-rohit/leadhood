ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "exit_criteria" jsonb DEFAULT '[]'::jsonb NOT NULL;
