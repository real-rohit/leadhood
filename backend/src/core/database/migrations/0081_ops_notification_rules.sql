CREATE TABLE IF NOT EXISTS "ops_notification_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "event" varchar(64) NOT NULL,
  "channels" jsonb NOT NULL DEFAULT '["in_app","push"]'::jsonb,
  "audience" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "enabled" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "ops_notification_rules_org_idx"
  ON "ops_notification_rules" ("organization_id");

CREATE UNIQUE INDEX IF NOT EXISTS "ops_notification_rules_org_event_idx"
  ON "ops_notification_rules" ("organization_id", "event");
