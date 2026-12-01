CREATE TABLE IF NOT EXISTS "vastu_projects" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(160) NOT NULL,
  "flow" varchar(16) NOT NULL,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "state" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "plan_image_key" varchar(512),
  "floor_image_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "thumbnail_key" varchar(512),
  "lat" double precision,
  "lng" double precision,
  "version" integer DEFAULT 1 NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vastu_projects_org_list_idx" ON "vastu_projects" ("organization_id", "deleted_at", "updated_at" DESC);
