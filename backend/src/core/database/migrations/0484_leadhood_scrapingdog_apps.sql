-- Scrapingdog in more apps: which app made each call, lead enrichments, review watches.
ALTER TABLE "scrapingdog_calls" ADD COLUMN IF NOT EXISTS "feature" varchar(32) DEFAULT 'hunts' NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scrapingdog_calls_feature_idx" ON "scrapingdog_calls" ("organization_id", "feature");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lead_enrichments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "company" varchar(300),
  "city" varchar(120),
  "score" integer DEFAULT 0 NOT NULL,
  "place" jsonb,
  "signals" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "audit" jsonb,
  "credits" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "lead_enrichments_lead_uidx" ON "lead_enrichments" ("lead_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "review_watches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "label" varchar(200) NOT NULL,
  "query" varchar(300) NOT NULL,
  "kind" varchar(16) DEFAULT 'competitor' NOT NULL,
  "country" varchar(2) DEFAULT 'in' NOT NULL,
  "data_id" varchar(120),
  "place" jsonb,
  "last" jsonb,
  "checked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "review_watches_org_idx" ON "review_watches" ("organization_id");
