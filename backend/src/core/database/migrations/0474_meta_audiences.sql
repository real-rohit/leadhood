-- Package M2: Meta audiences from real buyers and quality signals.
-- meta_audiences: one row per audience Leadhood keeps on the Meta ad account (seeds, the exclusion list,
-- lookalikes), with its rule, counts, Meta's sizes and where it is used.
-- meta_audience_members: who is on each customer-list audience now, as the hashed identifier row that was
-- sent (never readable values), so a sync adds and removes only the difference and can resume.
-- meta_audience_syncs: one row per sync or dry run, with the counts.
CREATE TABLE IF NOT EXISTS "meta_audiences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "key" varchar(80) NOT NULL,
  "kind" varchar(16) NOT NULL,
  "source_key" varchar(80),
  "meta_audience_id" varchar(40),
  "name" varchar(200),
  "is_value_based" boolean DEFAULT false NOT NULL,
  "people_count" integer DEFAULT 0 NOT NULL,
  "uploaded_count" integer DEFAULT 0 NOT NULL,
  "last_received" integer,
  "last_invalid" integer,
  "approx_lower" bigint,
  "approx_upper" bigint,
  "meta_status" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "used_in" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "seed_size_at_creation" integer,
  "changed_since_creation" integer DEFAULT 0 NOT NULL,
  "previous_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "state" varchar(16) DEFAULT 'off' NOT NULL,
  "last_error" text,
  "last_synced_at" timestamp with time zone,
  "created_on_meta_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "meta_audiences_kind_chk" CHECK ("kind" IN ('seed', 'exclusion', 'lookalike')),
  CONSTRAINT "meta_audiences_state_chk" CHECK ("state" IN ('off', 'too_small', 'ready', 'active', 'error'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "meta_audiences_org_key_uq" ON "meta_audiences" ("organization_id", "key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_audience_members" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "audience_key" varchar(80) NOT NULL,
  "person_hash" varchar(64) NOT NULL,
  "row_hash" varchar(64) NOT NULL,
  "payload" jsonb NOT NULL,
  "added_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "meta_audience_members_pk" PRIMARY KEY ("organization_id", "audience_key", "person_hash")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "meta_audience_syncs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "trigger" varchar(16) NOT NULL,
  "dry_run" boolean DEFAULT false NOT NULL,
  "status" varchar(16) DEFAULT 'running' NOT NULL,
  "summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "finished_at" timestamp with time zone,
  CONSTRAINT "meta_audience_syncs_status_chk" CHECK ("status" IN ('running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "meta_audience_syncs_org_started_idx" ON "meta_audience_syncs" ("organization_id", "started_at");
--> statement-breakpoint
ALTER TABLE "meta_audiences" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meta_audiences" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meta_audience_members" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meta_audience_members" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meta_audience_syncs" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "meta_audience_syncs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "meta_audiences_org" ON "meta_audiences"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "meta_audience_members_org" ON "meta_audience_members"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
--> statement-breakpoint
DO $$ BEGIN
  CREATE POLICY "meta_audience_syncs_org" ON "meta_audience_syncs"
    USING ("organization_id"::text = current_setting('app.current_org_id', true))
    WITH CHECK ("organization_id"::text = current_setting('app.current_org_id', true));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
