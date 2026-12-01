-- 0382: email marketing (docs/email/tenant-domains-email-marketing-plan.md §B): templates, audiences,
-- campaigns, recipients, open / click / unsubscribe events, consent per address, and an email
-- channel on follow-up campaigns. Additive only.
CREATE TABLE IF NOT EXISTS "email_marketing_settings" (
  "organization_id" uuid PRIMARY KEY NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "business_name" varchar(255),
  "postal_address" text,
  "footer_note" text,
  "default_from_address_id" uuid,
  "send_rate_per_minute" integer DEFAULT 60 NOT NULL,
  "consent_mode" varchar(16) DEFAULT 'opt_out' NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(255) NOT NULL,
  "subject" varchar(255) DEFAULT '' NOT NULL,
  "preheader" varchar(255) DEFAULT '' NOT NULL,
  "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_templates_org_idx" ON "email_templates" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_audiences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(255) NOT NULL,
  "description" text,
  "source" varchar(16) DEFAULT 'filter' NOT NULL,
  "lead_query" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "filter_spec" jsonb DEFAULT null,
  "consent_mode" varchar(16),
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_audiences_org_idx" ON "email_audiences" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_audience_contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "audience_id" uuid NOT NULL REFERENCES "email_audiences"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "email" varchar(254) NOT NULL,
  "name" varchar(255),
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "fields" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_audience_contacts_uq" ON "email_audience_contacts" ("audience_id", "email");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_audience_contacts_org_idx" ON "email_audience_contacts" ("organization_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_contact_preferences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "email" varchar(254) NOT NULL,
  "status" varchar(16) NOT NULL,
  "source" varchar(32) DEFAULT 'manual' NOT NULL,
  "campaign_id" uuid,
  "reason" text,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_contact_preferences_uq" ON "email_contact_preferences" ("organization_id", "email");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_campaigns" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "name" varchar(255) NOT NULL,
  "status" varchar(16) DEFAULT 'draft' NOT NULL,
  "goal" text,
  "template_id" uuid REFERENCES "email_templates"("id") ON DELETE SET NULL,
  "subject" varchar(255) DEFAULT '' NOT NULL,
  "preheader" varchar(255) DEFAULT '' NOT NULL,
  "blocks" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "audience_id" uuid REFERENCES "email_audiences"("id") ON DELETE SET NULL,
  "from_address_id" uuid,
  "from_name" varchar(255),
  "reply_to" varchar(254),
  "links" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "scheduled_at" timestamp with time zone,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "last_test_at" timestamp with time zone,
  "last_error" text,
  "created_by_id" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_by_employee_id" uuid,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaigns_org_idx" ON "email_campaigns" ("organization_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaigns_status_idx" ON "email_campaigns" ("status");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_campaign_recipients" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "email_campaigns"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "lead_id" uuid REFERENCES "leads"("id") ON DELETE SET NULL,
  "email" varchar(254) NOT NULL,
  "name" varchar(255),
  "merge_data" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "token" varchar(48) NOT NULL,
  "status" varchar(16) DEFAULT 'pending' NOT NULL,
  "skip_reason" varchar(32),
  "error" text,
  "message_id" varchar(255),
  "sent_at" timestamp with time zone,
  "opened_at" timestamp with time zone,
  "open_count" integer DEFAULT 0 NOT NULL,
  "clicked_at" timestamp with time zone,
  "click_count" integer DEFAULT 0 NOT NULL,
  "unsubscribed_at" timestamp with time zone,
  "bounced_at" timestamp with time zone,
  "replied_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_campaign_recipients_uq" ON "email_campaign_recipients" ("campaign_id", "email");
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "email_campaign_recipients_token_uq" ON "email_campaign_recipients" ("token");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaign_recipients_status_idx" ON "email_campaign_recipients" ("campaign_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaign_recipients_org_sent_idx" ON "email_campaign_recipients" ("organization_id", "sent_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaign_recipients_message_idx" ON "email_campaign_recipients" ("message_id");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "email_campaign_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "campaign_id" uuid NOT NULL REFERENCES "email_campaigns"("id") ON DELETE CASCADE,
  "recipient_id" uuid REFERENCES "email_campaign_recipients"("id") ON DELETE CASCADE,
  "organization_id" uuid NOT NULL REFERENCES "organizations"("id") ON DELETE CASCADE,
  "type" varchar(16) NOT NULL,
  "url" text,
  "machine" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "email_campaign_events_campaign_idx" ON "email_campaign_events" ("campaign_id", "type");
--> statement-breakpoint
ALTER TABLE "followup_campaigns" ADD COLUMN IF NOT EXISTS "channel" varchar(16) DEFAULT 'whatsapp' NOT NULL;
--> statement-breakpoint
ALTER TABLE "followup_campaigns" ADD COLUMN IF NOT EXISTS "email_template_id" uuid;
