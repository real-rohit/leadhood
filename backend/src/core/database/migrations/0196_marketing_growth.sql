-- G1 growth loop: tracked WhatsApp links and first-touch attribution (docs/future-plans/marketing-growth-roadmap.md). Additive only.
CREATE TABLE IF NOT EXISTS "marketing_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"code" varchar(12) NOT NULL,
	"kind" varchar(16) NOT NULL,
	"social_post_id" uuid REFERENCES "social_posts"("id") ON DELETE set null,
	"social_post_target_id" uuid REFERENCES "social_post_targets"("id") ON DELETE set null,
	"channel" varchar(16),
	"label" varchar(255),
	"phone_digits" varchar(20) NOT NULL,
	"message" text NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"last_clicked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "marketing_links_code_uq" ON "marketing_links" ("code");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "marketing_links_target_uq" ON "marketing_links" ("social_post_target_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_links_org_idx" ON "marketing_links" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "marketing_attributions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE cascade,
	"link_id" uuid REFERENCES "marketing_links"("id") ON DELETE set null,
	"code" varchar(12) NOT NULL,
	"channel" varchar(16),
	"social_post_id" uuid REFERENCES "social_posts"("id") ON DELETE set null,
	"lead_state" varchar(16) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "marketing_attributions_lead_uq" ON "marketing_attributions" ("lead_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_attributions_org_idx" ON "marketing_attributions" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "marketing_attributions_post_idx" ON "marketing_attributions" ("social_post_id");
