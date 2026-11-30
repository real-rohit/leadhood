-- Task Engine chain safety (docs/task-engine-chain-safety-plan.md): decision at a step (S5),
-- forms kept valid for tasks opened before they left a step (S2), and the chain change log (S3).
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "decision" jsonb;
--> statement-breakpoint
ALTER TABLE "process_steps" ADD COLUMN IF NOT EXISTS "retired_forms" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "process_template_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "template_id" uuid NOT NULL,
  "step_id" uuid,
  "step_key" varchar(64),
  "actor_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "via" varchar(16) DEFAULT 'web' NOT NULL,
  "action" varchar(32) NOT NULL,
  "before" jsonb,
  "after" jsonb,
  "effects" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "undone_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "process_template_changes_template_idx" ON "process_template_changes" ("template_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "process_template_changes_org_idx" ON "process_template_changes" ("organization_id", "created_at");
