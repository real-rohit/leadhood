-- G7.1 website check: a business's own (or a competitor's) website, checked against its CRM data. Additive only.
CREATE TABLE IF NOT EXISTS "website_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"requested_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"url" varchar(500) NOT NULL,
	"status" varchar(16) DEFAULT 'running' NOT NULL,
	"score" integer,
	"report" jsonb,
	"fix_pack" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "website_checks" ADD COLUMN IF NOT EXISTS "fix_pack" jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "website_checks_org_created_idx" ON "website_checks" ("organization_id","created_at");
