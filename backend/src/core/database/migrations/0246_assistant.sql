-- 0242: AI Agent (staff assistant) — owner/admin directives, who read them, and the chat. Additive.
CREATE TABLE IF NOT EXISTS "assistant_directives" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "created_by" uuid NOT NULL,
  "text" text NOT NULL,
  "audience" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "lead_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "priority" integer DEFAULT 0 NOT NULL,
  "starts_at" timestamp with time zone DEFAULT now() NOT NULL,
  "expires_at" timestamp with time zone,
  "status" text DEFAULT 'active' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_directives_org_status_idx" ON "assistant_directives" ("organization_id", "status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_directive_reads" (
  "directive_id" uuid NOT NULL REFERENCES "assistant_directives"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "seen_at" timestamp with time zone,
  "done_at" timestamp with time zone,
  PRIMARY KEY ("directive_id", "user_id")
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "role" text NOT NULL,
  "text" text DEFAULT '' NOT NULL,
  "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "llm" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "assistant_messages_user_idx" ON "assistant_messages" ("organization_id", "user_id", "created_at" DESC);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "assistant_memories" (
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "user_id" uuid NOT NULL,
  "summary" text DEFAULT '' NOT NULL,
  "facts" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "summarized_until" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  PRIMARY KEY ("organization_id", "user_id")
);
--> statement-breakpoint
ALTER TABLE "assistant_directives" ADD COLUMN IF NOT EXISTS "voice" jsonb;
