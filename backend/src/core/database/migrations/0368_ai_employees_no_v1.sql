-- 0368: AI Employees v1 is gone (2026-11-11): every employee runs on the v2 engine. A row still on
-- phase 'v1' starts 7 days of shadow probation (a no-op on prod: no v1 rows are left). The column
-- keeps its type; only the default moves off 'v1'.
UPDATE "ai_employees" SET "phase" = 'shadow', "shadow_until" = now() + interval '7 days' WHERE "phase" = 'v1';
--> statement-breakpoint
ALTER TABLE "ai_employees" ALTER COLUMN "phase" SET DEFAULT 'shadow';
