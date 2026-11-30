-- 0239: Team role powers — see the team's work, reassign, decide, fill for the team. Additive.
ALTER TABLE "work_team_roles" ADD COLUMN IF NOT EXISTS "sees_team_work" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_team_roles" ADD COLUMN IF NOT EXISTS "can_reassign" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_team_roles" ADD COLUMN IF NOT EXISTS "can_decide" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "work_team_roles" ADD COLUMN IF NOT EXISTS "can_fill_for_team" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
UPDATE "work_team_roles" SET "sees_team_work" = true, "can_reassign" = true, "can_decide" = true, "can_fill_for_team" = true
  WHERE "key" IN ('supervisor', 'manager') AND "deleted_at" IS NULL;
--> statement-breakpoint
UPDATE "work_team_roles" SET "sees_team_work" = true, "can_decide" = true
  WHERE "key" = 'pc' AND "deleted_at" IS NULL;
