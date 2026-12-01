-- Group actions: one row per draft the AI worked on in a WhatsApp group (collecting → asking →
-- confirming → saved / failed / cancelled / undone), with what it read and what it saved. Additive.
CREATE TABLE IF NOT EXISTS "group_action_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" uuid REFERENCES "whatsapp_groups"("id") ON DELETE CASCADE,
  "sender_phone" varchar(32),
  "sender_name" varchar(255),
  "action_type" varchar(32) NOT NULL,
  "form_id" uuid,
  "status" varchar(16) DEFAULT 'collecting' NOT NULL,
  "fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "result" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error" text,
  "message_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "group_action_runs_org_group_idx"
  ON "group_action_runs" ("organization_id", "group_id", "created_at");
