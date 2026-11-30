-- Custom dashboards: HTML pages members build on Claude / ChatGPT and run inside Leadhood,
-- with version history and a small per-dashboard key-value store. Additive.
CREATE TABLE IF NOT EXISTS "custom_dashboards" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(160) NOT NULL,
  "description" text,
  "html" text NOT NULL,
  "source" varchar(24) DEFAULT 'other' NOT NULL,
  "visible_to_roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "pinned" boolean DEFAULT false NOT NULL,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "custom_dashboards_org_idx" ON "custom_dashboards" ("organization_id");

CREATE TABLE IF NOT EXISTS "custom_dashboard_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dashboard_id" uuid NOT NULL REFERENCES "custom_dashboards"("id") ON DELETE CASCADE,
  "version" integer NOT NULL,
  "html" text NOT NULL,
  "note" varchar(255),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "custom_dashboard_versions_uidx"
  ON "custom_dashboard_versions" ("dashboard_id", "version");

CREATE TABLE IF NOT EXISTS "custom_dashboard_data" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "dashboard_id" uuid NOT NULL REFERENCES "custom_dashboards"("id") ON DELETE CASCADE,
  "collection" varchar(120) NOT NULL,
  "doc_id" varchar(200) NOT NULL,
  "data" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "custom_dashboard_data_uidx"
  ON "custom_dashboard_data" ("dashboard_id", "collection", "doc_id");
