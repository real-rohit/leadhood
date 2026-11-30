ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "followups_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "followup_max_per_hour" integer;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "followup_min_gap_seconds" integer;--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "followup_max_per_day" integer;
