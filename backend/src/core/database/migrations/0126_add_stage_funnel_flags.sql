-- §10bt: which pipeline stages mark a lead as qualified / visited, for funnel and cost-per-qualified/visit reports. Additive.
ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "counts_as_qualified" boolean DEFAULT false NOT NULL;
ALTER TABLE "lead_stages" ADD COLUMN IF NOT EXISTS "counts_as_visit" boolean DEFAULT false NOT NULL;
-- Sensible default everywhere: a stage named "...qualified..." counts as qualified. Orgs adjust it in Settings.
UPDATE "lead_stages" SET "counts_as_qualified" = true WHERE "name" ILIKE '%qualified%' AND "kind" = 'open';
