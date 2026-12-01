-- 0222: Teams look after steps / checklists / forms, with a daily capacity and shift. Additive.
ALTER TABLE "work_teams" ADD COLUMN IF NOT EXISTS "handles" jsonb DEFAULT '{"stepIds":[],"checklistIds":[],"formIds":[]}'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_teams" ADD COLUMN IF NOT EXISTS "daily_capacity" integer;
--> statement-breakpoint
ALTER TABLE "work_teams" ADD COLUMN IF NOT EXISTS "shift" varchar(40);
