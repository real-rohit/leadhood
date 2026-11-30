-- Server-owned personal reminders. Owner/client key makes mobile migration retry safe.
CREATE TABLE IF NOT EXISTS "personal_task_reminders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "client_id" varchar(128) NOT NULL,
  "title" varchar(255) NOT NULL,
  "description" varchar(2000),
  "conversation_id" uuid REFERENCES "conversations"("id") ON DELETE set null,
  "due_at" timestamp with time zone NOT NULL,
  "notification_id" uuid REFERENCES "notifications"("id") ON DELETE set null,
  "notified_at" timestamp with time zone,
  "push_delivered_at" timestamp with time zone,
  "next_push_at" timestamp with time zone,
  "push_attempts" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "personal_reminders_owner_client_idx" ON "personal_task_reminders" ("organization_id", "user_id", "client_id");
CREATE INDEX IF NOT EXISTS "personal_reminders_due_idx" ON "personal_task_reminders" ("due_at") WHERE "deleted_at" IS NULL AND "notified_at" IS NULL;
CREATE INDEX IF NOT EXISTS "personal_reminders_push_idx" ON "personal_task_reminders" ("next_push_at") WHERE "deleted_at" IS NULL AND "notified_at" IS NOT NULL AND "push_delivered_at" IS NULL;
