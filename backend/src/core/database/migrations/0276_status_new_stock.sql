-- Status planner: new stock first (auto video for products added in the last 48 h, posted next). Additive.
ALTER TABLE "whatsapp_status_plans" ADD COLUMN IF NOT EXISTS "auto_new_stock" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_plans" ADD COLUMN IF NOT EXISTS "new_stock_category_ids" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "whatsapp_status_plans" ADD COLUMN IF NOT EXISTS "new_stock_caption" varchar(255);
