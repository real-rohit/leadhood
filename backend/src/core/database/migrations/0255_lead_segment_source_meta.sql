-- Customer type decisions: who set the type (segment_source) and the classifier's
-- working memory per lead (nurture_meta). Additive only, no data moves.
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "segment_source" varchar(16);
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "nurture_meta" jsonb NOT NULL DEFAULT '{}'::jsonb;
CREATE INDEX IF NOT EXISTS "leads_org_segment_source_idx" ON "leads" ("organization_id", "segment_source") WHERE "segment_source" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "leads_org_segment_conflict_idx" ON "leads" ("organization_id") WHERE jsonb_typeof("nurture_meta" #> '{segment,conflict}') = 'object';
CREATE INDEX IF NOT EXISTS "leads_org_segment_candidate_idx" ON "leads" ("organization_id") WHERE jsonb_typeof("nurture_meta" #> '{segment,candidate}') = 'object';
