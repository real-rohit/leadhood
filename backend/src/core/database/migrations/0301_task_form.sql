-- 0301: any task / checklist can carry an Ops Form (Done = fill it). Additive.
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "form_id" uuid;--> statement-breakpoint
ALTER TABLE "tasks" ADD COLUMN IF NOT EXISTS "form_prefill" jsonb;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "form_id" uuid;--> statement-breakpoint
ALTER TABLE "checklist_templates" ADD COLUMN IF NOT EXISTS "form_prefill" jsonb;
