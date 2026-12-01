-- Meta pixel on hosted pages (package M5, modules/sites/pixel). Additive only.
-- 1. site_pixel_settings: one row per business: pixel on / off (off by default: no row = off),
--    the dataset (pixel) id, consent mode, which page kinds are covered, server copy of browsing events.
-- 2. site_pixel_events: our own first-party count of what the pixel fired on a hosted page (one row
--    per browser event id), and whether the server copy went to Meta with the same event id.
--    No names, phones, emails or message text are ever stored here. The visitor's IP address and
--    user agent are kept only until the server copy is sent (Meta requires them), then cleared.
-- Row-level security on both tables is the second wall behind the org filter in every query.
CREATE TABLE IF NOT EXISTS "site_pixel_settings" (
  "organization_id" uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "updated_by" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "site_pixel_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "page_kind" varchar(16) NOT NULL,
  "page_ref" varchar(255) NOT NULL,
  "path" varchar(500),
  "event_name" varchar(32) NOT NULL,
  "event_id" varchar(80) NOT NULL,
  "dataset_id" varchar(32),
  "content_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "fbp" varchar(120),
  "fbc" varchar(600),
  "user_agent" varchar(500),
  "ip" varchar(64),
  "url" varchar(1000),
  "server_status" varchar(16) DEFAULT 'pending' NOT NULL,
  "server_error" varchar(500),
  "server_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "site_pixel_events_kind_chk" CHECK ("page_kind" IN ('site', 'catalog', 'pitch')),
  CONSTRAINT "site_pixel_events_status_chk" CHECK ("server_status" IN ('pending', 'sent', 'failed', 'skipped', 'crm'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "site_pixel_events_event_uq" ON "site_pixel_events" ("organization_id", "event_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_pixel_events_org_time_idx" ON "site_pixel_events" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_pixel_events_pending_idx" ON "site_pixel_events" ("created_at") WHERE "server_status" = 'pending';
--> statement-breakpoint
ALTER TABLE "site_pixel_settings" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "site_pixel_settings" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "site_pixel_settings_org" ON "site_pixel_settings"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "site_pixel_events" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "site_pixel_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "site_pixel_events_org" ON "site_pixel_events"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
