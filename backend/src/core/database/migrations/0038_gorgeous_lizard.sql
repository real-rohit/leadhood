-- Catch-up migration: settings + embedding columns.
-- Idempotent: safe on prod (partially migrated), fresh install (0000→0037), and local.
-- Do NOT re-add cached_tokens (0037) or escalation_rules changes (0035).

ALTER TABLE "process_definitions" ADD COLUMN IF NOT EXISTS "settings" jsonb DEFAULT '{"onProcessComplete":"handoff_with_closing"}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "testimonials" ADD COLUMN IF NOT EXISTS "embedding" vector(3072);--> statement-breakpoint
ALTER TABLE "case_studies" ADD COLUMN IF NOT EXISTS "embedding" vector(3072);--> statement-breakpoint
ALTER TABLE "competitor_battlecards" ADD COLUMN IF NOT EXISTS "embedding" vector(3072);
