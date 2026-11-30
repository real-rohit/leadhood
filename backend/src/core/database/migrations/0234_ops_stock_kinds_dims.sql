ALTER TABLE "ops_stock_moves" ADD COLUMN IF NOT EXISTS "kind" varchar(16);
--> statement-breakpoint
ALTER TABLE "ops_stock_moves" ADD COLUMN IF NOT EXISTS "reason" varchar(80);
--> statement-breakpoint
ALTER TABLE "ops_stock_moves" ADD COLUMN IF NOT EXISTS "vendor_name" varchar(160);
--> statement-breakpoint
ALTER TABLE "ops_stock_moves" ADD COLUMN IF NOT EXISTS "bill_no" varchar(80);
--> statement-breakpoint
ALTER TABLE "ops_stock_moves" ADD COLUMN IF NOT EXISTS "dimensions" jsonb DEFAULT '{}'::jsonb NOT NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_stock_moves_dims_gin" ON "ops_stock_moves" USING gin ("dimensions");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_stock_moves_org_created_idx" ON "ops_stock_moves" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_cost_keys" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "form_id" uuid NOT NULL REFERENCES "ops_forms"("id") ON DELETE CASCADE,
  "field_key" varchar(120) NOT NULL,
  "label" varchar(60) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_cost_keys_form_field" ON "ops_cost_keys" ("form_id", "field_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_cost_keys_org_idx" ON "ops_cost_keys" ("organization_id");
--> statement-breakpoint
UPDATE "ops_stock_moves" SET "kind" = CASE
  WHEN "note" LIKE 'imp:%' THEN 'import'
  WHEN "note" LIKE 'Manual in:%' THEN 'manual_in'
  WHEN "note" LIKE 'Manual out:%' THEN 'manual_out'
  WHEN "note" LIKE 'Count %' THEN 'count'
  WHEN "note" LIKE 'edit:%' THEN 'edit'
  WHEN "direction" = 'out' AND "submission_id" IS NOT NULL THEN 'use'
  WHEN "direction" = 'in' THEN 'purchase'
  ELSE 'manual_out' END
WHERE "kind" IS NULL;
