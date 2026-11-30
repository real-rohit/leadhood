-- 0381: send tenant mail through Amazon SES (port 443) instead of direct-to-MX (port 25 is blocked).
-- email_domains.ses_status = the SES identity state (BYODKIM with our DKIM key + custom MAIL FROM).
-- email_events = our send record + SES/SNS delivery, bounce and complaint events (rates per org/domain).
-- email_suppressions = the org's do-not-send list, checked before every outgoing mail.
-- email_send_counters = mails per org per UTC day (daily cap).
ALTER TABLE email_domains ADD COLUMN IF NOT EXISTS ses_status jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS email_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid REFERENCES organizations(id) ON DELETE CASCADE,
  domain varchar(253),
  type varchar(20) NOT NULL,
  recipient varchar(254) NOT NULL,
  message_id varchar(998),
  provider_message_id varchar(255),
  provider varchar(20) NOT NULL DEFAULT 'ses',
  bounce_type varchar(40),
  bounce_sub_type varchar(60),
  detail text,
  payload jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS email_events_org_occurred_idx ON email_events (organization_id, occurred_at);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS email_events_provider_msg_idx ON email_events (provider_message_id);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS email_events_dedupe_uidx ON email_events (provider_message_id, type, recipient);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS email_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  address varchar(254) NOT NULL,
  reason varchar(20) NOT NULL,
  detail text,
  event_id uuid REFERENCES email_events(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS email_suppressions_org_address_uidx ON email_suppressions (organization_id, address);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS email_send_counters (
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  day date NOT NULL,
  sent integer NOT NULL DEFAULT 0,
  PRIMARY KEY (organization_id, day)
);
