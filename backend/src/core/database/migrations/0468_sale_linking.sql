-- Link every sale (package S2, modules/sales/linking). Additive only: no old table changes or drops.
-- sale_link_proposals: what the matcher found for an unlinked sale or a sale-form entry (candidates
--   with confidence and reasons), and what a person (or the bot) decided. One row per subject.
-- lead_merges: every merge of two leads of the same person, with what moved, so it can be undone.
-- Row-level security as in 0464: a session sees a row only when app.current_org_id is its org.
CREATE TABLE IF NOT EXISTS "sale_link_proposals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "subject_type" varchar(16) NOT NULL,
  "subject_id" uuid NOT NULL,
  "sale_id" uuid REFERENCES "sales"("id") ON DELETE CASCADE,
  "form_id" uuid,
  "status" varchar(16) DEFAULT 'open' NOT NULL,
  "origin" varchar(16) DEFAULT 'live' NOT NULL,
  "method" varchar(16) DEFAULT 'none' NOT NULL,
  "band" varchar(8) DEFAULT 'none' NOT NULL,
  "confidence" numeric(4, 3),
  "best_lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "tie_break" jsonb,
  "group_ask" jsonb,
  "decided_lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_at" timestamp with time zone,
  "decision" varchar(24),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sale_link_proposals_subject_uq" ON "sale_link_proposals" ("organization_id", "subject_type", "subject_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sale_link_proposals_open_idx" ON "sale_link_proposals" ("organization_id", "status", "band");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sale_link_proposals_sale_idx" ON "sale_link_proposals" ("sale_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lead_merges" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "survivor_lead_id" uuid NOT NULL,
  "merged_lead_id" uuid NOT NULL,
  "status" varchar(16) DEFAULT 'done' NOT NULL,
  "reason" varchar(500),
  "moved" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "merged_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "undone_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "undone_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_merges_org_idx" ON "lead_merges" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_merges_merged_idx" ON "lead_merges" ("merged_lead_id");
--> statement-breakpoint
ALTER TABLE "sale_link_proposals" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sale_link_proposals" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "sale_link_proposals_org_isolation" ON "sale_link_proposals"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "lead_merges" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lead_merges" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "lead_merges_org_isolation" ON "lead_merges"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
