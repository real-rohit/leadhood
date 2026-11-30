-- backfill-passive-instance-owners.sql
-- Assigns unassigned leads/conversations to the WhatsApp instance owner when
-- the conversation's first message came from a passive instance with owned_by_user_id.
-- Fixes outbound-first leads that were created before assignment ran on fromMe.

BEGIN;

WITH first_msg AS (
  SELECT DISTINCT ON (m.conversation_id)
    m.conversation_id,
    m.organization_id,
    m.metadata->>'providerInstanceId' AS provider_instance_id
  FROM messages m
  WHERE m.deleted_at IS NULL
  ORDER BY m.conversation_id, m.created_at ASC
),
owned_passive AS (
  SELECT
    fm.conversation_id,
    fm.organization_id,
    wi.owned_by_user_id,
    wi.name AS instance_name
  FROM first_msg fm
  JOIN whatsapp_instances wi
    ON wi.provider_instance_id = fm.provider_instance_id
   AND wi.organization_id = fm.organization_id
  WHERE wi.ai_mode = 'passive'
    AND wi.owned_by_user_id IS NOT NULL
),
updated_conversations AS (
  UPDATE conversations c
  SET
    assigned_user_id = op.owned_by_user_id,
    updated_at = now()
  FROM owned_passive op
  WHERE c.id = op.conversation_id
    AND c.organization_id = op.organization_id
    AND c.assigned_user_id IS NULL
  RETURNING c.id, c.organization_id, c.assigned_user_id
),
updated_leads AS (
  UPDATE leads l
  SET
    assigned_user_id = op.owned_by_user_id,
    updated_at = now()
  FROM owned_passive op
  WHERE l.conversation_id = op.conversation_id
    AND l.organization_id = op.organization_id
    AND l.deleted_at IS NULL
    AND l.assigned_user_id IS NULL
  RETURNING l.id, l.organization_id, l.assigned_user_id, l.conversation_id
),
inserted_activities AS (
  INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata)
  SELECT
    ul.organization_id,
    ul.id,
    'lead_assigned',
    'Lead automatically assigned to instance owner (backfill).',
    jsonb_build_object(
      'source', 'passive_instance_backfill',
      'assignedUserId', ul.assigned_user_id
    )
  FROM updated_leads ul
  RETURNING id
)
SELECT
  (SELECT COUNT(*) FROM updated_conversations) AS conversations_updated,
  (SELECT COUNT(*) FROM updated_leads) AS leads_updated,
  (SELECT COUNT(*) FROM inserted_activities) AS activities_inserted;

COMMIT;
