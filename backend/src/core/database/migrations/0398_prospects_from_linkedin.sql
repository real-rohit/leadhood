-- Prospecting: people saved from LinkedIn search pages with the Leadhood Capture extension.
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "source" varchar(12) DEFAULT 'apollo' NOT NULL;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "added_by" uuid REFERENCES "users"("id") ON DELETE set null;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospects_added_by_idx" ON "prospects" ("organization_id", "added_by", "created_at") WHERE added_by IS NOT NULL;
