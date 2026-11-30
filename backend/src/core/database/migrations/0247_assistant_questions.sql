-- AI Agent: members ask the boss through their agent (question directives) and get the answer back.
ALTER TABLE "assistant_directives" ADD COLUMN IF NOT EXISTS "kind" text DEFAULT 'instruction' NOT NULL;
--> statement-breakpoint
ALTER TABLE "assistant_directives" ADD COLUMN IF NOT EXISTS "answer" jsonb;
