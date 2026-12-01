-- 0248: Digital pitches — one shareable sales page per client (opt-in module, enabledModules.pitches). Additive.
CREATE TABLE IF NOT EXISTS "pitches" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "slug" varchar(80) NOT NULL,
  "title" varchar(160) NOT NULL,
  "client_name" varchar(160) NOT NULL,
  "business_type" varchar(120),
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "theme" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "view_count" integer DEFAULT 0 NOT NULL,
  "first_viewed_at" timestamp with time zone,
  "last_viewed_at" timestamp with time zone,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "pitches_slug_idx" ON "pitches" ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "pitches_org_list_idx" ON "pitches" ("organization_id", "deleted_at", "updated_at" DESC);
