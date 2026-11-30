-- 0189: plan the next step before it starts, a daily limit per step, and "I'm doing it" on shared tasks. Additive.
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "planning" jsonb;
--> statement-breakpoint
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "daily_limit" integer;
--> statement-breakpoint
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "claim_hours" integer;
--> statement-breakpoint
-- Planned work opens on its day; the scheduler finds it by date.
CREATE INDEX IF NOT EXISTS "tasks_planned_for_idx" ON "tasks" ("organization_id", "planned_for") WHERE "planned_for" IS NOT NULL AND "checklist_id" IS NULL;
