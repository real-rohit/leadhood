-- Meta engine (package M4, modules/meta-engine). Additive only.
-- meta_engine_runs: one row per run of the daily loop (or a run started by a person / an AI client,
-- or a dry run): the money picture, every decision with its outcome (apply / propose / skip) and the
-- cap or rule behind it, what was applied (change log ids) and what could not be done.
-- Proposals and applied changes themselves stay in meta_ad_recommendations / meta_ad_changes
-- (approve, reject and undo reuse them). Settings live in meta_ads_connections.metadata.metaEngine.
-- Row-level security is the second wall behind the org filter in every query.
CREATE TABLE IF NOT EXISTS "meta_engine_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "day" date NOT NULL,
  "trigger" varchar(16) NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "mode" varchar(16) NOT NULL,
  "status" varchar(16) DEFAULT 'running' NOT NULL,
  "picture" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "decisions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "notes" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "applied" integer DEFAULT 0 NOT NULL,
  "proposed" integer DEFAULT 0 NOT NULL,
  "skipped" integer DEFAULT 0 NOT NULL,
  "error" text,
  "actor_user_id" uuid,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_engine_runs_org_started_idx" ON "meta_engine_runs" ("organization_id", "started_at");
--> statement-breakpoint
ALTER TABLE "meta_engine_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meta_engine_runs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  CREATE POLICY "meta_engine_runs_org" ON "meta_engine_runs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
