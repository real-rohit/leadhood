-- Operations Forms ↔ leads: a phone question flagged `linkToLead` matches each slip to a lead.
ALTER TABLE "ops_form_submissions" ADD COLUMN IF NOT EXISTS "lead_id" uuid;
--> statement-breakpoint
ALTER TABLE "ops_form_submissions" ADD COLUMN IF NOT EXISTS "lead_linked_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_form_submissions_lead_idx" ON "ops_form_submissions" ("organization_id", "lead_id");
