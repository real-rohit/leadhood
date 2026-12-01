-- Clean data (package S4, modules/data-quality). Additive only.
-- dq_value_items: controlled lists per org (city, customer type, lead source, and any later list such as
--   P14's lost reasons): canonical label, spelling variants, region / country where known, an "other" escape.
-- dq_lead_values: one normalised value per lead and list, with the raw text it came from and its standing
--   (said = the text named the item, inferred = fuzzy / model / derived, confirmed = a person set it).
-- dq_proposals: every fix and every structured item (sale / payment / dispatch / visit / complaint) is a
--   proposal first; a person confirms it and the proper service applies it. Nothing is applied by the job.
-- dq_runs: job runs (resolver, structuring) with counts and model spend.
-- Row-level security as in 0464 (app.current_org_id set per transaction by data-quality withOrg), see the end.
CREATE TABLE IF NOT EXISTS "dq_value_items" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(32) NOT NULL,
  "key" varchar(120) NOT NULL,
  "label" varchar(200) NOT NULL,
  "aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "region" varchar(120),
  "country" varchar(2),
  "is_other" boolean DEFAULT false NOT NULL,
  "status" varchar(16) DEFAULT 'active' NOT NULL,
  "origin" varchar(16) DEFAULT 'person' NOT NULL,
  "sort" integer DEFAULT 0 NOT NULL,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dq_value_items_status_chk" CHECK ("status" IN ('active', 'proposed', 'retired')),
  CONSTRAINT "dq_value_items_origin_chk" CHECK ("origin" IN ('built_in', 'data', 'model', 'person'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dq_value_items_org_kind_key_uq" ON "dq_value_items" ("organization_id", "kind", "key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dq_lead_values" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid NOT NULL REFERENCES "leads"("id") ON DELETE CASCADE,
  "kind" varchar(32) NOT NULL,
  "item_key" varchar(120),
  "other_text" varchar(200),
  "raw_text" varchar(300),
  "standing" varchar(16) NOT NULL,
  "method" varchar(16) NOT NULL,
  "confidence" real,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dq_lead_values_pk" PRIMARY KEY ("lead_id", "kind"),
  CONSTRAINT "dq_lead_values_standing_chk" CHECK ("standing" IN ('said', 'inferred', 'confirmed')),
  CONSTRAINT "dq_lead_values_method_chk" CHECK ("method" IN ('code', 'fuzzy', 'model', 'derived', 'person'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dq_lead_values_org_kind_item_idx" ON "dq_lead_values" ("organization_id", "kind", "item_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dq_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "job" varchar(24) NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "status" varchar(16) DEFAULT 'running' NOT NULL,
  "counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "cost_usd" numeric(10, 4) DEFAULT '0' NOT NULL,
  "started_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "error" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone,
  CONSTRAINT "dq_runs_job_chk" CHECK ("job" IN ('resolver', 'structuring')),
  CONSTRAINT "dq_runs_status_chk" CHECK ("status" IN ('running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dq_runs_org_job_idx" ON "dq_runs" ("organization_id", "job", "started_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "dq_proposals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "kind" varchar(24) NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE CASCADE,
  "customer_name" varchar(255),
  "source_type" varchar(24) NOT NULL,
  "source_ref" varchar(160) NOT NULL,
  "summary" text NOT NULL,
  "evidence" text,
  "payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "confidence" real,
  "run_id" uuid REFERENCES "dq_runs"("id") ON DELETE SET NULL,
  "decided_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "decided_at" timestamp with time zone,
  "result" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "dq_proposals_kind_chk" CHECK ("kind" IN ('sale', 'payment', 'dispatch', 'visit', 'complaint')),
  CONSTRAINT "dq_proposals_status_chk" CHECK ("status" IN ('pending', 'confirmed', 'rejected', 'failed')),
  CONSTRAINT "dq_proposals_source_chk" CHECK ("source_type" IN ('lead_note', 'call_summary', 'group_message', 'photo', 'voice_note'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dq_proposals_org_source_kind_uq" ON "dq_proposals" ("organization_id", "source_type", "source_ref", "kind");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "dq_proposals_org_status_idx" ON "dq_proposals" ("organization_id", "status", "created_at");
--> statement-breakpoint
-- dq_value_items / dq_lead_values are also read by the lead list filter (plain queries, joined on the
-- lead's own organization_id), so RLS is enabled but not forced on them: the app's table-owner role reads
-- them like the leads table; any other role needs app.current_org_id. dq_runs / dq_proposals: forced.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['dq_value_items', 'dq_lead_values', 'dq_runs', 'dq_proposals'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF t IN ('dq_runs', 'dq_proposals') THEN
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    END IF;
    BEGIN
      EXECUTE format(
        'CREATE POLICY %I ON %I USING ("organization_id"::text = current_setting(''app.current_org_id'', true)) WITH CHECK ("organization_id"::text = current_setting(''app.current_org_id'', true))',
        t || '_org_isolation', t);
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END LOOP;
END $$;
