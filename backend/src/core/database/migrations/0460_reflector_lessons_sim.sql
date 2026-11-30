-- Reflector, lesson tests, simulated customers (chat brain v3, package P12;
-- modules/learning/reflector, modules/ai-eval/sim). Additive only.
-- Row-level security as in 0452 / 0453: a session sees a row only when app.current_org_id (set per
-- transaction by the repositories) is its org; FORCE applies it to the table owner too.
CREATE TABLE IF NOT EXISTS "reflector_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(20) DEFAULT 'reflector' NOT NULL,
  "dry_run" boolean DEFAULT true NOT NULL,
  "status" varchar(20) DEFAULT 'running' NOT NULL,
  "segment_filter" jsonb,
  "settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "report" jsonb,
  "cost_usd" numeric(10, 4) DEFAULT 0 NOT NULL,
  "error" text,
  "started_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "started_via" varchar(10) DEFAULT 'web' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "lesson_hypotheses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "run_id" uuid REFERENCES "reflector_runs"("id") ON DELETE CASCADE,
  "kind" varchar(20) DEFAULT 'pattern' NOT NULL,
  "signature" varchar(64) NOT NULL,
  "behaviour_key" varchar(60),
  "polarity" varchar(10),
  "segment" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "scope" jsonb,
  "statement" text NOT NULL,
  "move" text,
  "comparison" jsonb,
  "sample_size" integer DEFAULT 0 NOT NULL,
  "evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "lesson_tests" jsonb,
  "verdict" varchar(16) DEFAULT 'pending' NOT NULL,
  "status" varchar(24) DEFAULT 'testing' NOT NULL,
  "reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "regression_evaluation_id" uuid REFERENCES "evaluations"("id") ON DELETE SET NULL,
  "baseline_evaluation_id" uuid REFERENCES "evaluations"("id") ON DELETE SET NULL,
  "candidate_id" uuid REFERENCES "learning_candidates"("id") ON DELETE SET NULL,
  "briefing_edit" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "sim_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "persona" varchar(40) NOT NULL,
  "reply_path" varchar(60) NOT NULL,
  "status" varchar(20) DEFAULT 'running' NOT NULL,
  "turns" integer DEFAULT 0 NOT NULL,
  "stop_reason" varchar(40),
  "transcript" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "grade" jsonb,
  "score" real,
  "cost_usd" numeric(10, 4) DEFAULT 0 NOT NULL,
  "error" text,
  "started_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "started_via" varchar(10) DEFAULT 'web' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reflector_runs_org_created_idx" ON "reflector_runs" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lesson_hypotheses_org_status_idx" ON "lesson_hypotheses" ("organization_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lesson_hypotheses_org_signature_idx" ON "lesson_hypotheses" ("organization_id", "signature");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lesson_hypotheses_run_idx" ON "lesson_hypotheses" ("run_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lesson_hypotheses_candidate_idx" ON "lesson_hypotheses" ("organization_id", "candidate_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "sim_runs_org_created_idx" ON "sim_runs" ("organization_id", "created_at");
--> statement-breakpoint
ALTER TABLE "reflector_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "reflector_runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "reflector_runs_org_isolation" ON "reflector_runs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "lesson_hypotheses" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "lesson_hypotheses" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "lesson_hypotheses_org_isolation" ON "lesson_hypotheses"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
ALTER TABLE "sim_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "sim_runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "sim_runs_org_isolation" ON "sim_runs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
