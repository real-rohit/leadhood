-- FixBot live view on the Bot Command Center (platform owner only).
-- FixBot runs on the owner's PC; a pusher there writes its jobs' steps (thinking, tool calls,
-- replies; secrets removed) into fixbot_events. The web page writes commands (talk to a job,
-- retry, schedule a check) into fixbot_commands / fixbot_schedules and FixBot picks them up.
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "parent_id" varchar(64);
--> statement-breakpoint
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "session_id" varchar(64);
--> statement-breakpoint
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "model" varchar(80);
--> statement-breakpoint
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "cost_usd" numeric(12, 4) DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "tokens_in" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "tokens_out" bigint DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "event_count" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "fixbot_jobs" ADD COLUMN IF NOT EXISTS "last_event_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixbot_jobs_root_idx" ON "fixbot_jobs" ("root");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fixbot_events" (
  "id" bigserial PRIMARY KEY NOT NULL,
  "job_id" varchar(64) NOT NULL,
  "seq" integer NOT NULL,
  "at" timestamp with time zone NOT NULL,
  "kind" varchar(24) NOT NULL,
  "tool" varchar(120),
  "title" text,
  "body" text,
  "model" varchar(80),
  "tokens" integer,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "fixbot_events_job_seq_uq" ON "fixbot_events" ("job_id", "seq");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixbot_events_at_idx" ON "fixbot_events" ("at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fixbot_commands" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "kind" varchar(16) NOT NULL,
  "root" varchar(64),
  "job_id" varchar(64),
  "body" text,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "result" text,
  "created_by" uuid,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "taken_at" timestamp with time zone,
  "done_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixbot_commands_status_idx" ON "fixbot_commands" ("status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixbot_commands_root_idx" ON "fixbot_commands" ("root", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fixbot_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "root" varchar(64),
  "title" text NOT NULL,
  "instruction" text NOT NULL,
  "run_at" timestamp with time zone NOT NULL,
  "repeat_minutes" integer,
  "status" varchar(16) DEFAULT 'scheduled' NOT NULL,
  "created_via" varchar(16) DEFAULT 'owner' NOT NULL,
  "created_by_name" text,
  "fired_job_id" varchar(64),
  "fired_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixbot_schedules_due_idx" ON "fixbot_schedules" ("status", "run_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fixbot_threads" (
  "id" varchar(64) PRIMARY KEY NOT NULL,
  "parent_id" varchar(64),
  "fork_job_id" varchar(64),
  "title" text,
  "created_via" varchar(16) DEFAULT 'whatsapp' NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixbot_threads_parent_idx" ON "fixbot_threads" ("parent_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fixbot_agents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "thread_id" varchar(64) NOT NULL,
  "name" varchar(80) NOT NULL,
  "personality" text NOT NULL,
  "responsibility" text NOT NULL,
  "hue" varchar(24) DEFAULT 'terracotta' NOT NULL,
  "expires_at" timestamp with time zone,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "created_by_name" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "fixbot_agents_thread_idx" ON "fixbot_agents" ("thread_id", "status");
--> statement-breakpoint
ALTER TABLE "fixbot_events" ADD COLUMN IF NOT EXISTS "agent" varchar(80);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "fixbot_memory" (
  "path" varchar(300) PRIMARY KEY NOT NULL,
  "kind" varchar(16) DEFAULT 'memory' NOT NULL,
  "title" text,
  "body" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
