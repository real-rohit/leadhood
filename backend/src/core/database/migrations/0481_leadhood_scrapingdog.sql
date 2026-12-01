-- Leadhood: Scrapingdog key + outreach mode per org, intent data on companies, signal-cited
-- openers, the Scrapingdog response cache, per-call usage, signals, hunt steps and monitors. Additive.
ALTER TABLE "prospecting_settings" ADD COLUMN IF NOT EXISTS "scrapingdog_api_key" varchar(65535);
--> statement-breakpoint
ALTER TABLE "prospecting_settings" ADD COLUMN IF NOT EXISTS "outreach_mode" varchar(10) DEFAULT 'approve' NOT NULL;
--> statement-breakpoint
ALTER TABLE "prospecting_settings" ADD COLUMN IF NOT EXISTS "auto_daily_cap" integer DEFAULT 20 NOT NULL;
--> statement-breakpoint
ALTER TABLE "prospect_lists" ADD COLUMN IF NOT EXISTS "hunt" jsonb;
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "intent_score" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "website" text;
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "rating" real;
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "review_count" integer;
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "address" text;
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "maps_data_id" varchar(120);
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "linkedin_id" varchar(200);
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "company_size" varchar(80);
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "audit" jsonb;
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "screenshot_key" varchar(64);
--> statement-breakpoint
ALTER TABLE "prospect_companies" ADD COLUMN IF NOT EXISTS "first_run_id" uuid;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "opener_signal_id" uuid;
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "outreach_status" varchar(10);
--> statement-breakpoint
ALTER TABLE "prospects" ADD COLUMN IF NOT EXISTS "approved_at" timestamp with time zone;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "scrapingdog_cache" (
  "key" varchar(64) PRIMARY KEY NOT NULL,
  "endpoint" varchar(40) NOT NULL,
  "params" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "body" text NOT NULL,
  "content_type" varchar(120) NOT NULL,
  "hits" integer DEFAULT 0 NOT NULL,
  "pinned" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scrapingdog_cache_endpoint_idx" ON "scrapingdog_cache" USING btree ("endpoint");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "scrapingdog_calls" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid REFERENCES "organizations"("id") ON DELETE cascade,
  "list_id" uuid REFERENCES "prospect_lists"("id") ON DELETE set null,
  "endpoint" varchar(40) NOT NULL,
  "credits" integer DEFAULT 0 NOT NULL,
  "cached" boolean DEFAULT false NOT NULL,
  "ok" boolean DEFAULT true NOT NULL,
  "error_code" varchar(20),
  "duration_ms" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scrapingdog_calls_org_idx" ON "scrapingdog_calls" USING btree ("organization_id","created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "scrapingdog_calls_list_idx" ON "scrapingdog_calls" USING btree ("list_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "prospect_signals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "list_id" uuid NOT NULL REFERENCES "prospect_lists"("id") ON DELETE cascade,
  "company_id" uuid REFERENCES "prospect_companies"("id") ON DELETE cascade,
  "type" varchar(24) NOT NULL,
  "text" text NOT NULL,
  "source_url" text,
  "endpoint" varchar(40) NOT NULL,
  "points" integer DEFAULT 0 NOT NULL,
  "dedupe_key" varchar(200) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospect_signals_company_idx" ON "prospect_signals" USING btree ("company_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "prospect_signals_list_idx" ON "prospect_signals" USING btree ("list_id");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "prospect_signals_dedupe_uidx" ON "prospect_signals" USING btree ("list_id","dedupe_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hunt_events" (
  "seq" bigserial PRIMARY KEY NOT NULL,
  "list_id" uuid NOT NULL REFERENCES "prospect_lists"("id") ON DELETE cascade,
  "run_id" uuid,
  "kind" varchar(16) NOT NULL,
  "tool" varchar(40),
  "text" text NOT NULL,
  "data" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hunt_events_list_idx" ON "hunt_events" USING btree ("list_id","seq");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "hunt_monitors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "list_id" uuid NOT NULL UNIQUE REFERENCES "prospect_lists"("id") ON DELETE cascade,
  "every_hours" integer DEFAULT 24 NOT NULL,
  "min_score" integer DEFAULT 60 NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "notify_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "last_run_at" timestamp with time zone,
  "next_run_at" timestamp with time zone NOT NULL,
  "last_new_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "hunt_monitors_due_idx" ON "hunt_monitors" USING btree ("enabled","next_run_at");
--> statement-breakpoint
ALTER TYPE "notification_type" ADD VALUE IF NOT EXISTS 'hunt_match';
