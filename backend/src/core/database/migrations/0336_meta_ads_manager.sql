-- Meta 360 WS4: ads manager inside Leadhood. Campaign drafts (made PAUSED on Meta, published by an
-- owner/admin), optimiser recommendations and the change log with undo. Additive.
CREATE TABLE IF NOT EXISTS "meta_campaign_drafts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(200) NOT NULL,
  "objective" varchar(24) NOT NULL,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "meta_campaign_id" varchar(64),
  "meta_adset_id" varchar(64),
  "meta_creative_id" varchar(64),
  "meta_ad_id" varchar(64),
  "currency" varchar(8),
  "error" text,
  "created_by" uuid,
  "published_by" uuid,
  "published_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_campaign_drafts_org_idx" ON "meta_campaign_drafts" ("organization_id", "updated_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_campaign_drafts_campaign_idx" ON "meta_campaign_drafts" ("organization_id", "meta_campaign_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_ad_recommendations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "level" varchar(16) NOT NULL,
  "object_id" varchar(64) NOT NULL,
  "object_name" varchar(512),
  "kind" varchar(24) NOT NULL,
  "reason" varchar(32) NOT NULL,
  "detail" text DEFAULT '' NOT NULL,
  "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "proposed" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "auto" boolean DEFAULT false NOT NULL,
  "applied_change_id" uuid,
  "applied_by" uuid,
  "applied_at" timestamp with time zone,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_ad_recommendations_day_uidx" ON "meta_ad_recommendations" ("organization_id", "object_id", "kind", "day");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ad_recommendations_org_status_idx" ON "meta_ad_recommendations" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_ad_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "recommendation_id" uuid,
  "draft_id" uuid,
  "level" varchar(16) NOT NULL,
  "object_id" varchar(64) NOT NULL,
  "object_name" varchar(512),
  "action" varchar(24) NOT NULL,
  "before" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "after" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "source" varchar(16) DEFAULT 'web' NOT NULL,
  "actor_user_id" uuid,
  "undone_at" timestamp with time zone,
  "undone_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ad_changes_org_created_idx" ON "meta_ad_changes" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_ad_changes_object_idx" ON "meta_ad_changes" ("organization_id", "object_id");
