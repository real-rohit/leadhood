-- §10bo: product media on our storage (R2) + time-based retention. Additive.
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "deactivated_at" timestamp with time zone;
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "media_purged_at" timestamp with time zone;
-- Already-inactive products get the full grace period from deploy, not from their old updated_at.
UPDATE "products" SET "deactivated_at" = now() WHERE "is_active" = false AND "deactivated_at" IS NULL;
CREATE TABLE IF NOT EXISTS "product_media_mirrors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE cascade,
  "source_url" text NOT NULL,
  "storage_key" text NOT NULL,
  "status" varchar(16) NOT NULL,
  "size_bytes" bigint,
  "attempts" integer DEFAULT 0 NOT NULL,
  "error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "product_media_mirrors_org_idx" ON "product_media_mirrors" ("organization_id");
CREATE UNIQUE INDEX IF NOT EXISTS "product_media_mirrors_product_source_uidx" ON "product_media_mirrors" ("product_id", "source_url");
