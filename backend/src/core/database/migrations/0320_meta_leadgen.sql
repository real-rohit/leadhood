-- Meta 360 WS2: lead-form leads in real time. Per-lead ingest state and quality flags on the
-- attribution row (webhook + poll dedupe on meta_lead_id; CAPI reads quality_flags). Additive.
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "page_id" varchar(64);
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "quality_flags" jsonb DEFAULT '{}'::jsonb NOT NULL;
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "ingest_status" varchar(24);
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "ingest_reason" varchar(64);
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "ingest_source" varchar(16);
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "ingested_at" timestamp with time zone;
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "auto_reply_status" varchar(24);
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "auto_reply_error" text;
CREATE INDEX IF NOT EXISTS "meta_ad_attributions_ingest_idx" ON "meta_ad_attributions" ("organization_id", "ingested_at") WHERE "ingest_status" IS NOT NULL;
