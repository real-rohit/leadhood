-- Widget Studio: custom widgets (small sandboxed HTML cards made with AI) and their versions.
CREATE TABLE IF NOT EXISTS "custom_widgets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "name" varchar(80) NOT NULL,
  "description" text,
  "icon" varchar(40),
  "color" varchar(24) DEFAULT 'navy' NOT NULL,
  "html" text NOT NULL,
  "sizes" jsonb DEFAULT '["small","medium"]'::jsonb NOT NULL,
  "default_size" varchar(12) DEFAULT 'small' NOT NULL,
  "tools" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "prompt" text,
  "status" varchar(12) DEFAULT 'draft' NOT NULL,
  "visible_to_roles" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "visible_to_user_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "source_dashboard_id" uuid REFERENCES "custom_dashboards"("id") ON DELETE set null,
  "source_key" varchar(80),
  "version" integer DEFAULT 1 NOT NULL,
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "updated_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "custom_widgets_org_idx" ON "custom_widgets" USING btree ("organization_id");
CREATE INDEX IF NOT EXISTS "custom_widgets_source_idx" ON "custom_widgets" USING btree ("source_dashboard_id");
CREATE TABLE IF NOT EXISTS "custom_widget_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "widget_id" uuid NOT NULL REFERENCES "custom_widgets"("id") ON DELETE cascade,
  "version" integer NOT NULL,
  "html" text NOT NULL,
  "sizes" jsonb,
  "tools" jsonb,
  "prompt" text,
  "note" varchar(255),
  "created_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "custom_widget_versions_uidx" ON "custom_widget_versions" USING btree ("widget_id","version");
