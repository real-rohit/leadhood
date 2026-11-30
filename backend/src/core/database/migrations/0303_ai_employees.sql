-- 0303: AI Employees (named AI staff with a job, a boss, watched members, duties and their own threads). Additive.
CREATE TABLE IF NOT EXISTS "ai_employees" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "title" text DEFAULT '' NOT NULL,
  "avatar" jsonb DEFAULT '{"icon":"robot","color":"primary"}'::jsonb NOT NULL,
  "job" text DEFAULT '' NOT NULL,
  "reports_to" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "watches" jsonb DEFAULT '{"userIds":[],"teamIds":[]}'::jsonb NOT NULL,
  "duties" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "tools" jsonb DEFAULT '{"suggest":true,"act":false}'::jsonb NOT NULL,
  "customer_contact" boolean DEFAULT false NOT NULL,
  "daily_budget_usd" real DEFAULT 0.2 NOT NULL,
  "status" text DEFAULT 'active' NOT NULL,
  "template" text,
  "created_by" uuid NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employees_org_idx" ON "ai_employees" ("organization_id", "deleted_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "role" text NOT NULL,
  "kind" text DEFAULT 'chat' NOT NULL,
  "text" text DEFAULT '' NOT NULL,
  "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "llm" jsonb,
  "run_id" uuid,
  "read_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_messages_thread_idx" ON "ai_employee_messages" ("organization_id", "employee_id", "user_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_messages_user_idx" ON "ai_employee_messages" ("organization_id", "user_id", "read_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ai_employee_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "employee_id" uuid NOT NULL REFERENCES "ai_employees"("id") ON DELETE CASCADE,
  "duty_id" text,
  "duty_kind" text NOT NULL,
  "trigger" text DEFAULT 'schedule' NOT NULL,
  "triggered_by" uuid,
  "status" text DEFAULT 'running' NOT NULL,
  "cost_usd" real DEFAULT 0 NOT NULL,
  "outcome" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ai_employee_runs_employee_idx" ON "ai_employee_runs" ("organization_id", "employee_id", "started_at");
