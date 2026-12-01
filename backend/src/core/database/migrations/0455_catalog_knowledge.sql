-- Catalog knowledge (chat brain v3, package D2; modules/products/catalog-knowledge). Additive only.
-- Per business: names it does not stock (and how to answer), what customers call things (aliases),
-- and which product kinds suit which use (fit rules). Every row has a standing (draft / approved /
-- rejected) and a source; only approved rows reach the AI. Every change is written to the audit log.
-- Row-level security is the second wall behind the org filter in every query (same pattern as 0453):
-- a session sees a row only when app.current_org_id (set per transaction by
-- CatalogKnowledgeRepository) is its org.
CREATE TABLE IF NOT EXISTS "catalog_knowledge_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "name_key" text NOT NULL,
  "what_it_is" text,
  "answer_mode" varchar(32) DEFAULT 'do_not_have' NOT NULL,
  "substitute_product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "substitute_description" text,
  "difference" text,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "source" varchar(16) DEFAULT 'person' NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "catalog_knowledge_entries_org_key_uidx"
  ON "catalog_knowledge_entries" ("organization_id", "name_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_knowledge_entries_org_status_idx"
  ON "catalog_knowledge_entries" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "catalog_knowledge_aliases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "alias" varchar(120) NOT NULL,
  "alias_key" text NOT NULL,
  "loose_key" text NOT NULL,
  "sound_key" text NOT NULL,
  "target_kind" varchar(16) NOT NULL,
  "target_product_id" uuid REFERENCES "products"("id") ON DELETE CASCADE,
  "target_variety_key" text,
  "target_variety_name" varchar(160),
  "target_category_id" uuid REFERENCES "product_categories"("id") ON DELETE CASCADE,
  "target_entry_id" uuid REFERENCES "catalog_knowledge_entries"("id") ON DELETE CASCADE,
  "form" varchar(16) DEFAULT 'spelling' NOT NULL,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "source" varchar(16) DEFAULT 'person' NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "note" text,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "catalog_knowledge_aliases_org_key_uidx"
  ON "catalog_knowledge_aliases" ("organization_id", "alias_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_knowledge_aliases_org_status_idx"
  ON "catalog_knowledge_aliases" ("organization_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_knowledge_aliases_entry_idx"
  ON "catalog_knowledge_aliases" ("target_entry_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "catalog_fit_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "product_kind" varchar(120) NOT NULL,
  "category_id" uuid REFERENCES "product_categories"("id") ON DELETE SET NULL,
  "use_case" varchar(120) NOT NULL,
  "verdict" varchar(16) DEFAULT 'suits' NOT NULL,
  "thickness_note" varchar(120),
  "notes" text,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "source" varchar(16) DEFAULT 'person' NOT NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "approved_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_fit_rules_org_status_idx"
  ON "catalog_fit_rules" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "catalog_knowledge_audit" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "item_kind" varchar(16) NOT NULL,
  "item_id" uuid NOT NULL,
  "action" varchar(24) NOT NULL,
  "actor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "via" varchar(10) DEFAULT 'web' NOT NULL,
  "before" jsonb,
  "after" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "catalog_knowledge_audit_item_idx"
  ON "catalog_knowledge_audit" ("organization_id", "item_kind", "item_id", "created_at");
--> statement-breakpoint
ALTER TABLE "catalog_knowledge_entries" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "catalog_knowledge_entries" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "catalog_knowledge_aliases" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "catalog_knowledge_aliases" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "catalog_fit_rules" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "catalog_fit_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "catalog_knowledge_audit" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "catalog_knowledge_audit" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "catalog_knowledge_entries_org_isolation" ON "catalog_knowledge_entries"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "catalog_knowledge_aliases_org_isolation" ON "catalog_knowledge_aliases"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "catalog_fit_rules_org_isolation" ON "catalog_fit_rules"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "catalog_knowledge_audit_org_isolation" ON "catalog_knowledge_audit"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
