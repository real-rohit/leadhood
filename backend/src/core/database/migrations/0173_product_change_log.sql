-- Who changed what on a product (edits, deletes / restores, photos), shown on the product page.
CREATE TABLE IF NOT EXISTS "product_change_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "user_id" uuid,
  "via" varchar(16) DEFAULT 'web' NOT NULL,
  "action" varchar(40) NOT NULL,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_change_log_product_idx" ON "product_change_log" ("product_id","created_at");
