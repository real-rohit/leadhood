-- G9.1 blog: posts a business writes for its Leadhood site (and Leadhood's own blog, which is the
-- posts of Leadhood's own organization). Additive only. "ai" (G9.2) records how an AI draft was made;
-- "planned_for" and "shared" (G9.3) are the content calendar and where a post was shared.
CREATE TABLE IF NOT EXISTS "site_posts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"slug" varchar(120) NOT NULL,
	"title" varchar(200) NOT NULL,
	"excerpt" varchar(400),
	"body_html" text DEFAULT '' NOT NULL,
	"body_json" jsonb,
	"cover_material_id" uuid,
	"tags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"author_name" varchar(120),
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"published_at" timestamp with time zone,
	"seo" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"link_id" uuid REFERENCES "marketing_links"("id") ON DELETE set null,
	"words" integer DEFAULT 0 NOT NULL,
	"ai" jsonb,
	"planned_for" date,
	"shared" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "site_posts_org_slug_uq" ON "site_posts" ("organization_id","slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_posts_org_published_idx" ON "site_posts" ("organization_id","status","published_at");
