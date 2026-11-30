-- Platform Control: Super Admin templates for any configurable area, pushes to tenants, and the
-- tenant-visible log of what Leadhood did inside an organization. Additive only.
CREATE TABLE IF NOT EXISTS "platform_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "area" varchar(64) NOT NULL,
  "name" varchar(160) NOT NULL,
  "description" text,
  "current_version" integer DEFAULT 1 NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "platform_templates_area_idx" ON "platform_templates" USING btree ("area");

CREATE TABLE IF NOT EXISTS "platform_template_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "template_id" uuid NOT NULL REFERENCES "platform_templates"("id") ON DELETE cascade,
  "version" integer NOT NULL,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "note" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "platform_template_versions_tpl_ver_uq" ON "platform_template_versions" USING btree ("template_id","version");

CREATE TABLE IF NOT EXISTS "platform_template_assignments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "template_id" uuid NOT NULL REFERENCES "platform_templates"("id") ON DELETE cascade,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "mode" varchar(12) DEFAULT 'copy' NOT NULL,
  "version" integer NOT NULL,
  "target_id" varchar(120),
  "applied_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "overrides" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "error" text,
  "applied_by" uuid REFERENCES "users"("id") ON DELETE set null,
  "last_applied_at" timestamp with time zone DEFAULT now() NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "platform_template_assignments_tpl_org_uq" ON "platform_template_assignments" USING btree ("template_id","organization_id");
CREATE INDEX IF NOT EXISTS "platform_template_assignments_org_idx" ON "platform_template_assignments" USING btree ("organization_id");

CREATE TABLE IF NOT EXISTS "platform_access_log" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "actor_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "channel" varchar(16) NOT NULL,
  "action" varchar(200) NOT NULL,
  "summary" text,
  "success" integer DEFAULT 1 NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "platform_access_log_org_created_idx" ON "platform_access_log" USING btree ("organization_id","created_at");
