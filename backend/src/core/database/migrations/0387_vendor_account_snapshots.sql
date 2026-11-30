-- 0387: daily vendor account snapshots (System Console → AI platform → Vendor prices → Balance
-- checks). One row per vendor per UTC day: the vendor's balance / usage read with our platform key,
-- our ai_usage_logs spend for the same window, and the drift between them. Additive only.
CREATE TABLE IF NOT EXISTS "vendor_account_snapshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "vendor" varchar(32) NOT NULL,
  "day" varchar(10) NOT NULL,               -- UTC day of the reading, YYYY-MM-DD
  "taken_at" timestamp with time zone NOT NULL,
  "window_from" timestamp with time zone,
  "window_to" timestamp with time zone,
  "balance" numeric(20, 6),
  "balance_unit" varchar(16),               -- usd | credits | characters | units
  "vendor_units" numeric(20, 6),
  "vendor_unit" varchar(16),
  "vendor_usd" numeric(14, 6),
  "expected_units" numeric(20, 6),
  "logged_usd" numeric(14, 6) DEFAULT 0 NOT NULL,
  "logged_calls" integer DEFAULT 0 NOT NULL,
  "status" varchar(16) NOT NULL,            -- ok | higher | lower | untracked | baseline | topup | no_usage | error
  "drift_pct" numeric(12, 2),
  "factor" numeric(12, 4),
  "units_per_usd" numeric(20, 6),
  "implied" jsonb,
  "detail" jsonb,
  "error" text,
  "alerted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "vendor_account_snapshots_vendor_day_uq" ON "vendor_account_snapshots" ("vendor", "day");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "vendor_account_snapshots_taken_idx" ON "vendor_account_snapshots" ("vendor", "taken_at");
