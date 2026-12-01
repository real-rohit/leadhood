-- Remote debugging reports from the agent app (call-recording reconcile decisions). Additive; rows pruned after 14 days by the app server.
CREATE TABLE IF NOT EXISTS "mobile_diagnostics" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "kind" varchar(32) NOT NULL,
  "app_build" integer,
  "device_label" varchar(120),
  "payload" jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "mobile_diagnostics_org_user_created_idx" ON "mobile_diagnostics" ("organization_id", "user_id", "created_at");
