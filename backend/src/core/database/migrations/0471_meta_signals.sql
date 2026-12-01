-- Meta signals complete (package M0, modules/meta-ads). Additive only.
-- 1. meta_signal_attribution: which ad click a lead's outcomes are reported with, one row per lead.
--    kind = own (the lead's own attribution row), linked (another lead of the same person: same
--    customer, same phone, a repeat deal, a merged lead) or click_unknown (an ad chat whose provider
--    sent no click id: counted in reports, not sendable to Meta by click id).
-- 2. meta_capi_events: the sale behind a Purchase, the lead whose click was used, the event id sent,
--    which identifier kinds went with it (never the values) and the value standing.
-- Row-level security on the new table is the second wall behind the org filter in every query.
CREATE TABLE IF NOT EXISTS "meta_signal_attribution" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "kind" varchar(16) NOT NULL,
  "rule" varchar(24),
  "origin_lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "origin_attribution_id" uuid REFERENCES "meta_ad_attributions"("id") ON DELETE SET NULL,
  "click_at" timestamp with time zone,
  "ad_id" varchar(64),
  "reason" varchar(64),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "meta_signal_attribution_kind_chk" CHECK ("kind" IN ('own', 'linked', 'click_unknown')),
  CONSTRAINT "meta_signal_attribution_rule_chk" CHECK ("rule" IS NULL OR "rule" IN ('same_lead', 'merged', 'previous_deal', 'same_customer', 'same_phone'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_signal_attribution_lead_uq" ON "meta_signal_attribution" ("organization_id", "lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_signal_attribution_org_kind_idx" ON "meta_signal_attribution" ("organization_id", "kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_signal_attribution_origin_idx" ON "meta_signal_attribution" ("origin_lead_id");
--> statement-breakpoint
ALTER TABLE "meta_signal_attribution" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meta_signal_attribution" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "meta_signal_attribution_org" ON "meta_signal_attribution"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "meta_capi_events" ADD COLUMN IF NOT EXISTS "sale_id" uuid;
--> statement-breakpoint
ALTER TABLE "meta_capi_events" ADD COLUMN IF NOT EXISTS "origin_lead_id" uuid;
--> statement-breakpoint
ALTER TABLE "meta_capi_events" ADD COLUMN IF NOT EXISTS "event_id" varchar(160);
--> statement-breakpoint
ALTER TABLE "meta_capi_events" ADD COLUMN IF NOT EXISTS "value_standing" varchar(16);
--> statement-breakpoint
ALTER TABLE "meta_capi_events" ADD COLUMN IF NOT EXISTS "match_keys" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_capi_events_org_sale_idx" ON "meta_capi_events" ("organization_id", "sale_id") WHERE "sale_id" IS NOT NULL;
