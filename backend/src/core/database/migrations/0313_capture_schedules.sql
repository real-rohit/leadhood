-- Capture schedules: daily jobs that replay saved capture recipes into data sets (docs/extension/build-plan.md Phase 4). Additive.
CREATE TABLE IF NOT EXISTS "capture_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "name" varchar(80) NOT NULL,
  "kind" varchar(8) NOT NULL,
  "recipe_key" varchar(40),
  "dataset_key" varchar(40),
  "urls" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "max_pages" integer DEFAULT 5 NOT NULL,
  "via" varchar(8) DEFAULT 'browser' NOT NULL,
  "every" varchar(10) DEFAULT 'daily' NOT NULL,
  "at_time" varchar(5) DEFAULT '06:00' NOT NULL,
  "every_hours" integer,
  "active" boolean DEFAULT true NOT NULL,
  "next_run_at" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "last_run_id" uuid,
  "last_status" varchar(16),
  "broken_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "capture_schedules_due_idx" ON "capture_schedules" ("active","next_run_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "capture_schedules_org_idx" ON "capture_schedules" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "capture_schedule_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "schedule_id" uuid NOT NULL REFERENCES "capture_schedules"("id") ON DELETE CASCADE,
  "user_id" uuid,
  "device_id" uuid,
  "trigger" varchar(8) DEFAULT 'schedule' NOT NULL,
  "via" varchar(8) DEFAULT 'browser' NOT NULL,
  "status" varchar(16) DEFAULT 'queued' NOT NULL,
  "dataset_key" varchar(40),
  "pages" integer DEFAULT 0 NOT NULL,
  "rows_read" integer DEFAULT 0 NOT NULL,
  "added" integer DEFAULT 0 NOT NULL,
  "already_saved" integer DEFAULT 0 NOT NULL,
  "detail_merged" integer DEFAULT 0 NOT NULL,
  "empty_columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "first_page_rows" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "commands" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "repair" jsonb,
  "note" varchar(40),
  "error" text,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "capture_schedule_runs_org_idx" ON "capture_schedule_runs" ("organization_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "capture_schedule_runs_sched_idx" ON "capture_schedule_runs" ("schedule_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "capture_schedule_runs_open_idx" ON "capture_schedule_runs" ("expires_at") WHERE "status" IN ('queued','waiting_device','running');
