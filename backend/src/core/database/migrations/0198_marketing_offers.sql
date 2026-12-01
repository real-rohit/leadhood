-- G2.1 dated offers (docs/future-plans/marketing-growth-roadmap.md). Additive only.
CREATE TABLE IF NOT EXISTS "marketing_offers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"title" varchar(160) NOT NULL,
	"details" text DEFAULT '' NOT NULL,
	"occasion" varchar(80),
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_offers_org_live_idx" ON "marketing_offers" ("organization_id", "status", "ends_at");
