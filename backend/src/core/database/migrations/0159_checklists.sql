-- Task Engine Phase 2 · S2 (docs/task-engine-phase2-plan.md §3.2): Checklist Master — repeating work the system creates by the calendar. Additive only.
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
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "checklist_templates_org_idx" ON "checklist_templates" ("organization_id");
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "checklist_id" uuid;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "planned_for" date;
--> statement-breakpoint
-- One live occurrence per checklist per day; a deleted one can be made again.
CREATE UNIQUE INDEX IF NOT EXISTS "tasks_checklist_planned_unique" ON "tasks" ("checklist_id", "planned_for") WHERE "checklist_id" IS NOT NULL AND "deleted_at" IS NULL;
