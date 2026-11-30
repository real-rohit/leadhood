ALTER TABLE "followup_campaigns" ADD COLUMN IF NOT EXISTS "gap_minutes" integer DEFAULT 90 NOT NULL;
