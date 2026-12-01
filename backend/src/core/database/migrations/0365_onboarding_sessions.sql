-- 0365: Agent-led onboarding — one session per owner per org (current step, draft answers, a change
-- waiting for a yes, recent turns) and the log of every change it wrote (for undo). Additive only.
CREATE TABLE IF NOT EXISTS "onboarding_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "current_step" text,
  "draft" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "pending_confirm" jsonb,
  "transcript" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "channel" text DEFAULT 'web' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "onboarding_sessions_user_uidx" ON "onboarding_sessions" ("organization_id", "user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "onboarding_changes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "session_id" uuid NOT NULL REFERENCES "onboarding_sessions"("id") ON DELETE CASCADE,
  "step" text NOT NULL,
  "field" text NOT NULL,
  "before" text,
  "after" text,
  "changed_by" uuid NOT NULL,
  "channel" text DEFAULT 'web' NOT NULL,
  "undone_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "onboarding_changes_session_idx" ON "onboarding_changes" ("organization_id", "session_id", "created_at");
