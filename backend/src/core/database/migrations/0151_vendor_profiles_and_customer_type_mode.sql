-- Vendor / supplier handling (docs/future-plans/vendor-segment-audit-2026-10-12.md).
-- Safe to run on boot: one catalog-only ADD COLUMN on a tiny table, two new empty tables, indexes with
-- IF NOT EXISTS. pg_trgm and vector are already installed (products search uses both).
-- 1. A customer type gets a MODE: sell (default, today's behaviour), collect (procurement interview:
--    the AI never pitches, records what the contact sells) or ignore (AI pauses silently).
ALTER TABLE "segment_playbooks" ADD COLUMN IF NOT EXISTS "mode" varchar(16) DEFAULT 'sell' NOT NULL;
--> statement-breakpoint
-- 2. Vendor profiles: one per lead whose customer type runs in collect mode.
CREATE TABLE IF NOT EXISTS "vendor_profiles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE cascade,
  "company" varchar(255),
  "contact_name" varchar(255),
  "city" varchar(255),
  "state" varchar(255),
  "country" varchar(100),
  "phone" varchar(50),
  "website" text,
  "vendor_kind" varchar(16) DEFAULT 'goods' NOT NULL,
  "notes" text,
  "media_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "last_contact_at" timestamp with time zone,
  "verified_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "verified_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vendor_profiles_org_lead_uidx" ON "vendor_profiles" ("organization_id", "lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_profiles_org_kind_idx" ON "vendor_profiles" ("organization_id", "vendor_kind");
--> statement-breakpoint
-- 3. What each vendor sells. Searched with the same hybrid engine as products: full-text
--    (search_vector), pg_trgm fuzzy name match (raw_name) and the catalog's text embedding (embedding).
CREATE TABLE IF NOT EXISTS "vendor_offerings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "vendor_id" uuid NOT NULL REFERENCES "vendor_profiles"("id") ON DELETE cascade,
  "raw_name" text NOT NULL,
  "normalized_key" text NOT NULL,
  "catalog_product_id" uuid REFERENCES "products"("id") ON DELETE set null,
  "catalog_match_score" real,
  "variety_key" text,
  "category_id" uuid REFERENCES "product_categories"("id") ON DELETE set null,
  "category_label" varchar(120),
  "grade" varchar(64),
  "sizes" text,
  "thickness" varchar(128),
  "quantity" text,
  "rate" numeric(14, 2),
  "rate_unit" varchar(32),
  "currency" varchar(8),
  "notes" text,
  "source_message_id" uuid,
  "media_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "confidence" real,
  "status" varchar(16) DEFAULT 'ai_draft' NOT NULL,
  "embedding" vector(3072),
  "embedded_at" timestamp with time zone,
  "reviewed_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "search_vector" tsvector GENERATED ALWAYS AS (
    to_tsvector('english', coalesce("raw_name", '') || ' ' || coalesce("notes", '') || ' ' || coalesce("category_label", ''))
  ) STORED
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vendor_offerings_vendor_key_uidx" ON "vendor_offerings" ("vendor_id", "normalized_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_offerings_org_key_idx" ON "vendor_offerings" ("organization_id", "normalized_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_offerings_org_variety_idx" ON "vendor_offerings" ("organization_id", "variety_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_offerings_org_status_idx" ON "vendor_offerings" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_offerings_search_vector_gin_idx" ON "vendor_offerings" USING GIN ("search_vector");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_offerings_raw_name_trgm_idx" ON "vendor_offerings" USING GIN ("raw_name" gin_trgm_ops);
