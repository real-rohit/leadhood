-- Per-person block filters on a Task Engine step. Additive only.
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "doer_rules" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "doer_rules_mode" varchar(16) DEFAULT 'show' NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "unmatched_to" varchar(64) DEFAULT 'everyone' NOT NULL;
