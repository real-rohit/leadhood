-- AI Agent refusals: turns where the agent said it cannot / had no tool / gave no answer, for the super admin page.
CREATE TABLE IF NOT EXISTS "agent_refusals" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "ask" text NOT NULL,
  "reply" text NOT NULL,
  "category" varchar(32) NOT NULL,
  "reason" text,
  "missing_tool" varchar(120),
  "tools_used" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "fingerprint" varchar(200) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_refusals_created_idx" ON "agent_refusals" ("created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_refusals_fingerprint_idx" ON "agent_refusals" ("fingerprint");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "agent_refusals_org_idx" ON "agent_refusals" ("organization_id", "created_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "agent_refusal_groups" (
  "fingerprint" varchar(200) PRIMARY KEY NOT NULL,
  "status" varchar(16) DEFAULT 'new' NOT NULL,
  "note" text,
  "updated_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
