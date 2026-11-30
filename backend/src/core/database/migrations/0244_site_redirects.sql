-- G9.4 redirects for Leadhood sites: old addresses → new ones (filled from a site import, or by the
-- owner), and the addresses visitors asked for that don't exist, so the owner can redirect them.
-- Additive only.
CREATE TABLE IF NOT EXISTS "site_redirects" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE cascade,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"from_path" varchar(300) NOT NULL,
	"to_path" varchar(300) NOT NULL,
	"source" varchar(16) DEFAULT 'manual' NOT NULL,
	"hits" integer DEFAULT 0 NOT NULL,
	"last_hit_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "site_redirects_site_from_uq" ON "site_redirects" ("site_id","from_path");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_redirects_org_idx" ON "site_redirects" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_not_found" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE cascade,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"path" varchar(300) NOT NULL,
	"hits" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "site_not_found_site_path_uq" ON "site_not_found" ("site_id","path");
