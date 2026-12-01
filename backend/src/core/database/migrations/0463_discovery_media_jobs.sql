-- Discovery engine v2, package D4 (photo, voice, video): owner-started background runs over the
-- catalog's media, e.g. sampling product videos into extra indexed photo vectors. Resumable:
-- `pending` holds the product ids still to do. Row-level security like 0457: a row is visible only
-- when app.current_org_id (set per transaction by DiscoveryMediaJobsRepository) is its org.
CREATE TABLE IF NOT EXISTS "discovery_media_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(40) NOT NULL,
  "status" varchar(20) DEFAULT 'queued' NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "options" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "pending" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "total" integer DEFAULT 0 NOT NULL,
  "processed" integer DEFAULT 0 NOT NULL,
  "failed" integer DEFAULT 0 NOT NULL,
  "estimated_usd" numeric(10, 4),
  "spent_usd" numeric(10, 4) DEFAULT 0 NOT NULL,
  "budget_usd" numeric(10, 4) DEFAULT 0 NOT NULL,
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "pause_reason" text,
  "error" text,
  "started_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "started_via" varchar(20),
  "heartbeat_at" timestamp with time zone,
  "finished_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_media_jobs_org_idx" ON "discovery_media_jobs" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "discovery_media_jobs_status_idx" ON "discovery_media_jobs" ("organization_id", "kind", "status");
--> statement-breakpoint
ALTER TABLE "discovery_media_jobs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "discovery_media_jobs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "discovery_media_jobs_org_isolation" ON "discovery_media_jobs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
