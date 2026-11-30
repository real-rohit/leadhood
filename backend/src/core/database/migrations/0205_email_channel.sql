-- Self-hosted email: our own MX (infra/mail-inbound) hands mail to the backend.
-- email_domains = domains we receive for (NULL org = platform domain, e.g. ventaiq.si)
-- email_addresses = sales@ / support@ / user mailboxes (createLeads → CRM inbox, mailboxEnabled → Mail page)
-- mailbox_messages = mail kept in a mailbox; email_inbound_logs = every mail handed over (spam release)
-- login_otps = one-time login codes (personal email or username@ventaiq.si)
-- Undo: DROP TABLE IF EXISTS "login_otps","email_inbound_logs","mailbox_messages","email_addresses","email_domains";
CREATE TABLE IF NOT EXISTS "email_domains" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid REFERENCES "organizations"("id") ON DELETE cascade,
  "domain" varchar(253) NOT NULL,
  "dkim_selector" varchar(63) NOT NULL,
  "dkim_private_key" text NOT NULL,
  "dkim_public_key" text NOT NULL,
  "relay" jsonb,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "email_domains_domain_uidx" ON "email_domains" ("domain");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_addresses" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "domain_id" uuid NOT NULL REFERENCES "email_domains"("id") ON DELETE cascade,
  "address" varchar(254) NOT NULL,
  "display_name" varchar(255),
  "user_id" uuid REFERENCES "users"("id") ON DELETE cascade,
  "create_leads" boolean DEFAULT false NOT NULL,
  "mailbox_enabled" boolean DEFAULT true NOT NULL,
  "forward_to" varchar(254),
  "forward_enabled" boolean DEFAULT false NOT NULL,
  "ai_mode" varchar(20) DEFAULT 'active' NOT NULL,
  "assigned_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "signature" text,
  "active" boolean DEFAULT true NOT NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "email_addresses_address_uidx" ON "email_addresses" ("address");
CREATE INDEX IF NOT EXISTS "email_addresses_org_idx" ON "email_addresses" ("organization_id");
CREATE INDEX IF NOT EXISTS "email_addresses_user_idx" ON "email_addresses" ("user_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "mailbox_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE cascade,
  "address_id" uuid NOT NULL REFERENCES "email_addresses"("id") ON DELETE cascade,
  "folder" varchar(20) DEFAULT 'inbox' NOT NULL,
  "direction" varchar(10) NOT NULL,
  "message_id_header" varchar(998),
  "in_reply_to" varchar(998),
  "references" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "thread_key" varchar(64),
  "from_address" varchar(254) NOT NULL,
  "from_name" varchar(255),
  "to" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "cc" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "subject" varchar(998),
  "text" text,
  "html" text,
  "html_key" varchar(512),
  "attachments" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "auth" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "spam_score" integer,
  "raw_key" varchar(512),
  "send_status" varchar(20),
  "send_error" text,
  "sent_by_user_id" uuid REFERENCES "users"("id") ON DELETE set null,
  "read_at" timestamp with time zone,
  "received_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "mailbox_messages_box_idx" ON "mailbox_messages" ("address_id","folder","received_at");
CREATE INDEX IF NOT EXISTS "mailbox_messages_msgid_idx" ON "mailbox_messages" ("message_id_header");
CREATE INDEX IF NOT EXISTS "mailbox_messages_thread_idx" ON "mailbox_messages" ("address_id","thread_key");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_inbound_logs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid REFERENCES "organizations"("id") ON DELETE cascade,
  "message_id_header" varchar(998),
  "mail_from" varchar(254),
  "from_address" varchar(254),
  "recipients" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "subject" varchar(998),
  "spam_score" integer,
  "status" varchar(20) NOT NULL,
  "detail" text,
  "payload" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "email_inbound_logs_org_created_idx" ON "email_inbound_logs" ("organization_id","created_at");
CREATE INDEX IF NOT EXISTS "email_inbound_logs_status_idx" ON "email_inbound_logs" ("status") WHERE "status" = 'spam';
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "login_otps" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "code_hash" varchar(128) NOT NULL,
  "sent_to" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "consumed_at" timestamp with time zone,
  "request_ip" varchar(64),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE INDEX IF NOT EXISTS "login_otps_user_created_idx" ON "login_otps" ("user_id","created_at");
