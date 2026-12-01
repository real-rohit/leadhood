-- 0380: first-party website analytics (ventaiq.ai). Additive only: a new table and its indexes.
CREATE TABLE IF NOT EXISTS "site_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "visitor_id" varchar(40) NOT NULL,
  "session_id" varchar(40) NOT NULL,
  "type" varchar(20) NOT NULL,
  "name" varchar(60),
  "detail" varchar(80),
  "section" varchar(40),
  "value" integer,
  "path" varchar(200),
  "referrer_domain" varchar(120),
  "utm_source" varchar(100),
  "utm_medium" varchar(100),
  "utm_campaign" varchar(100),
  "device" varchar(10),
  "lang" varchar(10),
  "lead_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_events_created_idx" ON "site_events" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_events_visitor_idx" ON "site_events" ("visitor_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "site_events_type_created_idx" ON "site_events" ("type", "created_at");
