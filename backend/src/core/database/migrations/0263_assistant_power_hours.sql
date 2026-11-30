-- AI Agent Power Hour sessions (spec §3.10 / §3.15): one row per focused calling run. Additive only.
CREATE TABLE IF NOT EXISTS "assistant_power_hours" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "started_at" timestamptz NOT NULL DEFAULT now(),
  "ended_at" timestamptz,
  "planned_minutes" integer NOT NULL DEFAULT 60,
  "status" text NOT NULL DEFAULT 'running',
  "lead_ids" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "calls" integer NOT NULL DEFAULT 0,
  "outcomes" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "streak" integer NOT NULL DEFAULT 0,
  "summary" jsonb
);
CREATE INDEX IF NOT EXISTS "assistant_power_hours_user_idx" ON "assistant_power_hours" ("organization_id", "user_id", "started_at");
