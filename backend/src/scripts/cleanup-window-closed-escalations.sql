-- cleanup-window-closed-escalations.sql
-- Resumes AI and closes escalation tasks created by DoubleTick/Messenger
-- 24hr messaging-window-closed auto-escalation flood.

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
      escalation_category = 'window_closed'
      OR ai_pause_reason ILIKE '%window closed%'
      OR ai_pause_reason ILIKE '%24hr%doubletick%'
      OR ai_pause_reason ILIKE '%24hr%messenger%'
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
  WHERE status = 'todo'
    AND task_type = 'escalation_follow_up'
    AND (
      escalation_category = 'window_closed'
      OR description ILIKE '%window closed%'
      OR description ILIKE '%24hr%doubletick%'
      OR description ILIKE '%24hr%messenger%'
      OR lead_id IN (SELECT id FROM updated_leads)
    )
  RETURNING id
)
INSERT INTO lead_activities (id, organization_id, lead_id, type, description, created_at)
SELECT
  gen_random_uuid(),
  l.organization_id,
  l.id,
  'ai_resumed',
  'AI automation was resumed automatically (window-closed escalation cleanup).',
  now()
FROM leads l
WHERE l.conversation_id IN (SELECT id FROM updated_convs);

COMMIT;
