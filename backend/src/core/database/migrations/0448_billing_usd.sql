-- 0448: US dollar billing for workspaces outside India. Existing rows are rupee payments.
ALTER TABLE ai_credit_topups ADD COLUMN IF NOT EXISTS currency varchar(3) NOT NULL DEFAULT 'INR';
--> statement-breakpoint
ALTER TABLE billing_invoices ADD COLUMN IF NOT EXISTS currency varchar(3) NOT NULL DEFAULT 'INR';
