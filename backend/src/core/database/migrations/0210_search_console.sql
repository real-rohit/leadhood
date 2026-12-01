-- G7.4 Google Search Console: the business's own site, connected read-only, and its daily
-- search numbers per page and per search. Additive only.
CREATE TABLE IF NOT EXISTS "search_console_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"google_email" varchar(320),
	"client_source" varchar(16) DEFAULT 'platform' NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"access_token_enc" text,
	"access_expires_at" timestamp with time zone,
	"site_url" varchar(500),
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"last_error" text,
	"last_synced_at" timestamp with time zone,
	"last_alert_week" varchar(10),
	"connected_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "search_console_connections_org_uniq" ON "search_console_connections" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "search_console_stats" (
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"date" date NOT NULL,
	"kind" varchar(8) NOT NULL,
	"key" varchar(1000) NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"position" real DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "search_console_stats_uniq" ON "search_console_stats" ("organization_id","kind","date","key");
