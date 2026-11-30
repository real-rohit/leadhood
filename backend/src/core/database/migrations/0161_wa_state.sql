-- Task Engine Phase 2 · S5 (docs/task-engine-phase2-plan.md S5): short-lived WhatsApp reply state (daily numbering, processed messages, pending photo, undo, cooldown) with expiry. Additive only; new empty table.
CREATE TABLE IF NOT EXISTS "task_engine_wa_state" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
	"user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
	"kind" varchar(16) NOT NULL,
	"key" varchar(128) NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "task_engine_wa_state_unique" ON "task_engine_wa_state" ("organization_id", "user_id", "kind", "key");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "task_engine_wa_state_expires_idx" ON "task_engine_wa_state" ("expires_at");
