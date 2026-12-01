-- WhatsApp group call recordings: one row per recording an agent posted in a group (group action
-- save_call_recording, or an old "call recording" operations form entry). A sweep matches each one to
-- the agent's phone call: duplicate (the phone app sent it too), attached (the phone missed it),
-- saved (no call on the phone; saved on the lead), or it waits / needs a number / has no lead. Additive.
CREATE TABLE IF NOT EXISTS "group_call_recordings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "group_id" uuid REFERENCES "whatsapp_groups"("id") ON DELETE SET NULL,
  "source" varchar(16) DEFAULT 'group' NOT NULL,
  "sender_phone" varchar(32),
  "sender_name" varchar(255),
  "user_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "customer_phone" varchar(16),
  "audio_message_id" varchar(128),
  "number_message_id" varchar(128),
  "message_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "submission_id" uuid,
  "storage_key" text NOT NULL,
  "mime_type" varchar(128),
  "file_name" varchar(512),
  "duration_seconds" integer,
  "posted_at" timestamp with time zone DEFAULT now() NOT NULL,
  "status" varchar(16) DEFAULT 'waiting' NOT NULL,
  "call_event_id" uuid,
  "note_id" uuid,
  "lead_id" uuid,
  "conversation_id" uuid,
  "error" text,
  "processed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "group_call_recordings_audio_msg_uidx"
  ON "group_call_recordings" ("organization_id", "audio_message_id") WHERE "audio_message_id" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "group_call_recordings_submission_uidx"
  ON "group_call_recordings" ("organization_id", "submission_id") WHERE "submission_id" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "group_call_recordings_org_posted_idx"
  ON "group_call_recordings" ("organization_id", "posted_at");
CREATE INDEX IF NOT EXISTS "group_call_recordings_open_idx"
  ON "group_call_recordings" ("status", "posted_at") WHERE "status" IN ('waiting', 'needs_number', 'no_agent', 'no_lead');
