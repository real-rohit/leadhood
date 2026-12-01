-- Two blocks were left in the Gantry planning list after they had moved on
-- (10/2481 is at Vacuum / Tenex, 9/2411 is at Dispatch). Close those two waits.
UPDATE "tasks"
SET "status" = 'skipped',
    "completed_at" = now(),
    "completed_reason" = 'moved_on',
    "updated_at" = now()
WHERE "id" IN ('54bf310a-5585-4e78-802d-9cd6cfcc3468', '646178c6-82a5-4c30-a66c-9983c36e65fe')
  AND "status" = 'on_hold'
  AND "deleted_at" IS NULL;
