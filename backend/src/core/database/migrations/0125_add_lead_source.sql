-- §10br: where each lead came from (meta_form, meta_ctwa, indiamart, whatsapp, instagram, messenger, import, manual, sandbox). Additive; existing leads are filled by scripts/backfill-lead-source-and-form-facts.
ALTER TABLE "leads" ADD COLUMN IF NOT EXISTS "source" varchar(32);
CREATE INDEX IF NOT EXISTS "leads_org_source_idx" ON "leads" ("organization_id", "source");
