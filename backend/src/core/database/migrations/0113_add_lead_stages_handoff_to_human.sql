ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "handoff_to_human" boolean DEFAULT false NOT NULL;
