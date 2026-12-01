-- Prospecting phase 1 (docs/prospecting-pipeline-plan.md): find people, find and check work emails.
CREATE TABLE IF NOT EXISTS "prospecting_settings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL UNIQUE REFERENCES "organizations"("id") ON DELETE cascade,
  "apollo_api_key" varchar(65535),
  "verifier" varchar(20) DEFAULT 'none' NOT NULL,
  "verifier_api_key" varchar(65535),
  "allow_risky" boolean DEFAULT false NOT NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prospect_lists" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "name" varchar(200) NOT NULL,
  "source" varchar(20) DEFAULT 'apollo' NOT NULL,
  "filters" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "max_people" integer DEFAULT 100 NOT NULL,
  "status" varchar(12) DEFAULT 'draft' NOT NULL,
  "matched_total" integer,
  "next_page" integer DEFAULT 1 NOT NULL,
  "run_id" uuid,
  "enrich_calls" integer DEFAULT 0 NOT NULL,
  "verify_calls" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospect_lists_org_idx" ON "prospect_lists" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prospects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "list_id" uuid NOT NULL REFERENCES "prospect_lists"("id") ON DELETE cascade,
  "provider_ref" varchar(64) NOT NULL,
  "name" varchar(200) NOT NULL,
  "title" varchar(300),
  "company" varchar(300),
  "company_domain" varchar(200),
  "city" varchar(120),
  "country" varchar(80),
  "profile_url" text,
  "email" varchar(320),
  "email_status" varchar(10),
  "email_checked_at" timestamp with time zone,
  "stage" varchar(12) DEFAULT 'found' NOT NULL,
  "sent_to_linkedin_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "prospects_list_ref_uidx" ON "prospects" ("list_id", "provider_ref");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_list_stage_idx" ON "prospects" ("list_id", "stage");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_org_email_idx" ON "prospects" ("organization_id", lower("email")) WHERE email IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_verifications" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "email" varchar(320) NOT NULL,
  "status" varchar(10) NOT NULL,
  "provider" varchar(20) NOT NULL,
  "checked_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("organization_id", "email")
);
