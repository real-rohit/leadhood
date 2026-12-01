-- 0192: worker questions — a small thread on a task, or a general inquiry (task_id null). Additive.
CREATE TABLE IF NOT EXISTS "task_threads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "task_id" uuid,
  "kind" varchar(12) DEFAULT 'question' NOT NULL,
  "opened_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "routed_to_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "fallback_chain" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" varchar(12) DEFAULT 'open' NOT NULL,
  "channel" varchar(12) DEFAULT 'app' NOT NULL,
  "answer_within_hours" integer DEFAULT 4 NOT NULL,
  "escalation_level" integer DEFAULT 0 NOT NULL,
  "reminded_at" timestamp with time zone,
  "last_message_at" timestamp with time zone DEFAULT now() NOT NULL,
  "answered_at" timestamp with time zone,
  "closed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "task_thread_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "thread_id" uuid NOT NULL REFERENCES "task_threads"("id") ON DELETE CASCADE,
  "author_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "body" varchar(1000) DEFAULT '' NOT NULL,
  "attachment_url" varchar(1000),
  "attachment_kind" varchar(8),
  "read_by" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_threads_org_status_idx" ON "task_threads" ("organization_id", "status", "last_message_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_threads_task_idx" ON "task_threads" ("task_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_threads_opened_by_idx" ON "task_threads" ("opened_by_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_thread_messages_thread_idx" ON "task_thread_messages" ("thread_id", "created_at");
