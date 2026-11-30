-- AI prospect research R2: decision makers at approved companies.
ALTER TABLE "prospect_lists" ADD COLUMN IF NOT EXISTS "phase" varchar(12) DEFAULT 'discover' NOT NULL;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "company_id" uuid REFERENCES "prospect_companies"("id") ON DELETE cascade;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "role_match" integer;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "source_url" text;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_company_idx" ON "prospects" ("company_id") WHERE company_id IS NOT NULL;
