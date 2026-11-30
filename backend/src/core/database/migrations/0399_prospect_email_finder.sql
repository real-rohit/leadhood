-- Prospecting: free email finding for people saved from LinkedIn (company website + name pattern).
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "email_source" varchar(12);
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "company_email" varchar(320);
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "email_tried_at" timestamp with time zone;
