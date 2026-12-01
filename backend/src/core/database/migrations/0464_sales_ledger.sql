-- Sales ledger (package S1, modules/sales). Additive only: no old table changes or drops.
-- One row per sale; unique per source record (org, source, source_id) so nothing counts twice.
-- Row-level security is the second wall behind the org filter in every query: a session sees a row
-- only when app.current_org_id (set per transaction by sales-db.util withOrg) is its org. FORCE applies
-- the policy to the table owner too. A superuser role bypasses RLS in Postgres.
CREATE TABLE IF NOT EXISTS "sales" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "customer_id" uuid REFERENCES "customers"("id") ON DELETE SET NULL,
  "link_state" varchar(16) DEFAULT 'unlinked' NOT NULL,
  "sale_date" date NOT NULL,
  "value" numeric(16, 2),
  "currency" varchar(8) DEFAULT 'INR' NOT NULL,
  "value_standing" varchar(16) DEFAULT 'missing' NOT NULL,
  "paid_amount" numeric(16, 2) DEFAULT '0' NOT NULL,
  "items" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "product_family" varchar(160),
  "salesperson_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "salesperson_name" varchar(255),
  "status" varchar(16) DEFAULT 'booked' NOT NULL,
  "source" varchar(16) NOT NULL,
  "source_id" varchar(160) NOT NULL,
  "customer_name" varchar(255),
  "customer_phone" varchar(50),
  "city" varchar(120),
  "notes" text,
  "win_state" varchar(16) DEFAULT 'none' NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "cancelled_at" timestamp with time zone,
  CONSTRAINT "sales_source_chk" CHECK ("source" IN ('form_entry', 'proforma', 'trade_deal', 'manual', 'import')),
  CONSTRAINT "sales_status_chk" CHECK ("status" IN ('booked', 'dispatched', 'paid', 'cancelled')),
  CONSTRAINT "sales_standing_chk" CHECK ("value_standing" IN ('exact', 'estimated', 'missing')),
  CONSTRAINT "sales_link_chk" CHECK ("link_state" IN ('linked', 'unlinked'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sales_org_source_uq" ON "sales" ("organization_id", "source", "source_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_org_date_idx" ON "sales" ("organization_id", "sale_date");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_lead_idx" ON "sales" ("lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_customer_idx" ON "sales" ("customer_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sales_org_unlinked_idx" ON "sales" ("organization_id", "sale_date") WHERE "link_state" = 'unlinked';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sale_form_mappings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "form_id" uuid NOT NULL REFERENCES "ops_forms"("id") ON DELETE CASCADE,
  "records_sale" boolean DEFAULT false NOT NULL,
  "mapping" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "sale_form_mappings_org_form_uq" ON "sale_form_mappings" ("organization_id", "form_id");
--> statement-breakpoint
ALTER TABLE "sales" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sales" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "sales_org_isolation" ON "sales"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "sale_form_mappings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sale_form_mappings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "sale_form_mappings_org_isolation" ON "sale_form_mappings"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
