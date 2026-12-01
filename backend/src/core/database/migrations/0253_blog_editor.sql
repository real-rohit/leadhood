-- G10.3: a better blog editor — author profiles, a primary category, a table of contents switch,
-- and the post's version history. Additive only.
CREATE TABLE IF NOT EXISTS "site_authors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(120) NOT NULL,
  "job_title" varchar(120),
  "bio" varchar(600),
  "photo_material_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_authors_org_idx" ON "site_authors" ("organization_id");
--> statement-breakpoint
ALTER TABLE "site_posts" ADD COLUMN IF NOT EXISTS "author_id" uuid REFERENCES "site_authors"("id") ON DELETE SET NULL;
--> statement-breakpoint
ALTER TABLE "site_posts" ADD COLUMN IF NOT EXISTS "category" varchar(60);
--> statement-breakpoint
ALTER TABLE "site_posts" ADD COLUMN IF NOT EXISTS "show_toc" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_post_revisions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "post_id" uuid NOT NULL REFERENCES "site_posts"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "title" varchar(200) NOT NULL,
  "excerpt" varchar(400),
  "body_html" text DEFAULT '' NOT NULL,
  "body_json" jsonb,
  "words" integer DEFAULT 0 NOT NULL,
  "reason" varchar(16) DEFAULT 'save' NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_post_revisions_post_idx" ON "site_post_revisions" ("post_id", "created_at");
