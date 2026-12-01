-- AI prospect research (docs/ai-prospect-research-plan.md, R1): target profile + companies found.
ALTER TABLE "prospect_lists" ADD COLUMN IF NOT EXISTS "brief" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prospect_companies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "list_id" uuid NOT NULL REFERENCES "prospect_lists"("id") ON DELETE cascade,
  "name" varchar(300) NOT NULL,
  "name_key" varchar(300) NOT NULL,
  "domain" varchar(200),
  "city" varchar(120),
  "country" varchar(80),
  "industry" varchar(200),
  "fit_score" integer DEFAULT 0 NOT NULL,
  "fit_reason" text,
  "evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" varchar(12) DEFAULT 'found' NOT NULL,
  "purchase_email" varchar(320),
  "general_email" varchar(320),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "prospect_companies_list_name_uidx" ON "prospect_companies" ("list_id", "name_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospect_companies_list_status_idx" ON "prospect_companies" ("list_id", "status", "fit_score");
