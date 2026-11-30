-- Tasks card "N calls with this lead": count call log rows per (corrected) lead fast.
CREATE INDEX IF NOT EXISTS "agent_phone_call_events_org_lead_idx" ON "agent_phone_call_events" ("organization_id", (COALESCE("corrected_lead_id", "lead_id")));
