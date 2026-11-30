-- Video Studio credits (PRD v2.1 FR-08/25/26/27/31): one row per confirmed paid run (estimate vs
-- actual, idempotency key, queue state, refund link) and a product analytics event log.
CREATE TABLE IF NOT EXISTS "studio_run_charges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "project_id" uuid REFERENCES "studio_projects"("id") ON DELETE set null,
  "user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "kind" varchar(20) NOT NULL,
  "target_id" uuid,
  "idempotency_key" varchar(120) NOT NULL,
  "status" varchar(20) DEFAULT 'queued' NOT NULL,
  "estimate_credits" numeric(14, 4) DEFAULT '0' NOT NULL,
  "actual_credits" numeric(14, 4),
  "refunded_credits" numeric(14, 4) DEFAULT '0' NOT NULL,
  "refund_log_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "job_id" varchar(160),
  "prev_status" varchar(30),
  "error_code" varchar(60),
  "meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "refunded_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "studio_run_charges_key_uq" ON "studio_run_charges" ("organization_id", "idempotency_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_run_charges_project_idx" ON "studio_run_charges" ("project_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_run_charges_open_idx" ON "studio_run_charges" ("status", "updated_at");
--> statement-breakpoint
-- ai_usage_logs is large (600k rows / 4.4 GB on prod): a plain CREATE INDEX blocks writes and outlasts the
-- deploy healthcheck. Prod got it with CREATE INDEX CONCURRENTLY by hand on 2026-11-18, so this is a no-op there.
CREATE INDEX IF NOT EXISTS "ai_usage_logs_studio_run_idx" ON "ai_usage_logs" (("metadata"->>'studioRunId')) WHERE "metadata" ? 'studioRunId';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "studio_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "user_id" uuid,
  "project_id" uuid,
  "event" varchar(40) NOT NULL,
  "step" varchar(40),
  "error_code" varchar(60),
  "props" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "ts" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_events_event_ts_idx" ON "studio_events" ("event", "ts");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_events_project_idx" ON "studio_events" ("project_id", "event");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_events_org_ts_idx" ON "studio_events" ("organization_id", "ts");
