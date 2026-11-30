ALTER TABLE "agent_work_targets" ADD COLUMN IF NOT EXISTS "committed_value" integer NOT NULL DEFAULT 0;
ALTER TABLE "agent_work_targets" ADD COLUMN IF NOT EXISTS "assigned_value" integer NOT NULL DEFAULT 0;

UPDATE "agent_work_targets"
SET "committed_value" = "target_value"
WHERE "committed_value" = 0
  AND "set_by_user_id" IS NOT NULL
  AND "set_by_user_id" = "user_id";

UPDATE "agent_work_targets"
SET "assigned_value" = "target_value"
WHERE "assigned_value" = 0
  AND (
    "set_by_user_id" IS NULL
    OR "set_by_user_id" IS DISTINCT FROM "user_id"
  );
