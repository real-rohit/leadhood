ALTER TABLE "instagram_instances" ADD COLUMN IF NOT EXISTS "followups_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "instagram_instances" ADD COLUMN IF NOT EXISTS "followup_max_per_hour" integer;
--> statement-breakpoint
ALTER TABLE "instagram_instances" ADD COLUMN IF NOT EXISTS "followup_min_gap_seconds" integer;
--> statement-breakpoint
ALTER TABLE "instagram_instances" ADD COLUMN IF NOT EXISTS "followup_max_per_day" integer;
--> statement-breakpoint
ALTER TABLE "instagram_instances" ADD COLUMN IF NOT EXISTS "followup_start_time" varchar(5);
--> statement-breakpoint
ALTER TABLE "instagram_instances" ADD COLUMN IF NOT EXISTS "followup_end_time" varchar(5);
--> statement-breakpoint
ALTER TABLE "instagram_instances" ADD COLUMN IF NOT EXISTS "followup_timezone" varchar(64);
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD COLUMN IF NOT EXISTS "followups_enabled" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD COLUMN IF NOT EXISTS "followup_max_per_hour" integer;
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD COLUMN IF NOT EXISTS "followup_min_gap_seconds" integer;
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD COLUMN IF NOT EXISTS "followup_max_per_day" integer;
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD COLUMN IF NOT EXISTS "followup_start_time" varchar(5);
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD COLUMN IF NOT EXISTS "followup_end_time" varchar(5);
--> statement-breakpoint
ALTER TABLE "messenger_instances" ADD COLUMN IF NOT EXISTS "followup_timezone" varchar(64);
