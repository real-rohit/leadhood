-- Catalogue analytics: tracked share links (one per send) and one row per catalogue visit. Additive.
CREATE TABLE IF NOT EXISTS "catalog_share_links" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "catalog_id" uuid NOT NULL REFERENCES "catalogs"("id") ON DELETE CASCADE,
  "token" varchar(24) NOT NULL,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "conversation_id" uuid,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "source" varchar(16) DEFAULT 'inbox' NOT NULL,
  "open_count" integer DEFAULT 0 NOT NULL,
  "first_opened_at" timestamptz,
  "last_opened_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "catalog_share_links_token_idx" ON "catalog_share_links" ("token");
CREATE INDEX IF NOT EXISTS "catalog_share_links_catalog_idx" ON "catalog_share_links" ("catalog_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "catalog_share_links_lead_idx" ON "catalog_share_links" ("lead_id");

CREATE TABLE IF NOT EXISTS "catalog_sessions" (
  "id" uuid PRIMARY KEY NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "catalog_id" uuid NOT NULL REFERENCES "catalogs"("id") ON DELETE CASCADE,
  "share_link_id" uuid REFERENCES "catalog_share_links"("id") ON DELETE SET NULL,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "lead_activity_id" uuid,
  "visitor_id" varchar(40) NOT NULL,
  "device" varchar(16),
  "referrer" varchar(200),
  "active_ms" integer DEFAULT 0 NOT NULL,
  "products" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "searches" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "categories" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "actions" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "started_at" timestamptz DEFAULT now() NOT NULL,
  "last_seen_at" timestamptz DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "catalog_sessions_catalog_idx" ON "catalog_sessions" ("catalog_id", "started_at" DESC);
CREATE INDEX IF NOT EXISTS "catalog_sessions_lead_idx" ON "catalog_sessions" ("lead_id", "started_at" DESC);
CREATE INDEX IF NOT EXISTS "catalog_sessions_org_idx" ON "catalog_sessions" ("organization_id", "started_at" DESC);
