CREATE TABLE IF NOT EXISTS "product_embeddings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"kind" varchar(32) DEFAULT 'image' NOT NULL,
	"image_url" text,
	"embedding" vector(3072),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "videos" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "source" varchar(32) DEFAULT 'local' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "external_id" varchar(128);--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "embed_status" varchar(32) DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "embed_error" text;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "product_embeddings" ADD CONSTRAINT "product_embeddings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_embeddings_org_idx" ON "product_embeddings" USING btree ("organization_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_embeddings_product_idx" ON "product_embeddings" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_embeddings_product_kind_uidx" ON "product_embeddings" USING btree ("product_id","kind");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "products_source_idx" ON "products" USING btree ("source");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "products_embed_status_idx" ON "products" USING btree ("embed_status");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "products_org_external_id_uidx" ON "products" USING btree ("organization_id","external_id");
