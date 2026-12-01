-- Artifacts (the old AI quote / proposal documents) are removed; Proformas replace them. The rows
-- are kept as JSON in business_artifacts_backup_20261103 (prod had one, from 2026-10-27).
DO $$
BEGIN
  IF to_regclass('public.business_artifacts') IS NOT NULL THEN
    CREATE TABLE IF NOT EXISTS "business_artifacts_backup_20261103" AS
      SELECT to_jsonb(a) AS "row" FROM "business_artifacts" a;
    DROP TABLE "business_artifacts";
  END IF;
END $$;--> statement-breakpoint
DROP TYPE IF EXISTS "public"."artifact_status";
