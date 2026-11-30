ALTER TABLE "followup_campaigns" ADD COLUMN IF NOT EXISTS "max_followups_per_lead" integer DEFAULT 1 NOT NULL;
