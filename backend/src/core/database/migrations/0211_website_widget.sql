-- G7.5 growth on any website: the script that adds a tracked WhatsApp button and an enquiry form
-- to the business's own site, and the weekly re-check of that site. Additive only.
CREATE TABLE IF NOT EXISTS "website_widgets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"public_key" varchar(40) NOT NULL,
	"site_url" varchar(500),
	"button_enabled" boolean DEFAULT true NOT NULL,
	"form_enabled" boolean DEFAULT true NOT NULL,
	"position" varchar(8) DEFAULT 'right' NOT NULL,
	"button_text" varchar(40),
	"language" varchar(16) DEFAULT 'english' NOT NULL,
	"watch_enabled" boolean DEFAULT true NOT NULL,
	"last_seen_at" timestamp with time zone,
	"last_seen_page" varchar(1000),
	"last_watch_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "website_widgets_org_uniq" ON "website_widgets" ("organization_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "website_widgets_key_uniq" ON "website_widgets" ("public_key");
--> statement-breakpoint
ALTER TABLE "website_checks" ADD COLUMN IF NOT EXISTS "source" varchar(16) DEFAULT 'owner' NOT NULL;
