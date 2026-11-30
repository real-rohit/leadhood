ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "followup_start_time" varchar(5);
--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "followup_end_time" varchar(5);
--> statement-breakpoint
ALTER TABLE "whatsapp_instances" ADD COLUMN IF NOT EXISTS "followup_timezone" varchar(64);
