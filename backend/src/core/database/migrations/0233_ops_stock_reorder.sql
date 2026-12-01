ALTER TABLE "ops_stock_items" ADD COLUMN IF NOT EXISTS "reorder_level" numeric(14, 3);
--> statement-breakpoint
ALTER TABLE "ops_stock_items" ADD COLUMN IF NOT EXISTS "low_alert_at" timestamp with time zone;
