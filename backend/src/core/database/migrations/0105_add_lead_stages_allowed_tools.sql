ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "allowed_tools" jsonb DEFAULT '[]'::jsonb NOT NULL;
