ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "recurrence_rule" jsonb;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "recurrence_parent_id" uuid;
--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "occurrence_index" varchar(16);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "tasks_recurrence_parent_idx" ON "tasks" USING btree ("recurrence_parent_id");
