-- Promo websites (Phase W1): one site per org, block-based pages, daily stats. Additive only.
CREATE TABLE IF NOT EXISTS "sites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL UNIQUE REFERENCES "organizations"("id") ON DELETE cascade,
	"subdomain" varchar(63) NOT NULL UNIQUE,
	"custom_domain" varchar(255) UNIQUE,
	"theme" varchar(32) DEFAULT 'classic' NOT NULL,
	"brand" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"contact" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"seo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"version" integer DEFAULT 0 NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE cascade,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"slug" varchar(120) NOT NULL,
	"title" varchar(200) NOT NULL,
	"kind" varchar(24) DEFAULT 'custom' NOT NULL,
	"blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"published_blocks" jsonb,
	"seo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"show_in_nav" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "site_pages_site_slug_uq" ON "site_pages" ("site_id","slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_pages_org_idx" ON "site_pages" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_daily_stats" (
	"site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE cascade,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"day" date NOT NULL,
	"path" varchar(200) NOT NULL,
	"kind" varchar(24) NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	PRIMARY KEY ("site_id","day","path","kind")
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_daily_stats_org_day_idx" ON "site_daily_stats" ("organization_id","day");
