-- Orgs can bring their own LinkedIn / Google OAuth app (set up with the in-app guide). Additive only.
CREATE TABLE IF NOT EXISTS "social_oauth_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"provider" varchar(16) NOT NULL,
	"client_id" varchar(255) NOT NULL,
	"client_secret_enc" text NOT NULL,
	"scopes" text NOT NULL,
	"updated_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_oauth_apps_org_provider_uq" ON "social_oauth_apps" ("organization_id", "provider");
--> statement-breakpoint
ALTER TABLE "social_accounts" ADD COLUMN IF NOT EXISTS "client_source" varchar(16) DEFAULT 'platform' NOT NULL;
