-- Follow-up monitor (summary + cold leads) takes each conversation's latest external message with
-- DISTINCT ON (conversation_id) ORDER BY created_at DESC; without this order it sorted every message
-- (8-11s). Built CONCURRENTLY on prod by hand on 2026-10-30.
CREATE INDEX IF NOT EXISTS messages_live_external_org_conv_recent_idx
ON messages (organization_id, conversation_id, created_at DESC)
WHERE deleted_at IS NULL AND is_internal = false;
