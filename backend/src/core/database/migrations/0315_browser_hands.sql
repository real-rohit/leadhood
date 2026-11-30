-- 0315: WS8 Browser hands (docs/extension/ws8-browser-hands-plan.md §3). Additive only, everything
-- off by default (org module browserHands + settings.browserHands.enabled).
CREATE TABLE IF NOT EXISTS "browser_devices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "api_key_id" uuid,
  "name" varchar(80) NOT NULL,
  "public_key" jsonb NOT NULL,                 -- P-256 public JWK {kty,crv,x,y}
  "key_thumbprint" varchar(64) NOT NULL,       -- RFC 7638, base64url
  "ext_version" varchar(20) NOT NULL,
  "capabilities" jsonb DEFAULT '{}'::jsonb NOT NULL,   -- {debugger:bool, sidePanel:bool}
  "granted_origins" jsonb DEFAULT '[]'::jsonb NOT NULL,-- reported by the extension; informational
  "last_seen_at" timestamp with time zone,
  "last_pull_at" timestamp with time zone,
  "revoked_at" timestamp with time zone,
  "revoked_by" uuid,
  "revoke_reason" varchar(40),                 -- web_disconnect|extension_disconnect|replaced|member_removed|member_blocked|stop_all
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "browser_devices_thumbprint_uq" ON "browser_devices" ("key_thumbprint");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_devices_user_idx" ON "browser_devices" ("organization_id","user_id") WHERE "revoked_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "browser_sessions" (           -- attended sessions
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "device_id" uuid NOT NULL REFERENCES "browser_devices"("id") ON DELETE CASCADE,
  "start_origin" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,   -- the local click
  "last_click_at" timestamp with time zone DEFAULT now() NOT NULL,
  "panel_seen_at" timestamp with time zone,
  "ended_at" timestamp with time zone,
  "end_reason" varchar(20)                     -- closed|timeout|stopped|stop_all|revoked|offline|signed_out
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_sessions_live_idx" ON "browser_sessions" ("device_id") WHERE "ended_at" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "browser_tasks" (              -- links a panel session to its v2 run; id = run trigger_id
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,                     -- whose browser
  "session_id" uuid REFERENCES "browser_sessions"("id") ON DELETE SET NULL,
  "requested_by_user_id" uuid,
  "requested_by_kind" varchar(16) NOT NULL,    -- extension|assistant|mcp_key|webmcp|ai_employee|human
  "goal" text NOT NULL,
  "start_url" text,
  "status" varchar(16) DEFAULT 'awaiting_start' NOT NULL,  -- awaiting_start|running|done|failed|stopped|declined|expired
  "run_id" uuid,
  "result_text" text,
  "expires_at" timestamp with time zone,       -- awaiting_start expires after 1 h
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_tasks_user_idx" ON "browser_tasks" ("organization_id","user_id","created_at");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "browser_tasks_run_uq" ON "browser_tasks" ("run_id") WHERE "run_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "browser_commands" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "device_id" uuid NOT NULL REFERENCES "browser_devices"("id") ON DELETE CASCADE,
  "session_id" uuid,
  "run_id" uuid,
  "step_no" integer,
  "call_idx" integer,
  "idem_key" text NOT NULL,                    -- stepIdemKey(runId,stepNo,callIdx) | 'probe:'+stepKey | 'ctl:'+uuid
  "kind" varchar(8) NOT NULL,                  -- tool|probe|control|lookup|schedule
  "tool" varchar(40),
  "args" jsonb DEFAULT '{}'::jsonb NOT NULL,   -- redacted (typed text >200 chars truncated, secrets stripped)
  "target" jsonb DEFAULT '{}'::jsonb NOT NULL, -- {tabId, origin}
  "hold_id" uuid,
  "expected_fp" varchar(64),
  "expected_snap" varchar(64),
  "status" varchar(12) DEFAULT 'queued' NOT NULL, -- queued|leased|done|failed|cancelled|expired|lost
  "attempts" smallint DEFAULT 0 NOT NULL,
  "lease_until" timestamp with time zone,
  "result" jsonb,                              -- trimmed to 64 KB, secrets stripped
  "result_hash" varchar(64),
  "error" varchar(24),                         -- offline|timeout|blocked_origin|stopped|failed|stale|unattended|guide_only|needs_approval|origin_mismatch
  "message" text,
  "screenshot_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "leased_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "browser_commands_idem_uq" ON "browser_commands" ("idem_key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_commands_queue_idx" ON "browser_commands" ("device_id","created_at") WHERE "status" = 'queued';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_commands_lease_idx" ON "browser_commands" ("lease_until") WHERE "status" = 'leased';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_commands_run_idx" ON "browser_commands" ("run_id","step_no") WHERE "run_id" IS NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "browser_screenshots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "device_id" uuid,
  "command_idem_key" text,
  "r2_key" text NOT NULL,
  "sha256" varchar(64) NOT NULL,
  "bytes" integer NOT NULL,
  "width" smallint, "height" smallint,
  "blurred_fields" smallint DEFAULT 0 NOT NULL,
  "origin" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,     -- created_at + 30 days
  "deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_screenshots_expiry_idx" ON "browser_screenshots" ("expires_at") WHERE "deleted_at" IS NULL;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_screenshots_user_idx" ON "browser_screenshots" ("organization_id","user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "browser_lookup_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,                     -- whose browser runs it
  "device_id" uuid REFERENCES "browser_devices"("id") ON DELETE SET NULL,
  "dataset_id" uuid NOT NULL REFERENCES "capture_datasets"("id") ON DELETE CASCADE,
  "name_column" varchar(40) NOT NULL,
  "city_column" varchar(40),
  "extra_columns" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "sources" jsonb DEFAULT '["google","justdial","indiamart"]'::jsonb NOT NULL,
  "status" varchar(12) DEFAULT 'awaiting_start' NOT NULL, -- awaiting_start|running|paused|done|stopped|failed
  "pause_reason" varchar(24),                  -- challenge|daily_cap|quiet_hours|device_offline|person
  "per_day" smallint DEFAULT 150 NOT NULL,
  "min_gap_sec" smallint DEFAULT 75 NOT NULL,
  "limit_rows" integer,
  "done_count" integer DEFAULT 0 NOT NULL,
  "found_count" integer DEFAULT 0 NOT NULL,
  "failed_count" integer DEFAULT 0 NOT NULL,
  "leased_row_id" uuid, "lease_until" timestamp with time zone,
  "next_at" timestamp with time zone,
  "day_date" date,                             -- IST day the per_day counter belongs to
  "day_done" smallint DEFAULT 0 NOT NULL,      -- lookups done on day_date (daily cap)
  "started_by" uuid, "requested_by_kind" varchar(16),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "browser_lookup_jobs_live_idx" ON "browser_lookup_jobs" ("device_id","status") WHERE "status" IN ('running','paused');
