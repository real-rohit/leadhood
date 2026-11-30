-- 0385: GST tax invoices for Leadhood's own plan, custom-plan and AI top-up payments (Razorpay).
CREATE TABLE IF NOT EXISTS billing_invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  number varchar(32) NOT NULL,
  financial_year varchar(7) NOT NULL,
  seq integer NOT NULL,
  kind varchar(12) NOT NULL,
  razorpay_payment_id varchar(64) NOT NULL,
  description text NOT NULL,
  sac varchar(8) NOT NULL,
  taxable_paise integer NOT NULL,
  cgst_paise integer NOT NULL DEFAULT 0,
  sgst_paise integer NOT NULL DEFAULT 0,
  igst_paise integer NOT NULL DEFAULT 0,
  total_paise integer NOT NULL,
  seller jsonb NOT NULL,
  buyer jsonb NOT NULL,
  pdf_key text,
  email_to text,
  emailed_at timestamptz,
  whatsapp_sent_at timestamptz,
  issued_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_payment_uq ON billing_invoices (razorpay_payment_id);
CREATE UNIQUE INDEX IF NOT EXISTS billing_invoices_number_uq ON billing_invoices (number);
CREATE INDEX IF NOT EXISTS billing_invoices_org_idx ON billing_invoices (organization_id, issued_at DESC);
