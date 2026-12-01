-- Support desk: WhatsApp support groups for tenant workspaces, escalations that need a code change
-- (owner approval → FixBot), their Q&A notes, and the FixBot job log shown on the Leadhood desk.
CREATE TABLE IF NOT EXISTS "support_escalations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "platform_org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "tenant_org_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "support_group_id" uuid REFERENCES "whatsapp_groups"("id") ON DELETE SET NULL,
  "reporter_name" varchar(200),
  "reporter_phone" varchar(32),
  "source_message_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "title" varchar(300) NOT NULL,
  "summary" text NOT NULL,
  "bot_findings" text,
  "user_impact" text,
  "suggested_priority" varchar(16),
  "priority" varchar(16),
  "status" varchar(24) DEFAULT 'researching' NOT NULL,
  "analysis" jsonb,
  "approval_message_id" varchar(100),
  "decided_by_user_id" uuid,
  "decided_by_name" varchar(200),
  "decided_via" varchar(16),
  "decision_note" text,
  "decided_at" timestamp with time zone,
  "fix_job_id" varchar(64),
  "fix_result" text,
  "fixed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "support_escalations_status_idx" ON "support_escalations" ("status", "created_at");
CREATE INDEX IF NOT EXISTS "support_escalations_tenant_idx" ON "support_escalations" ("tenant_org_id", "created_at");
CREATE INDEX IF NOT EXISTS "support_escalations_approval_msg_idx" ON "support_escalations" ("approval_message_id");

CREATE TABLE IF NOT EXISTS "support_escalation_notes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "escalation_id" uuid NOT NULL REFERENCES "support_escalations"("id") ON DELETE CASCADE,
  "kind" varchar(16) NOT NULL,
  "via" varchar(16) NOT NULL,
  "author_user_id" uuid,
  "author_name" varchar(200),
  "body" text NOT NULL,
  "wa_message_id" varchar(100),
  "answered" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "support_escalation_notes_esc_idx" ON "support_escalation_notes" ("escalation_id", "created_at");
CREATE INDEX IF NOT EXISTS "support_escalation_notes_open_idx" ON "support_escalation_notes" ("kind", "answered");

CREATE TABLE IF NOT EXISTS "fixbot_jobs" (
  "id" varchar(64) PRIMARY KEY NOT NULL,
  "root" varchar(64),
  "kind" varchar(16) DEFAULT 'fix' NOT NULL,
  "status" varchar(16) DEFAULT 'running' NOT NULL,
  "topic" text,
  "result" text,
  "escalation_id" uuid REFERENCES "support_escalations"("id") ON DELETE SET NULL,
  "message_count" integer DEFAULT 0 NOT NULL,
  "started_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ended_at" timestamp with time zone,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "fixbot_jobs_started_idx" ON "fixbot_jobs" ("started_at");
