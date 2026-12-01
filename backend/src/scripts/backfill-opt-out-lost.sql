-- backfill-opt-out-lost.sql
-- Transitions all opted-out leads (STOP) directly to the Lost stage, resolves reviewStatus, and closes their escalation tasks.

BEGIN;

WITH opted_out_convs AS (
  SELECT id FROM conversations 
  WHERE ai_status = 'paused_by_system' 
    AND ai_pause_reason = 'Customer opted out.'
),
updated_leads AS (
  UPDATE leads
  SET 
    stage_id = 'aad31968-aaf3-4f57-bcfd-a77ee9a29255', -- Lost stage ID
    review_status = 'resolved',
    updated_at = now()
  WHERE conversation_id IN (SELECT id FROM opted_out_convs)
  RETURNING id, organization_id
),
updated_tasks AS (
  UPDATE tasks
  SET 
    status = 'done',
    updated_at = now()
  WHERE lead_id IN (SELECT id FROM updated_leads)
    AND task_type = 'escalation_follow_up'
    AND status = 'todo'
  RETURNING id
)
INSERT INTO lead_activities (id, organization_id, lead_id, type, description, created_at)
SELECT 
  gen_random_uuid(),
  l.organization_id,
  l.id,
  'stage_change',
  'Lead stage automatically changed to "Lost" because the customer opted out (STOP).',
  now()
FROM leads l
WHERE l.conversation_id IN (SELECT id FROM opted_out_convs);

COMMIT;
