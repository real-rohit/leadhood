-- Ops Phase 2A: track when the current stage was entered (SLA later)

ALTER TABLE "ops_records"
  ADD COLUMN IF NOT EXISTS "stage_entered_at" timestamp with time zone;

UPDATE "ops_records"
SET "stage_entered_at" = COALESCE("updated_at", "created_at")
WHERE "stage_entered_at" IS NULL AND "status" = 'active';

CREATE INDEX IF NOT EXISTS "ops_records_stage_entered_idx"
  ON "ops_records" ("organization_id", "stage_entered_at");
