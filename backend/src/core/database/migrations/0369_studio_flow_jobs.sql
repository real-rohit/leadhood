-- 0369: Video Studio → Google Flow in the member's own Chrome (Leadhood Capture 1.10.0). One row per
-- clip or picture; a batch waits for the person's OK in Chrome, then the extension runs one job at
-- a time per device and uploads the file. Additive only.
CREATE TABLE IF NOT EXISTS "studio_flow_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "device_id" uuid,
  "project_id" uuid REFERENCES "studio_projects"("id") ON DELETE SET NULL,
  "asset_id" uuid,
  "batch_id" uuid NOT NULL,
  "kind" varchar(10) DEFAULT 'video' NOT NULL,
  "mode" varchar(16) DEFAULT 'text' NOT NULL,
  "model" varchar(60) NOT NULL,
  "aspect" varchar(10) DEFAULT '9:16' NOT NULL,
  "seconds" integer DEFAULT 8 NOT NULL,
  "prompt" text NOT NULL,
  "refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" varchar(20) DEFAULT 'awaiting_confirm' NOT NULL,
  "step" varchar(30),
  "log" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "error" text,
  "error_code" varchar(40),
  "result_key" varchar(500),
  "result_mime" varchar(60),
  "result_bytes" bigint,
  "thumb_key" varchar(500),
  "attempts" integer DEFAULT 0 NOT NULL,
  "lease_until" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL,
  "confirmed_at" timestamp with time zone,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_flow_jobs_org_user_idx" ON "studio_flow_jobs" ("organization_id", "user_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_flow_jobs_device_status_idx" ON "studio_flow_jobs" ("device_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "studio_flow_jobs_batch_idx" ON "studio_flow_jobs" ("batch_id");
