ALTER TABLE "ai_behavior_rules" ADD COLUMN "tags" jsonb;--> statement-breakpoint
ALTER TABLE "ai_behavior_rules" ADD COLUMN "is_global" boolean DEFAULT false NOT NULL;