-- backfill-false-escalations.sql
-- Resumes all conversations, leads, and escalation tasks that were falsely escalated by the system stuck scanner message.

BEGIN;

WITH updated_convs AS (
  UPDATE conversations
  SET 
    ai_status = 'active',
    ai_paused_at = null,
    ai_paused_by = null,
    ai_pause_reason = null,
    escalation_category = null,
    escalated_at = null,
    ai_auto_resume_at = null,
    updated_at = now()
  WHERE ai_status = 'paused_by_system'
    AND (
      ai_pause_reason ILIKE '%re-queue%'
      OR ai_pause_reason ILIKE '%requeue%'
      OR ai_pause_reason ILIKE '%system error%'
      OR ai_pause_reason ILIKE '%conversation flow%'
      OR ai_pause_reason ILIKE '%failure in the AI%'
      OR ai_pause_reason ILIKE '%communication breakdown%'
      OR ai_pause_reason ILIKE '%missed turn%'
      OR ai_pause_reason ILIKE '%missed communication%'
    )
  RETURNING id, organization_id
),
updated_leads AS (
  UPDATE leads
  SET 
    review_status = 'resolved',
    updated_at = now()
  WHERE conversation_id IN (SELECT id FROM updated_convs)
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
  'ai_resumed',
  'AI automation was resumed automatically (stuck scanner false escalation cleanup).',
  now()
FROM leads l
WHERE l.conversation_id IN (SELECT id FROM updated_convs);

COMMIT;
