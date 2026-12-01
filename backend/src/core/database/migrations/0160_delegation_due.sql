-- Task Engine Phase 2 · S3 (docs/task-engine-phase2-plan.md §3.2): due-date changes drive the delegation colour. Additive; constant default = no table rewrite.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "original_due_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "due_change_count" smallint DEFAULT 0 NOT NULL;
