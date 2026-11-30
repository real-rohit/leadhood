CREATE TABLE IF NOT EXISTS "ops_stock_locations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "is_default" boolean DEFAULT false NOT NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_stock_locations_org_name" ON "ops_stock_locations" ("organization_id", "name");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_stock_balances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "ops_stock_items"("id") ON DELETE CASCADE,
  "location_id" uuid NOT NULL REFERENCES "ops_stock_locations"("id") ON DELETE CASCADE,
  "on_hand" numeric(14, 3) DEFAULT '0' NOT NULL,
  "reorder_level" numeric(14, 3),
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ops_stock_balances_item_loc" ON "ops_stock_balances" ("item_id", "location_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ops_stock_lots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "item_id" uuid NOT NULL REFERENCES "ops_stock_items"("id") ON DELETE CASCADE,
  "location_id" uuid REFERENCES "ops_stock_locations"("id") ON DELETE SET NULL,
  "code" varchar(80) NOT NULL,
  "qty_in" numeric(14, 3) NOT NULL,
  "on_hand" numeric(14, 3) NOT NULL,
  "rate" numeric(14, 2) DEFAULT '0' NOT NULL,
  "vendor_name" varchar(160),
  "bill_no" varchar(80),
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_stock_lots_item_open" ON "ops_stock_lots" ("item_id", "received_at") WHERE "closed_at" IS NULL;
--> statement-breakpoint
ALTER TABLE "ops_stock_items" ADD COLUMN IF NOT EXISTS "track_lots" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "ops_stock_moves" ADD COLUMN IF NOT EXISTS "lot_id" uuid REFERENCES "ops_stock_lots"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "ops_stock_moves" ADD COLUMN IF NOT EXISTS "location_id" uuid REFERENCES "ops_stock_locations"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "ops_stock_links" ADD COLUMN IF NOT EXISTS "location_id" uuid REFERENCES "ops_stock_locations"("id") ON DELETE SET NULL;
--> statement-breakpoint
INSERT INTO "ops_stock_locations" ("organization_id", "name", "is_default")
SELECT DISTINCT "organization_id", 'Main', true FROM "ops_stock_items"
ON CONFLICT ("organization_id", "name") DO NOTHING;
--> statement-breakpoint
INSERT INTO "ops_stock_balances" ("organization_id", "item_id", "location_id", "on_hand")
SELECT i."organization_id", i."id", l."id", i."on_hand"
FROM "ops_stock_items" i
JOIN "ops_stock_locations" l ON l."organization_id" = i."organization_id" AND l."is_default"
ON CONFLICT ("item_id", "location_id") DO NOTHING;
--> statement-breakpoint
UPDATE "ops_stock_moves" m SET "location_id" = l."id"
FROM "ops_stock_locations" l
WHERE l."organization_id" = m."organization_id" AND l."is_default" AND m."location_id" IS NULL;
