-- Per-agent Send-via allowlist (separate from owned_by_user_id auto-assign)

CREATE TABLE IF NOT EXISTS "whatsapp_instance_allowed_users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "whatsapp_instance_id" uuid NOT NULL REFERENCES "whatsapp_instances"("id") ON DELETE CASCADE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_instance_allowed_users_unique"
  ON "whatsapp_instance_allowed_users" ("user_id", "whatsapp_instance_id");
CREATE INDEX IF NOT EXISTS "whatsapp_instance_allowed_users_user_idx"
  ON "whatsapp_instance_allowed_users" ("organization_id", "user_id");
CREATE INDEX IF NOT EXISTS "whatsapp_instance_allowed_users_instance_idx"
  ON "whatsapp_instance_allowed_users" ("whatsapp_instance_id");
