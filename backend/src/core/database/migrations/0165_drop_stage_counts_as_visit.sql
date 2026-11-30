-- Visits come only from the org's visit form now (0164 moved the old stage visits there).
ALTER TABLE "lead_stages" DROP COLUMN IF EXISTS "counts_as_visit";
