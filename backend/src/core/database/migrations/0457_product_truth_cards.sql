-- Product truth cards (discovery engine v2, package D1; modules/products/truth-card). Additive only.
-- Row-level security is the second wall behind the org filter in every query: a session sees a
-- row only when app.current_org_id (set per transaction by TruthCardRepository) is its org. FORCE
-- applies the policy to the table owner too. A superuser role bypasses RLS in Postgres.
CREATE TABLE IF NOT EXISTS "product_attribute_defs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "category_id" uuid REFERENCES "product_categories"("id") ON DELETE CASCADE,
  "key" varchar(60) NOT NULL,
  "label" varchar(120) NOT NULL,
  "type" varchar(20) NOT NULL,
  "allowed_values" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "synonyms" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "unit" varchar(20),
  "group_key" varchar(20) DEFAULT 'spec' NOT NULL,
  "fill" varchar(20) DEFAULT 'person' NOT NULL,
  "feed_key" varchar(80),
  "feed_parse" varchar(20),
  "vision_hint" text,
  "use_as_filter" boolean DEFAULT false NOT NULL,
  "use_in_search_text" boolean DEFAULT true NOT NULL,
  "use_in_index" boolean DEFAULT false NOT NULL,
  "sort_order" integer DEFAULT 0 NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "preset" varchar(30),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_attribute_defs_org_idx" ON "product_attribute_defs" ("organization_id", "sort_order");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_attribute_defs_org_cat_key_uq" ON "product_attribute_defs" ("organization_id", coalesce("category_id", '00000000-0000-0000-0000-000000000000'::uuid), "key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_truth_cards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "status" varchar(20) DEFAULT 'empty' NOT NULL,
  "photo_kinds" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "facets" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "measures" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "price_amount" numeric(12, 2),
  "price_on_request" boolean DEFAULT false NOT NULL,
  "in_stock" boolean,
  "stock_qty" numeric(12, 2),
  "index_line" text,
  "feed_filled_at" timestamp with time zone,
  "vision_read_at" timestamp with time zone,
  "vision_model" varchar(60),
  "vision_cost_usd" numeric(10, 5),
  "photos_read" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_truth_cards_product_uq" ON "product_truth_cards" ("product_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_truth_cards_org_idx" ON "product_truth_cards" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_truth_cards_facets_gin" ON "product_truth_cards" USING gin ("facets");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_truth_cards_price_idx" ON "product_truth_cards" ("organization_id", "price_amount");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_truth_values" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "product_id" uuid NOT NULL REFERENCES "products"("id") ON DELETE CASCADE,
  "attr_key" varchar(60) NOT NULL,
  "value" jsonb,
  "standing" varchar(20) NOT NULL,
  "confidence" real DEFAULT 1 NOT NULL,
  "source_detail" varchar(80),
  "ai_value" jsonb,
  "ai_confidence" real,
  "suggested_value" jsonb,
  "suggested_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "suggestion_note" text,
  "review_status" varchar(20) DEFAULT 'none' NOT NULL,
  "review_reason" varchar(30),
  "set_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "set_at" timestamp with time zone DEFAULT now() NOT NULL,
  "confirmed_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "confirmed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "product_truth_values_product_key_uq" ON "product_truth_values" ("product_id", "attr_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_truth_values_review_idx" ON "product_truth_values" ("organization_id", "review_status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_truth_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "status" varchar(20) DEFAULT 'queued' NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "scope" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "model" varchar(60),
  "total" integer DEFAULT 0 NOT NULL,
  "processed" integer DEFAULT 0 NOT NULL,
  "failed" integer DEFAULT 0 NOT NULL,
  "pending" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "estimated_usd" numeric(10, 4),
  "spent_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
  "budget_usd" numeric(10, 4) NOT NULL,
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "pause_reason" varchar(40),
  "error" text,
  "started_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "started_via" varchar(10) DEFAULT 'web' NOT NULL,
  "heartbeat_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_truth_jobs_org_idx" ON "product_truth_jobs" ("organization_id", "created_at");
--> statement-breakpoint
ALTER TABLE "product_attribute_defs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_attribute_defs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "product_attribute_defs_org_isolation" ON "product_attribute_defs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "product_truth_cards" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_truth_cards" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "product_truth_cards_org_isolation" ON "product_truth_cards"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "product_truth_values" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_truth_values" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "product_truth_values_org_isolation" ON "product_truth_values"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "product_truth_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_truth_jobs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "product_truth_jobs_org_isolation" ON "product_truth_jobs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
