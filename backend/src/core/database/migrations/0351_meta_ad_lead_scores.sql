-- 0351: Meta 360 C7 — ad lead score (hot / warm / cold with reasons) from ad + chat signals, one
-- row per lead. hot_at = first time the lead became hot (routing rules and the optional
-- Conversions API "HighIntent" event fire once from it). Additive only.
CREATE TABLE IF NOT EXISTS "meta_ad_lead_scores" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "score" integer DEFAULT 0 NOT NULL,
  "band" varchar(8) DEFAULT 'cold' NOT NULL,
  "reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "signals" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "hot_at" timestamp with time zone,
  "computed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_ad_lead_scores_lead_uidx" ON "meta_ad_lead_scores" ("lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ad_lead_scores_org_band_idx" ON "meta_ad_lead_scores" ("organization_id", "band", "score");
