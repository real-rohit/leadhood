-- Instructions v2 (addendum A1): priority level, scope, schedule, snooze / done / pause, copilot restatement,
-- held lead move, last report; plus the append-only directive events table. Additive only.
ALTER TABLE "assistant_directives"
  ADD COLUMN IF NOT EXISTS "priority_level" text NOT NULL DEFAULT 'normal',
  ADD COLUMN IF NOT EXISTS "scope" jsonb,
  ADD COLUMN IF NOT EXISTS "schedule" text NOT NULL DEFAULT 'once',
  ADD COLUMN IF NOT EXISTS "schedule_time" text,
  ADD COLUMN IF NOT EXISTS "schedule_days" jsonb,
  ADD COLUMN IF NOT EXISTS "last_occurrence_day" date,
  ADD COLUMN IF NOT EXISTS "snoozed_until" timestamptz,
  ADD COLUMN IF NOT EXISTS "done_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "paused_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "restatement" jsonb,
  ADD COLUMN IF NOT EXISTS "confirmed_at" timestamptz,
  ADD COLUMN IF NOT EXISTS "confirmed_by" uuid,
  ADD COLUMN IF NOT EXISTS "pending_assign" jsonb,
  ADD COLUMN IF NOT EXISTS "report" jsonb;
CREATE TABLE IF NOT EXISTS "assistant_directive_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "directive_id" uuid NOT NULL REFERENCES "assistant_directives"("id") ON DELETE CASCADE,
  "user_id" uuid,
  "kind" text NOT NULL,
  "actor" text NOT NULL,
  "by_user_id" uuid,
  "note" text NOT NULL DEFAULT '',
  "data" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "assistant_directive_events_dir_idx" ON "assistant_directive_events" ("organization_id", "directive_id", "created_at");
CREATE INDEX IF NOT EXISTS "assistant_directive_events_user_idx" ON "assistant_directive_events" ("organization_id", "user_id", "created_at");
