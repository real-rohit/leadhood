-- Chain items that ended (cut into pieces, done, stopped) but still had steps open or on
-- hold (reopened by deleted slips). Close them as skipped, like the engine now does.
UPDATE "tasks" t
SET "status" = 'skipped',
    "completed_at" = COALESCE(pi."ended_at", now()),
    "metadata" = COALESCE(t."metadata", '{}'::jsonb) || jsonb_build_object('closedByChainEnd', pi."status"),
    "updated_at" = now()
FROM "process_instances" pi
WHERE t."process_instance_id" = pi."id"
  AND pi."status" IN ('done', 'split', 'stopped')
  AND t."status" IN ('todo', 'in_progress', 'blocked', 'on_hold')
  AND t."deleted_at" IS NULL;
