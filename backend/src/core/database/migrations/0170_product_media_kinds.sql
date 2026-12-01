-- Photo types on product media (product photos vs application / on-model / room-setting…).
-- kind = 'product' keeps today's meaning: the URL is also in products.images/videos and drives embeddings.
ALTER TABLE "product_media" ADD COLUMN IF NOT EXISTS "kind" varchar(40) DEFAULT 'product' NOT NULL;--> statement-breakpoint
ALTER TABLE "product_media" ADD COLUMN IF NOT EXISTS "tags" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "product_media" ADD COLUMN IF NOT EXISTS "caption" text;--> statement-breakpoint
ALTER TABLE "product_media" ADD COLUMN IF NOT EXISTS "ai_generated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "product_media" ADD COLUMN IF NOT EXISTS "position" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_media_product_kind_idx" ON "product_media" ("product_id","kind");
