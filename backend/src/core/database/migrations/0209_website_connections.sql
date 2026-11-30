-- G7.3 apply fixes on the business's own website (WordPress, Shopify): the connection and a log
-- of every change, with what was there before so it can be undone. Additive only.
CREATE TABLE IF NOT EXISTS "website_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"platform" varchar(16) NOT NULL,
	"site_url" varchar(500) NOT NULL,
	"api_base" varchar(500) NOT NULL,
	"account" varchar(200) NOT NULL,
	"secret_enc" text NOT NULL,
	"seo_plugin" varchar(16),
	"status" varchar(16) DEFAULT 'connected' NOT NULL,
	"last_error" text,
	"connected_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "website_connections_org_uniq" ON "website_connections" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "website_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"connection_id" uuid REFERENCES "website_connections"("id") ON DELETE set null,
	"check_id" uuid REFERENCES "website_checks"("id") ON DELETE set null,
	"platform" varchar(16) NOT NULL,
	"field" varchar(16) NOT NULL,
	"url" varchar(1000) NOT NULL,
	"target" jsonb NOT NULL,
	"before" text,
	"after" text NOT NULL,
	"status" varchar(16) DEFAULT 'proposed' NOT NULL,
	"error" text,
	"applied_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"applied_at" timestamp with time zone,
	"undone_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"undone_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "website_changes_org_check_idx" ON "website_changes" ("organization_id","check_id");
