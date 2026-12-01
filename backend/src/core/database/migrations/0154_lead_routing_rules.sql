-- Lead Routing Rules: first matching rule (by position) picks the agent for a new / escalated lead.
CREATE TABLE IF NOT EXISTS "lead_routing_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(200) NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "position" integer DEFAULT 0 NOT NULL,
  "triggers" jsonb DEFAULT '["lead_created"]'::jsonb NOT NULL,
  "when_filter" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "unless_filter" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "schedule" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "assign" jsonb NOT NULL,
  "override_owner" boolean DEFAULT false NOT NULL,
  "last_assigned_user_id" uuid,
  "hit_count" integer DEFAULT 0 NOT NULL,
  "last_hit_at" timestamp with time zone,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "lead_routing_rules_org_idx" ON "lead_routing_rules" ("organization_id", "position");
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN IF NOT EXISTS "routing_rule_id" uuid;
