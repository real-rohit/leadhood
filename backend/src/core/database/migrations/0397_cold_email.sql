-- Prospecting phase 2 (docs/prospecting-pipeline-plan.md): cold email to Prospecting lists.
ALTER TABLE "email_audiences" ADD COLUMN IF NOT EXISTS "prospect_list_id" uuid;
--> statement-breakpoint
ALTER TABLE "email_campaigns" ADD COLUMN IF NOT EXISTS "kind" varchar(12) DEFAULT 'standard' NOT NULL;
--> statement-breakpoint
ALTER TABLE "email_campaigns" ADD COLUMN IF NOT EXISTS "steps" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "email_campaign_recipients" ADD COLUMN IF NOT EXISTS "step" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "email_campaign_recipients" ADD COLUMN IF NOT EXISTS "next_step_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaign_recipients_next_step_idx" ON "email_campaign_recipients" ("campaign_id", "next_step_at") WHERE next_step_at IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "email_marketing_settings" ADD COLUMN IF NOT EXISTS "cold_enabled" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "email_marketing_settings" ADD COLUMN IF NOT EXISTS "cold_confirmed_by" uuid;
--> statement-breakpoint
ALTER TABLE "email_marketing_settings" ADD COLUMN IF NOT EXISTS "cold_confirmed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "email_domains" ADD COLUMN IF NOT EXISTS "purpose" varchar(12) DEFAULT 'general' NOT NULL;
--> statement-breakpoint
ALTER TABLE "email_addresses" ADD COLUMN IF NOT EXISTS "cold_warmup_started_at" timestamp with time zone;
