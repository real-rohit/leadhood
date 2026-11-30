-- AI Tune-up (weekly care routine for the AI sales assistant). Additive only.
-- One run per org per week, six task rows per run, an owner label on AI mistakes and a
-- notification type for the Monday "week is ready" ping.
CREATE TABLE IF NOT EXISTS "ai_tuneup_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "week_start" date NOT NULL,
  "week_no" smallint NOT NULL,
  "status" varchar(12) DEFAULT 'open' NOT NULL,
  "health" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "health_computed_at" timestamp with time zone,
  "notified_at" timestamp with time zone,
  "reminded_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "agent_runs" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_tuneup_runs_org_week_uidx" ON "ai_tuneup_runs" ("organization_id", "week_start");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_tuneup_tasks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "run_id" uuid NOT NULL REFERENCES "ai_tuneup_runs"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "key" varchar(40) NOT NULL,
  "kind" varchar(10) NOT NULL,
  "position" smallint NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "findings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "decision" jsonb,
  "result" jsonb,
  "run_started_at" timestamp with time zone,
  "done_by" varchar(8),
  "done_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_tuneup_tasks_run_key_uidx" ON "ai_tuneup_tasks" ("run_id", "key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_tuneup_tasks_org_created_idx" ON "ai_tuneup_tasks" ("organization_id", "created_at" DESC);
--> statement-breakpoint
-- Owner label on AI mistakes, separate from status (wont_fix keeps meaning "real, not fixing").
ALTER TABLE "ai_mistakes" ADD COLUMN IF NOT EXISTS "review_verdict" varchar(16);
--> statement-breakpoint
ALTER TABLE "ai_mistakes" ADD COLUMN IF NOT EXISTS "reviewed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ai_mistakes" ADD COLUMN IF NOT EXISTS "reviewed_by" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_mistakes_org_reviewed_idx" ON "ai_mistakes" ("organization_id", "reviewed_at") WHERE "reviewed_at" IS NOT NULL;
--> statement-breakpoint
-- notifications.type is a pgEnum (same pattern as 0117).
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'ai_tuneup_due';
