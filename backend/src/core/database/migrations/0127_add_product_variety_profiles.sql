-- product-discovery #5/#6: one AI-written (owner-editable) profile per stone variety, shared by all its
-- lots. Lives outside products.metadata because catalog sync replaces metadata on every run. Additive.
-- variety_key = lower-case alphanumerics of the name before " (" — same as product-share.util.ts varietyKey().
ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "variety_key" text
  GENERATED ALWAYS AS (regexp_replace(lower(split_part("name", ' (', 1)), '[^a-z0-9]+', '', 'g')) STORED;
CREATE INDEX IF NOT EXISTS "products_org_variety_key_idx" ON "products" ("organization_id", "variety_key");

CREATE TABLE IF NOT EXISTS "product_variety_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "variety_key" text NOT NULL,
  "variety_name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "tags" jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- 'ai' = generated; 'edited' = changed by a person (never overwritten automatically)
  "source" varchar(16) NOT NULL DEFAULT 'ai',
  "source_product_id" uuid,
  "source_image_url" text,
  "model" varchar(64),
  "generated_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "product_variety_profiles_org_key_uidx"
  ON "product_variety_profiles" ("organization_id", "variety_key");
