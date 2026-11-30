-- Capture recipes: other directory sites the Leadhood Capture extension reads without code, per organization. Additive.
CREATE TABLE IF NOT EXISTS "capture_sources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "key" varchar(40) NOT NULL,
  "label" varchar(60) NOT NULL,
  "status" varchar(8) DEFAULT 'active' NOT NULL,
  "recipe" jsonb NOT NULL,
  "recipe_version" integer DEFAULT 1 NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "capture_sources_org_key_uidx" ON "capture_sources" ("organization_id", "key");
