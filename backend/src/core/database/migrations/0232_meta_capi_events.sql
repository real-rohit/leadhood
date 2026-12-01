-- Conversions API: one row per (lead, channel, funnel milestone) sent to Meta, so each event goes
-- out once (Meta does not deduplicate Business Messaging events) and failures are retried.
CREATE TABLE IF NOT EXISTS meta_capi_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  channel varchar(16) NOT NULL,
  milestone varchar(16) NOT NULL,
  event_name varchar(64) NOT NULL,
  event_time timestamptz NOT NULL,
  status varchar(16) NOT NULL DEFAULT 'sent',
  attempts integer NOT NULL DEFAULT 1,
  error text,
  sent_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS meta_capi_events_lead_uidx
  ON meta_capi_events (organization_id, lead_id, channel, milestone);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS meta_capi_events_org_created_idx
  ON meta_capi_events (organization_id, created_at);
