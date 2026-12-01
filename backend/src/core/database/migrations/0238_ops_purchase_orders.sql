CREATE TABLE IF NOT EXISTS "ops_purchase_orders" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "number" varchar(32) NOT NULL,
  "vendor_name" varchar(160) NOT NULL,
  "vendor_phone" varchar(32),
  "status" varchar(20) DEFAULT 'draft' NOT NULL,
  "location_id" uuid REFERENCES "ops_stock_locations"("id") ON DELETE SET NULL,
  "note" varchar(500),
  "expected_on" date,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_purchase_orders_org_number" ON "ops_purchase_orders" ("organization_id", "number");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_purchase_order_lines" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "order_id" uuid NOT NULL REFERENCES "ops_purchase_orders"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "ops_stock_items"("id") ON DELETE CASCADE,
  "qty" numeric(14, 3) NOT NULL,
  "rate" numeric(14, 2) DEFAULT '0' NOT NULL,
  "received_qty" numeric(14, 3) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_purchase_order_lines_order" ON "ops_purchase_order_lines" ("order_id");
--> statement-breakpoint
ALTER TABLE "ops_stock_items" ADD COLUMN IF NOT EXISTS "lead_days" integer;
