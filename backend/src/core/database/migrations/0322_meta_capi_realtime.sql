-- 0322: Meta 360 WS3 — Conversions API in real time with the real order value. Additive only.
-- meta_capi_events: one event per order / payment (milestone "purchase:<order id>"), with the value
-- and currency that were sent. meta_ad_attributions.metadata: Messenger / Instagram ids, website
-- click ids (fbc / fbp / UTM) and lead-quality flags, kept apart from Meta's raw payload.
ALTER TABLE "meta_capi_events" ALTER COLUMN "milestone" TYPE varchar(96);
--> statement-breakpoint
ALTER TABLE "meta_capi_events" ADD COLUMN IF NOT EXISTS "value" numeric(16, 2);
--> statement-breakpoint
ALTER TABLE "meta_capi_events" ADD COLUMN IF NOT EXISTS "currency" varchar(8);
--> statement-breakpoint
ALTER TABLE "meta_ad_attributions" ADD COLUMN IF NOT EXISTS "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_capi_events_org_status_idx" ON "meta_capi_events" ("organization_id", "status", "updated_at");
