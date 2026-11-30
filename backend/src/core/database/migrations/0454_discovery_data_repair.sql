-- Discovery data repair (chat brain v3, package D0). Additive only.
ALTER TABLE "product_embeddings" ADD COLUMN IF NOT EXISTS "content_hash" varchar(64);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "product_reembed_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "status" varchar(16) DEFAULT 'running' NOT NULL,
  "format" varchar(32) NOT NULL,
  "model" varchar(64) NOT NULL,
  "started_by" uuid,
  "per_minute" integer DEFAULT 30 NOT NULL,
  "total" integer DEFAULT 0 NOT NULL,
  "done" integer DEFAULT 0 NOT NULL,
  "embedded" integer DEFAULT 0 NOT NULL,
  "unchanged" integer DEFAULT 0 NOT NULL,
  "failed" integer DEFAULT 0 NOT NULL,
  "product_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "cursor" integer DEFAULT 0 NOT NULL,
  "estimate_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
  "spent_usd" numeric(12, 6) DEFAULT '0' NOT NULL,
  "report_before" jsonb,
  "report_after" jsonb,
  "last_error" text,
  "heartbeat_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "product_reembed_runs_org_idx" ON "product_reembed_runs" ("organization_id", "created_at");
--> statement-breakpoint
-- Only one active run per org.
CREATE UNIQUE INDEX IF NOT EXISTS "product_reembed_runs_one_active_uidx" ON "product_reembed_runs" ("organization_id") WHERE "status" IN ('running', 'stopping');
--> statement-breakpoint
-- Row-level security as a second wall for non-owner roles (the app filters by org in every query).
-- Not FORCEd: the app role owns the table, and a forced policy would need app.current_org_id set.
ALTER TABLE "product_reembed_runs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "product_reembed_runs_org_isolation" ON "product_reembed_runs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
