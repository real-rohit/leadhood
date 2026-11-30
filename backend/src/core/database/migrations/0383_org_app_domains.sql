-- 0383: white-label Leadhood on the business's own domain (app.company.com). One row per org.
-- Additive only.
CREATE TABLE IF NOT EXISTS "org_app_domains" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "domain" varchar(253) NOT NULL,
  "state" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "brand" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_app_domains_organization_id_unique" ON "org_app_domains" ("organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_app_domains_domain_unique" ON "org_app_domains" ("domain");
