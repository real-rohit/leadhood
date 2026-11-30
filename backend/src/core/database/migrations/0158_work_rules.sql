-- Task Engine Phase 2 · S1 (docs/task-engine-phase2-plan.md §3.2): one work model on tasks, proof, per-step "Not required" mode, chain item label. Additive only.
-- work_kind is generated from columns every insert path already sets, so no writer has to change. checklist / material / delegation task types are reserved for later slices.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "work_kind" varchar(16) GENERATED ALWAYS AS (
	CASE
		WHEN "task_type" IN ('fms', 'help_slip', 'checklist', 'material', 'delegation') THEN "task_type"
		WHEN "task_type" = 'human_owned_follow_up' AND "source" = 'owner_created'
			AND lower(COALESCE("metadata"->>'category', '')) <> 'mcp' THEN 'delegation'
		WHEN "lead_id" IS NOT NULL THEN 'lead'
		ELSE NULL
	END
) STORED;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "proof_type" varchar(16);
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "proof" jsonb;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_org_work_kind_due_idx" ON "tasks" ("organization_id", "work_kind", "due_at");
--> statement-breakpoint
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "skip_mode" varchar(16) DEFAULT 'allowed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "subject_label" varchar(64);
