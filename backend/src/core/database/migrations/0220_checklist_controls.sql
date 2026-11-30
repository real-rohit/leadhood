-- 0220: Checklist Master owner controls — pause until, end date, skipped days, escalation, reminder. Additive.
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "paused_until" date;
--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "ends_on" date;
--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "skip_dates" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "escalate_to" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "remind_before_minutes" integer;
