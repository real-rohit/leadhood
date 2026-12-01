-- 0356: stored call clock on lead_activities so the Calls dashboard and agent reports stop
-- reading every type='call' row of the org per request.
-- occurred_at = the time the activity happened: for calls metadata.calledAt (when it looks like a
-- date), else created_at — exactly callOccurredAtSql() / activityOccurredAtSql() in
-- agent-reports-advanced.metrics.ts. The text->timestamptz cast is not IMMUTABLE, so it cannot be
-- an expression index; a trigger keeps the column in step instead.
-- Only call rows are backfilled (non-call rows read COALESCE(occurred_at, created_at)).
--
-- On prod run scripts/ops/backfill_lead_activity_occurred_at.sql first: it does the same work in
-- small committed batches and builds the index CONCURRENTLY. This migration then finds nothing
-- left to backfill and the index already there, so it holds the table lock only briefly.
-- Additive only.
ALTER TABLE "lead_activities" ADD COLUMN IF NOT EXISTS "occurred_at" timestamp with time zone;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lead_activity_occurred_at(p_type text, p_metadata jsonb, p_created_at timestamptz)
RETURNS timestamptz AS $$
DECLARE
  raw text;
BEGIN
  IF p_type IS DISTINCT FROM 'call' THEN
    RETURN p_created_at;
  END IF;
  raw := p_metadata->>'calledAt';
  IF raw IS NULL OR raw !~ '^[0-9]{4}-' THEN
    RETURN p_created_at;
  END IF;
  BEGIN
    RETURN COALESCE(raw::timestamptz, p_created_at);
  EXCEPTION WHEN others THEN
    -- A malformed calledAt must never block an insert; fall back to created_at.
    RETURN p_created_at;
  END;
END;
$$ LANGUAGE plpgsql STABLE;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION lead_activities_set_occurred_at() RETURNS trigger AS $$
BEGIN
  NEW.occurred_at := lead_activity_occurred_at(NEW.type, NEW.metadata, NEW.created_at);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS lead_activities_set_occurred_at ON lead_activities;
--> statement-breakpoint
CREATE TRIGGER lead_activities_set_occurred_at
  BEFORE INSERT OR UPDATE OF metadata, type, created_at ON lead_activities
  FOR EACH ROW
  EXECUTE FUNCTION lead_activities_set_occurred_at();
--> statement-breakpoint
UPDATE lead_activities
SET occurred_at = lead_activity_occurred_at(type, metadata, created_at)
WHERE type = 'call' AND occurred_at IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS lead_activities_call_org_occurred_idx
ON lead_activities (organization_id, occurred_at) INCLUDE (performed_by_id, lead_id)
WHERE type = 'call';
