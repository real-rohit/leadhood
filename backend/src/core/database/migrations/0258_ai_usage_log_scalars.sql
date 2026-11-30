-- Roadmap R2: usage-log foundation. Scalar columns on ai_usage_logs so monitoring, budgets and
-- the AI Tune-up read indexed columns instead of the metadata jsonb. Additive only.
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "lead_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "conversation_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "turn_id" uuid;
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "service" varchar(20);
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "cache_created_tokens" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "finish_reason" varchar(40);
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "pricing_version" varchar(20);
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "tools_hash" varchar(64);
--> statement-breakpoint
ALTER TABLE "ai_usage_logs" ADD COLUMN IF NOT EXISTS "language" varchar(16);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_usage_logs_org_created_idx" ON "ai_usage_logs" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_usage_logs_org_op_created_idx" ON "ai_usage_logs" ("organization_id", "operation_type", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_usage_logs_lead_id_idx" ON "ai_usage_logs" ("lead_id");
