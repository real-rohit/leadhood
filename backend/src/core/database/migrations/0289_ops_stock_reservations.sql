-- Stock held for a record (an order) until it is dispatched or cancelled. Additive only.
CREATE TABLE IF NOT EXISTS "ops_stock_reservations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "item_id" uuid NOT NULL REFERENCES "ops_stock_items"("id"),
  "record_submission_id" uuid NOT NULL REFERENCES "ops_form_submissions"("id"),
  "qty" numeric(14, 3) NOT NULL,
  "status" varchar(16) DEFAULT 'reserved' NOT NULL,
  "note" text,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "released_at" timestamp with time zone,
  "release_reason" varchar(32)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_stock_reservations_item_idx" ON "ops_stock_reservations" ("organization_id", "item_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ops_stock_reservations_record_idx" ON "ops_stock_reservations" ("record_submission_id");
