CREATE TABLE IF NOT EXISTS "ops_units" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id"),
  "code" varchar(32) NOT NULL,
  "label" varchar(32) NOT NULL,
  "family" varchar(16) DEFAULT 'other' NOT NULL,
  "factor" numeric(14, 6) DEFAULT '1' NOT NULL,
  "aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "ops_units_org_code" ON "ops_units" ("organization_id", "code");
CREATE INDEX IF NOT EXISTS "ops_units_org_idx" ON "ops_units" ("organization_id");
