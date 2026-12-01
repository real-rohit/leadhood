-- Task Engine groups plan G4: settings ladder org → group → chain, and the
-- setup change log for every kind of setup change (G6). Additive only.
ALTER TABLE "work_groups" ADD COLUMN IF NOT EXISTS "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "primary_group_id" uuid;
--> statement-breakpoint
ALTER TABLE "process_template_changes" ADD COLUMN IF NOT EXISTS "scope" varchar(16) DEFAULT 'chain' NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_template_changes" ADD COLUMN IF NOT EXISTS "target_id" uuid;
--> statement-breakpoint
ALTER TABLE "process_template_changes" ADD COLUMN IF NOT EXISTS "target_name" varchar(255);
--> statement-breakpoint
ALTER TABLE "process_template_changes" ALTER COLUMN "template_id" DROP NOT NULL;
