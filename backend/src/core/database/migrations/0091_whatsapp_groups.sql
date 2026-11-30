CREATE TABLE IF NOT EXISTS "whatsapp_groups" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "whatsapp_instance_id" uuid NOT NULL REFERENCES "whatsapp_instances"("id") ON DELETE cascade,
  "provider_instance_id" varchar(255) NOT NULL,
  "group_jid" varchar(255) NOT NULL,
  "subject" varchar(512) NOT NULL DEFAULT '',
  "description" text,
  "picture_url" varchar(2048),
  "owner_jid" varchar(255),
  "we_are_admin" boolean NOT NULL DEFAULT false,
  "participant_count" integer NOT NULL DEFAULT 0,
  "last_message_at" timestamp with time zone,
  "last_message_preview" varchar(512),
  "unread_count" integer NOT NULL DEFAULT 0,
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_groups_org_inst_jid_uidx"
  ON "whatsapp_groups" ("organization_id", "provider_instance_id", "group_jid");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_groups_org_admin_idx"
  ON "whatsapp_groups" ("organization_id", "we_are_admin", "last_message_at");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "whatsapp_group_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "group_id" uuid NOT NULL REFERENCES "whatsapp_groups"("id") ON DELETE cascade,
  "provider_message_id" varchar(255) NOT NULL,
  "sender_jid" varchar(255),
  "sender_phone" varchar(50),
  "sender_name" varchar(255),
  "from_me" boolean NOT NULL DEFAULT false,
  "content" text NOT NULL DEFAULT '',
  "message_type" varchar(50) NOT NULL DEFAULT 'text',
  "media_url" varchar(2048),
  "metadata" jsonb DEFAULT '{}'::jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "whatsapp_group_messages_group_pmid_uidx"
  ON "whatsapp_group_messages" ("group_id", "provider_message_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "whatsapp_group_messages_group_created_idx"
  ON "whatsapp_group_messages" ("group_id", "created_at");
