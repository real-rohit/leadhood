-- G9.5 local pages: "Statuario marble in Jaipur" pages for the cities a business serves, built
-- from real CRM numbers and the owner's own words, published only by a person. Additive only.
CREATE TABLE IF NOT EXISTS "site_local_pages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"site_id" uuid NOT NULL REFERENCES "sites"("id") ON DELETE cascade,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"city" varchar(80) NOT NULL,
	"product_id" uuid REFERENCES "products"("id") ON DELETE set null,
	"slug" varchar(160) NOT NULL,
	"title" varchar(160) NOT NULL,
	"intro" text DEFAULT '' NOT NULL,
	"local_work" text DEFAULT '' NOT NULL,
	"delivery_note" text DEFAULT '' NOT NULL,
	"faqs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"link_id" uuid REFERENCES "marketing_links"("id") ON DELETE set null,
	"approved_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "site_local_pages_site_slug_uq" ON "site_local_pages" ("site_id","slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_local_pages_org_idx" ON "site_local_pages" ("organization_id","status");
