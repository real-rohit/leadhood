-- FMS building blocks: step "done when" gate, verify step, child chains, records board columns. Additive only.
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "gate" jsonb;
--> statement-breakpoint
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "verify" jsonb;
--> statement-breakpoint
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "child_chains" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "process_templates" ADD COLUMN IF NOT EXISTS "board_columns" jsonb DEFAULT '[]'::jsonb NOT NULL;
