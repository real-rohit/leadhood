-- 0386: live vendor prices (System Console → AI platform → Vendor prices). Additive only: until the
-- daily price sync writes rows, every cost function keeps its hardcoded / System Console price.
CREATE TABLE IF NOT EXISTS "vendor_live_prices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "key" varchar(200) NOT NULL,
  "vendor" varchar(32) NOT NULL,
  "model" varchar(160) NOT NULL,
  "kind" varchar(16) NOT NULL,              -- tokens | embedding | media | manual
  "status" varchar(20) NOT NULL,            -- same | raised | lowered | pending_lower | rejected | not_in_feed | manual
  "live" jsonb,
  "base" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "effective" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "source" varchar(32),                     -- litellm | openrouter | manual
  "source_model" varchar(200),
  "fetched_at" timestamp with time zone,
  "approved" jsonb,
  "approved_by" uuid,
  "approved_at" timestamp with time zone,
  "last_verified_at" timestamp with time zone,
  "verified_by" uuid,
  "note" text,
  "alerted_fingerprint" varchar(400),
  "alerted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vendor_live_prices_key_uq" ON "vendor_live_prices" ("key");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_live_prices_status_idx" ON "vendor_live_prices" ("status");
