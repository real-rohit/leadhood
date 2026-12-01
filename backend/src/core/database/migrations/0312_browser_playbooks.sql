-- Setup helpers (browser-extension Phase 3 "onboarding playbooks"): one row per started playbook. The
-- steps live in code (modules/browser-agent/playbooks); this row keeps what a run collected (number id,
-- invite links, holds asked) so it resumes from the last passed check on any device. Additive.
CREATE TABLE IF NOT EXISTS "browser_playbook_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "playbook_key" varchar(40) NOT NULL,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "current_step" varchar(40),
  "state" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "started_via" varchar(16) DEFAULT 'web' NOT NULL,
  "started_by_kind" varchar(16) DEFAULT 'human' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
CREATE UNIQUE INDEX IF NOT EXISTS "browser_playbook_runs_one_active"
  ON "browser_playbook_runs" ("organization_id", "playbook_key") WHERE "status" = 'active';
CREATE INDEX IF NOT EXISTS "browser_playbook_runs_org_idx"
  ON "browser_playbook_runs" ("organization_id", "updated_at");
