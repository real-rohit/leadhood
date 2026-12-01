-- Proforma invoices + packing lists from leads. Generic: each org sets its own seller profile,
-- templates (columns, units, tax mode, terms) and HSN rates. All additive.
CREATE TABLE IF NOT EXISTS "org_document_settings" (
  "organization_id" uuid PRIMARY KEY REFERENCES "organizations"("id") ON DELETE CASCADE,
  "value" jsonb NOT NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "document_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(32) NOT NULL DEFAULT 'proforma',
  "name" varchar(120) NOT NULL,
  "is_default" boolean NOT NULL DEFAULT false,
  "is_active" boolean NOT NULL DEFAULT true,
  "config" jsonb NOT NULL,
  "version" integer NOT NULL DEFAULT 1,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "document_templates_org_idx" ON "document_templates" ("organization_id", "kind");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "document_number_series" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "series_key" varchar(120) NOT NULL,
  "period" varchar(16) NOT NULL,
  "last_number" integer NOT NULL DEFAULT 0,
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY ("organization_id", "series_key", "period")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proforma_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "template_id" uuid REFERENCES "document_templates"("id") ON DELETE SET NULL,
  "kind" varchar(32) NOT NULL DEFAULT 'proforma',
  "source_proforma_id" uuid,
  "number" varchar(80),
  "status" varchar(32) NOT NULL DEFAULT 'draft',
  "version" integer NOT NULL DEFAULT 1,
  "parent_id" uuid,
  "currency" varchar(8) NOT NULL DEFAULT 'INR',
  "issue_date" date,
  "valid_until" date,
  "data" jsonb NOT NULL,
  "totals" jsonb,
  "grand_total" numeric(16,2) NOT NULL DEFAULT 0,
  "received_total" numeric(16,2) NOT NULL DEFAULT 0,
  "snapshot" jsonb,
  "pdf_key" text,
  "public_token" varchar(64),
  "approval_reasons" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "approved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamptz,
  "sent_at" timestamptz,
  "viewed_at" timestamptz,
  "accepted_at" timestamptz,
  "accepted_via" varchar(32),
  "accepted_by_name" varchar(255),
  "po_key" text,
  "status_note" text,
  "chain_submission_id" uuid,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proforma_invoices_org_idx" ON "proforma_invoices" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proforma_invoices_lead_idx" ON "proforma_invoices" ("lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proforma_invoices_status_idx" ON "proforma_invoices" ("organization_id", "status");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "proforma_invoices_public_token_idx" ON "proforma_invoices" ("public_token");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "proforma_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "proforma_id" uuid NOT NULL REFERENCES "proforma_invoices"("id") ON DELETE CASCADE,
  "amount" numeric(16,2) NOT NULL,
  "received_on" date NOT NULL,
  "mode" varchar(32) NOT NULL DEFAULT 'bank',
  "reference" varchar(255),
  "note" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "deleted_at" timestamptz
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "proforma_payments_pi_idx" ON "proforma_payments" ("proforma_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hsn_master" (
  "code" varchar(8) PRIMARY KEY,
  "description" text NOT NULL,
  "kind" varchar(8) NOT NULL DEFAULT 'hsn',
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hsn_master_description_trgm_idx" ON "hsn_master" USING gin ("description" gin_trgm_ops);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "org_hsn_rates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "code" varchar(8) NOT NULL,
  "description" text,
  "tax_rate_pct" numeric(5,2) NOT NULL,
  "effective_from" date NOT NULL,
  "note" text,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "org_hsn_rates_unique" ON "org_hsn_rates" ("organization_id", "code", "effective_from");
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "hsn_code" varchar(8);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "tax_rate_pct" numeric(5,2);
--> statement-breakpoint
ALTER TABLE "product_categories" ADD COLUMN IF NOT EXISTS "hsn_code" varchar(8);
--> statement-breakpoint
ALTER TABLE "product_categories" ADD COLUMN IF NOT EXISTS "tax_rate_pct" numeric(5,2);
