-- Task Engine Phase 2 — prod pre-migration for 0158_work_rules, 0159_checklists, 0160_delegation_due.
-- Run with psql in ONE window, AFTER a backup, BEFORE deploying the code. Not inside a transaction:
--   psql "$PROD_URL" -v ON_ERROR_STOP=1 -f docs/task-engine-phase2-premigrate.sql
-- Every statement matches the migration files and uses IF NOT EXISTS, so the migrator run at deploy
-- finds everything in place and only records the three migrations as applied.
-- See docs/task-engine-phase2-plan.md → "Prod migration runbook".

-- Never queue behind a long query and block the app: give up after 5 s and retry instead.
SET lock_timeout = '5s';
-- The work_kind rewrite can take a while on a big table; don't cut it off.
SET statement_timeout = 0;

-- A. Fast column / table adds (metadata only, lock held for milliseconds).
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "skip_mode" varchar(16) DEFAULT 'allowed' NOT NULL;
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "subject_label" varchar(64);
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "proof_type" varchar(16);
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "proof" jsonb;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "checklist_id" uuid;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "planned_for" date;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "original_due_at" timestamp with time zone;
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "due_change_count" smallint DEFAULT 0 NOT NULL;
CREATE TABLE IF NOT EXISTS "checklist_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"title" varchar(255) NOT NULL,
	"department" varchar(120),
	"doer_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
	"frequency" jsonb NOT NULL,
	"proof_type" varchar(16) DEFAULT 'none' NOT NULL,
	"grace_minutes" integer,
	"holiday_rule" varchar(24) DEFAULT 'next_working_day' NOT NULL,
	"starts_on" date NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" uuid REFERENCES "users"("id") ON DELETE set null,
	"locked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "checklist_templates_org_idx" ON "checklist_templates" ("organization_id");

-- B. The one long lock: work_kind is a stored generated column, so Postgres rewrites "tasks"
--    (reads and writes on tasks wait). Measured: ~1.6 s at 200k rows, ~10 s at 1M (local SSD).
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "work_kind" varchar(16) GENERATED ALWAYS AS (
	CASE
		WHEN "task_type" IN ('fms', 'help_slip', 'checklist', 'material', 'delegation') THEN "task_type"
		WHEN "task_type" = 'human_owned_follow_up' AND "source" = 'owner_created'
			AND lower(COALESCE("metadata"->>'category', '')) <> 'mcp' THEN 'delegation'
		WHEN "lead_id" IS NOT NULL THEN 'lead'
		ELSE NULL
	END
) STORED;

-- C. Indexes without blocking writes (CONCURRENTLY cannot run in the migrator's transaction).
CREATE INDEX CONCURRENTLY IF NOT EXISTS "tasks_org_work_kind_due_idx" ON "tasks" ("organization_id", "work_kind", "due_at");
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "tasks_checklist_planned_unique" ON "tasks" ("checklist_id", "planned_for") WHERE "checklist_id" IS NOT NULL AND "deleted_at" IS NULL;

-- D. A failed CONCURRENTLY build leaves an INVALID index that IF NOT EXISTS would then skip.
--    This must return 0 rows; if not: DROP INDEX CONCURRENTLY <name>; and run section C again.
SELECT c.relname AS invalid_index
FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
WHERE c.relname IN ('tasks_org_work_kind_due_idx', 'tasks_checklist_planned_unique') AND NOT i.indisvalid;
