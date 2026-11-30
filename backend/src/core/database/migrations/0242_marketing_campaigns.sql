-- G8.1 offline marketing: newspaper ads, hoardings, exhibitions, vehicle stickers, visiting cards
-- and the like, each with a tracked QR code (a G1 link) and what it cost. Additive only.
CREATE TABLE IF NOT EXISTS "marketing_campaigns" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"name" varchar(120) NOT NULL,
	"kind" varchar(24) NOT NULL,
	"cost_inr" integer DEFAULT 0 NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"notes" text,
	"link_id" uuid REFERENCES "marketing_links"("id") ON DELETE set null,
	"archived" boolean DEFAULT false NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_campaigns_org_idx" ON "marketing_campaigns" ("organization_id","created_at");
