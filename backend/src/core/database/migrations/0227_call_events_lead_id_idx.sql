-- Call Report "leads with calls" matches events by plain lead_id OR conversation_id; the existing
-- lead index is on COALESCE(corrected_lead_id, lead_id), so each conversation scanned all events
-- (>60s, 504). Built CONCURRENTLY on prod by hand on 2026-10-30; 60s -> 0.9s.
CREATE INDEX IF NOT EXISTS agent_phone_call_events_org_lead_id_idx
ON agent_phone_call_events (organization_id, lead_id) WHERE lead_id IS NOT NULL;
