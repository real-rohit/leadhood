-- One physical call = one row: the CallLog row remembers the hangup ("live")
-- entry it absorbed, so a live entry is never stored twice.
ALTER TABLE "agent_phone_call_events" ADD COLUMN IF NOT EXISTS "live_fingerprint" varchar(256);
CREATE INDEX IF NOT EXISTS agent_phone_call_events_org_user_live_fp_idx
  ON agent_phone_call_events (organization_id, user_id, live_fingerprint)
  WHERE live_fingerprint IS NOT NULL;
