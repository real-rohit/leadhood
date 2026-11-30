-- Bot Command Center (platform owner only): the CTO flag, recurring wake-ups, threads that branch,
-- agents with expiry, and the watchdog retry log. Additive only.
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "is_platform_owner" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "ai_employee_wakeups" ADD COLUMN IF NOT EXISTS "repeat_every_minutes" integer;
--> statement-breakpoint
ALTER TABLE "ai_employee_wakeups" ADD COLUMN IF NOT EXISTS "repeat_until" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "ai_employee_wakeups" ADD COLUMN IF NOT EXISTS "title" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bot_threads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "parent_thread_id" uuid,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "title" text NOT NULL,
  "topic" text DEFAULT '' NOT NULL,
  "status" text DEFAULT 'open' NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_threads_parent_idx" ON "bot_threads" ("parent_thread_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_threads_updated_idx" ON "bot_threads" ("status","updated_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bot_thread_agents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "thread_id" uuid NOT NULL REFERENCES "bot_threads"("id") ON DELETE cascade,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE cascade,
  "name" text NOT NULL,
  "personality" text DEFAULT '' NOT NULL,
  "responsibility" text DEFAULT '' NOT NULL,
  "look" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "expires_at" timestamp with time zone,
  "status" text DEFAULT 'active' NOT NULL,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_thread_agents_thread_idx" ON "bot_thread_agents" ("thread_id","status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bot_thread_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "thread_id" uuid NOT NULL REFERENCES "bot_threads"("id") ON DELETE cascade,
  "agent_id" uuid,
  "role" text NOT NULL,
  "text" text DEFAULT '' NOT NULL,
  "run_id" uuid,
  "status" text DEFAULT 'done' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_thread_messages_thread_idx" ON "bot_thread_messages" ("thread_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_thread_messages_run_idx" ON "bot_thread_messages" ("run_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "bot_task_retries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "employee_id" uuid NOT NULL,
  "run_id" uuid NOT NULL,
  "last_run_id" uuid,
  "reason" text NOT NULL,
  "detail" text DEFAULT '' NOT NULL,
  "state" text DEFAULT 'waiting' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "next_at" timestamp with time zone,
  "history" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "bot_task_retries_run_uq" ON "bot_task_retries" ("run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "bot_task_retries_due_idx" ON "bot_task_retries" ("state","next_at");
--> statement-breakpoint
-- The platform owner (CTO) login, created for the owner on 2026-11-24 (WhatsApp code login on his number).
UPDATE "users" SET "is_platform_owner" = true WHERE "email" = '919799068266@phone.ventaiq.invalid' AND "is_super_admin" = true AND "deleted_at" IS NULL;
