-- BuyLead autopilot: a person (or the app) can approve a pick before the extension buys it. Additive.
ALTER TABLE "indiamart_buylead_decisions" ADD COLUMN IF NOT EXISTS "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "indiamart_buylead_decisions" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "im_buylead_decisions_org_approved_idx" ON "indiamart_buylead_decisions" ("organization_id", "approved_at");
