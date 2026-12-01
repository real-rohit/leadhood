-- G12.6: the business's listings on sites AI answers read, and what checking them found.
CREATE TABLE IF NOT EXISTS "ai_presence_listings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "site" varchar(120) NOT NULL,
  "url" varchar(500),
  "status" varchar(16) DEFAULT 'todo' NOT NULL,
  "check" jsonb,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ai_presence_listings_org_site_uq" ON "ai_presence_listings" ("organization_id", "site");
