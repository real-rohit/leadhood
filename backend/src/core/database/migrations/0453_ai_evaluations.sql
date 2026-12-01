-- Golden-set evaluations (chat brain v3, package P0; modules/ai-eval). Additive only.
-- Row-level security is the second wall behind the org filter in every query: a session sees a
-- row only when app.current_org_id (set per transaction by AiEvalRepository) is its org. FORCE
-- applies the policy to the table owner too. A superuser role bypasses RLS in Postgres, so the
-- wall holds for every non-superuser role that reads these tables.
CREATE TABLE IF NOT EXISTS "evaluations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "reply_path" varchar(40) NOT NULL,
  "golden_version" varchar(20) NOT NULL,
  "golden_sha256" varchar(64),
  "grader_model" varchar(60) NOT NULL,
  "grader_version" varchar(20) NOT NULL,
  "status" varchar(20) DEFAULT 'queued' NOT NULL,
  "repeats" integer DEFAULT 3 NOT NULL,
  "scenario_count" integer DEFAULT 0 NOT NULL,
  "selection" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "budget_usd" numeric(10, 4) NOT NULL,
  "estimated_usd" numeric(10, 4),
  "reply_cost_usd" numeric(10, 4) DEFAULT 0 NOT NULL,
  "grader_cost_usd" numeric(10, 4) DEFAULT 0 NOT NULL,
  "score" real,
  "pass_all_rate" real,
  "hard_limit_failures" integer DEFAULT 0 NOT NULL,
  "summary" jsonb,
  "cost_per_turn_usd" numeric(10, 5),
  "note" text,
  "error" text,
  "started_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "started_via" varchar(10) DEFAULT 'web' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "started_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluations_org_created_idx" ON "evaluations" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluations_status_idx" ON "evaluations" ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "evaluation_results" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "evaluation_id" uuid NOT NULL REFERENCES "evaluations"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "scenario_id" varchar(80) NOT NULL,
  "pattern" varchar(40) NOT NULL,
  "attempt" integer NOT NULL,
  "reply" text,
  "score" real,
  "rubric" jsonb,
  "must_do_met" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "must_not_violated" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "hard_limit_failures" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "deterministic" jsonb,
  "grader_notes" text,
  "skipped" text,
  "error" text,
  "reply_cost_usd" numeric(10, 5) DEFAULT 0 NOT NULL,
  "grader_cost_usd" numeric(10, 5) DEFAULT 0 NOT NULL,
  "latency_ms" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluation_results_eval_idx" ON "evaluation_results" ("evaluation_id", "scenario_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "evaluation_results_org_idx" ON "evaluation_results" ("organization_id", "created_at");
--> statement-breakpoint
ALTER TABLE "evaluations" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "evaluations" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "evaluation_results" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "evaluation_results" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "evaluations_org_isolation" ON "evaluations"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "evaluation_results_org_isolation" ON "evaluation_results"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
