-- LinkedIn / YouTube connections made through Leadhood's OAuth app (docs/future-plans/social-media-and-seo-automation-plan.md §13). Additive only.
CREATE TABLE IF NOT EXISTS "social_accounts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"provider" varchar(16) NOT NULL,
	"external_id" varchar(128) NOT NULL,
	"kind" varchar(16) NOT NULL,
	"name" varchar(255) NOT NULL,
	"handle" varchar(255),
	"avatar_url" text,
	"grant_key" varchar(128) NOT NULL,
	"access_token_enc" text,
	"refresh_token_enc" text,
	"token_expires_at" timestamp with time zone,
	"refresh_expires_at" timestamp with time zone,
	"scopes" text,
	"status" varchar(16) DEFAULT 'connected' NOT NULL,
	"last_error" text,
	"expiry_notified_at" timestamp with time zone,
	"connected_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "social_accounts_org_provider_external_uq" ON "social_accounts" ("organization_id", "provider", "external_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_accounts_grant_idx" ON "social_accounts" ("provider", "grant_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "social_accounts_expiry_idx" ON "social_accounts" ("status", "token_expires_at");
