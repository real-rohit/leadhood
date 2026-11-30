-- G7.6 import an existing website into the business's Leadhood site: what was imported, how the
-- owner proved the site is theirs, and a backup of the pages it changed (for undo). Additive only.
CREATE TABLE IF NOT EXISTS "site_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"url" varchar(500) NOT NULL,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"proof" varchar(24) NOT NULL,
	"consent_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"consent_at" timestamp with time zone NOT NULL,
	"report" jsonb,
	"backup" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_imports_org_created_idx" ON "site_imports" ("organization_id","created_at");
