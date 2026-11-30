-- Chat brain v3, package P3: the policy store (docs/ai/continuous-learning-memory-architecture-2026-11.md §2.6).
-- Governed limits the reply gate enforces in code: price floor, discount limit, concession schedule, promises not
-- allowed, data not to share, hand-over conditions. Additive only; pricing_rules and negotiation_rules are not
-- touched (the read path falls back to them until the owner saves or imports).

CREATE TABLE IF NOT EXISTS "policies" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(32) NOT NULL,
  "product_id" uuid REFERENCES "products"("id") ON DELETE CASCADE,
  "product_family" varchar(255),
  "customer_type" varchar(255),
  "active_version_id" uuid,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "policies_kind_chk" CHECK ("kind" IN ('price_floor', 'discount_limit', 'concession_schedule', 'promises_not_allowed', 'data_not_shared', 'handover_conditions'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "policies_org_kind_idx" ON "policies" ("organization_id", "kind");
--> statement-breakpoint
-- One row per org + kind + scope (null scope parts count as equal).
CREATE UNIQUE INDEX IF NOT EXISTS "policies_scope_uq" ON "policies" ("organization_id", "kind", coalesce("product_id"::text, ''), coalesce("product_family", ''), coalesce("customer_type", ''));
--> statement-breakpoint

CREATE TABLE IF NOT EXISTS "policy_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "policy_id" uuid NOT NULL REFERENCES "policies"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "value" jsonb NOT NULL,
  "note" text,
  "author_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "author_kind" varchar(16) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "policy_versions_policy_version_uq" ON "policy_versions" ("policy_id", "version");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "policy_versions_org_created_idx" ON "policy_versions" ("organization_id", "created_at");
--> statement-breakpoint

-- Versions are history: an UPDATE is refused (a change is a new version). DELETE stays possible only through
-- the org / policy cascade.
CREATE OR REPLACE FUNCTION policy_versions_no_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'policy_versions rows are never edited; write a new version';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS "policy_versions_no_update" ON "policy_versions";
--> statement-breakpoint
CREATE TRIGGER "policy_versions_no_update" BEFORE UPDATE ON "policy_versions" FOR EACH ROW EXECUTE FUNCTION policy_versions_no_update();
