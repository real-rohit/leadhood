CREATE TABLE IF NOT EXISTS "ops_stock_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "name" varchar(160) NOT NULL,
  "unit" varchar(32) DEFAULT 'kg' NOT NULL,
  "on_hand" numeric(14, 3) DEFAULT '0' NOT NULL,
  "avg_rate" numeric(14, 2) DEFAULT '0' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ops_stock_items_org_name" ON "ops_stock_items" ("organization_id", "name");
CREATE INDEX IF NOT EXISTS "ops_stock_items_org_idx" ON "ops_stock_items" ("organization_id");

CREATE TABLE IF NOT EXISTS "ops_stock_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "form_id" uuid NOT NULL REFERENCES "ops_forms"("id"),
  "field_key" varchar(120) NOT NULL,
  "item_id" uuid NOT NULL REFERENCES "ops_stock_items"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ops_stock_links_form_field" ON "ops_stock_links" ("form_id", "field_key");
CREATE INDEX IF NOT EXISTS "ops_stock_links_org_idx" ON "ops_stock_links" ("organization_id");

CREATE TABLE IF NOT EXISTS "ops_stock_moves" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "item_id" uuid NOT NULL REFERENCES "ops_stock_items"("id"),
  "direction" varchar(8) NOT NULL,
  "qty" numeric(14, 3) NOT NULL,
  "rate" numeric(14, 2) DEFAULT '0' NOT NULL,
  "amount" numeric(14, 2) DEFAULT '0' NOT NULL,
  "form_id" uuid REFERENCES "ops_forms"("id"),
  "submission_id" uuid REFERENCES "ops_form_submissions"("id"),
  "note" varchar(240),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "ops_stock_moves_item_idx" ON "ops_stock_moves" ("item_id");
CREATE INDEX IF NOT EXISTS "ops_stock_moves_submission_idx" ON "ops_stock_moves" ("submission_id");
CREATE INDEX IF NOT EXISTS "ops_stock_moves_org_idx" ON "ops_stock_moves" ("organization_id");
