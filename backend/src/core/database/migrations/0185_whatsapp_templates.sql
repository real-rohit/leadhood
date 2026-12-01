-- Official WhatsApp (DoubleTick) templates managed from the CRM: local copy + follow-up purpose,
-- variable mapping and auto-follow-up flag. Window-closed follow-ups send an approved one.
CREATE TABLE IF NOT EXISTS "whatsapp_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "whatsapp_instance_id" uuid NOT NULL REFERENCES "whatsapp_instances"("id") ON DELETE CASCADE,
  "provider_template_id" varchar(64),
  "name" varchar(512) NOT NULL,
  "language" varchar(16) NOT NULL,
  "category" varchar(32) NOT NULL,
  "status" varchar(32) DEFAULT 'PENDING' NOT NULL,
  "rejected_reason" text,
  "header_format" varchar(16),
  "header_text" text,
  "header_media_url" text,
  "body_text" text DEFAULT '' NOT NULL,
  "body_variables" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "footer_text" text,
  "buttons" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "purpose" varchar(40),
  "variable_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "auto_followup" boolean DEFAULT false NOT NULL,
  "created_in_crm" boolean DEFAULT false NOT NULL,
  "created_by_user_id" uuid,
  "last_synced_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_templates_instance_name_lang_uq" ON "whatsapp_templates" ("whatsapp_instance_id", "name", "language");
CREATE INDEX IF NOT EXISTS "whatsapp_templates_org_purpose_idx" ON "whatsapp_templates" ("organization_id", "purpose");

-- Paid template follow-ups: at most N per silence streak, at least G hours apart.
ALTER TABLE "nurture_channel_settings" ADD COLUMN IF NOT EXISTS "template_followup_max_per_silence" integer DEFAULT 2 NOT NULL;
ALTER TABLE "nurture_channel_settings" ADD COLUMN IF NOT EXISTS "template_followup_gap_hours" integer DEFAULT 48 NOT NULL;
