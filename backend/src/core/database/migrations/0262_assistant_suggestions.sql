-- AI Agent suggestion telemetry (spec §3.9 / §3.15): what the copilot showed and what the member did. Additive only.
CREATE TABLE IF NOT EXISTS "assistant_suggestions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "kind" text NOT NULL,
  "key" text NOT NULL,
  "lead_id" uuid,
  "conversation_id" uuid,
  "surface" text NOT NULL DEFAULT 'agent',
  "urgency" text,
  "shown_at" timestamptz NOT NULL DEFAULT now(),
  "result" text NOT NULL DEFAULT 'shown',
  "result_at" timestamptz,
  "reaction_sec" integer,
  "meta" jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS "assistant_suggestions_user_idx" ON "assistant_suggestions" ("organization_id", "user_id", "shown_at");
CREATE INDEX IF NOT EXISTS "assistant_suggestions_kind_idx" ON "assistant_suggestions" ("organization_id", "kind", "shown_at");
