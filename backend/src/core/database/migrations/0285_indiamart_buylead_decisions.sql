-- IndiaMART BuyLead buying (Leadhood Capture extension): one row per BuyLead card judged for an org.
-- Additive: one new empty table and its indexes. Settings live in organizations.settings.buyLeadBuying.
CREATE TABLE IF NOT EXISTS "indiamart_buylead_decisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "card_key" varchar(200) NOT NULL,
  "title" varchar(300) NOT NULL,
  "city" varchar(120),
  "state" varchar(120),
  "card" jsonb NOT NULL,
  "verdict" varchar(8) NOT NULL,
  "reason" text,
  "decided_by" varchar(8) NOT NULL,
  "status" varchar(12) DEFAULT 'decided' NOT NULL,
  "buy_mode" varchar(8),
  "bought_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "buying_at" timestamp with time zone,
  "bought_at" timestamp with time zone,
  "fail_reason" text,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE set null,
  "matched_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "im_buylead_decisions_org_key_uidx" ON "indiamart_buylead_decisions" ("organization_id", "card_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "im_buylead_decisions_org_status_idx" ON "indiamart_buylead_decisions" ("organization_id", "status", "bought_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "im_buylead_decisions_org_created_idx" ON "indiamart_buylead_decisions" ("organization_id", "created_at");
