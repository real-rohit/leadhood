-- Creative learning (package M3, modules/meta-ads/creative-learning). Additive only.
-- 1. meta_ad_creatives: one row per ad the org has (synced, seen on a lead, or made in Leadhood) with
--    what can be read about its creative. `tags` holds every tag with its standing:
--    source (Meta's fields, the ad's chat referral, the Leadhood draft), ai (read by a rule, a text
--    model or a vision model) or person (confirmed or set by a person; never overwritten by a sync).
-- 2. meta_creative_weekly: spend, impressions, reach, frequency and clicks per ad and week, for
--    the tired-creative check (reach / frequency only when Meta's insights give them).
-- 3. meta_creative_proposals: briefs for new creatives, pause / refresh suggestions and variety
--    gaps, with the reason, the evidence counts and the claims check. A brief becomes a campaign
--    draft (Leadhood only, nothing on Meta) only when a person accepts it.
-- 4. meta_creative_reports: the weekly owner report (one per org and week).
-- 5. meta_creative_settings: the org's switches (all off by default).
-- Row-level security on every table is the second wall behind the org filter in every query.
CREATE TABLE IF NOT EXISTS "meta_ad_creatives" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "ad_id" varchar(64) NOT NULL,
  "ad_name" varchar(512),
  "adset_id" varchar(64),
  "adset_name" varchar(512),
  "campaign_id" varchar(64),
  "campaign_name" varchar(512),
  "creative_id" varchar(64),
  "status" varchar(24),
  "headline" text,
  "body" text,
  "media_url" text,
  "thumbnail_url" text,
  "media_key" varchar(128),
  "text_key" varchar(64),
  "draft_id" uuid,
  "tags" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "first_seen_at" timestamp with time zone,
  "last_seen_at" timestamp with time zone,
  "tagged_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_ad_creatives_org_ad_uq" ON "meta_ad_creatives" ("organization_id", "ad_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ad_creatives_org_adset_idx" ON "meta_ad_creatives" ("organization_id", "adset_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_creative_weekly" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "ad_id" varchar(64) NOT NULL,
  "week_start" date NOT NULL,
  "spend" numeric(14, 2) DEFAULT '0' NOT NULL,
  "impressions" integer DEFAULT 0 NOT NULL,
  "reach" integer,
  "frequency" numeric(8, 3),
  "clicks" integer DEFAULT 0 NOT NULL,
  "source" varchar(16) DEFAULT 'insights' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "meta_creative_weekly_source_chk" CHECK ("source" IN ('graph', 'insights'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_creative_weekly_uq" ON "meta_creative_weekly" ("organization_id", "ad_id", "week_start");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_creative_proposals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "week_start" date NOT NULL,
  "kind" varchar(16) NOT NULL,
  "subject_key" varchar(160) NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "ad_id" varchar(64),
  "adset_id" varchar(64),
  "title" varchar(300) NOT NULL,
  "reason" text NOT NULL,
  "brief" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "claims" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "written_by" varchar(64),
  "cost_usd" numeric(10, 6) DEFAULT '0' NOT NULL,
  "draft_id" uuid,
  "decided_by" uuid,
  "decided_at" timestamp with time zone,
  "decision_note" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "meta_creative_proposals_kind_chk" CHECK ("kind" IN ('new_creative', 'refresh', 'pause', 'variety')),
  CONSTRAINT "meta_creative_proposals_status_chk" CHECK ("status" IN ('open', 'accepted', 'dismissed', 'expired'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_creative_proposals_uq" ON "meta_creative_proposals" ("organization_id", "kind", "subject_key", "week_start");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_creative_proposals_org_status_idx" ON "meta_creative_proposals" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_creative_reports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "week_start" date NOT NULL,
  "report" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_creative_reports_uq" ON "meta_creative_reports" ("organization_id", "week_start");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_creative_settings" (
  "organization_id" uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_by" uuid,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['meta_ad_creatives', 'meta_creative_weekly', 'meta_creative_proposals', 'meta_creative_reports', 'meta_creative_settings'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    BEGIN
      EXECUTE format(
        'CREATE POLICY %I ON %I USING ("organization_id"::text = current_setting(''app.current_org_id'', true)) WITH CHECK ("organization_id"::text = current_setting(''app.current_org_id'', true))',
        t || '_org', t);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END LOOP;
END $$;
