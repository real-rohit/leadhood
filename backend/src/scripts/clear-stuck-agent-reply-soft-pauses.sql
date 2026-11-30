-- clear-stuck-agent-reply-soft-pauses.sql
-- Clears leftover soft pauses after agent reply where AI never auto-resumed
-- (common on passive/disabled channels). These show as Escalation / SLA breach
-- with no open task.
--
-- Safe: only matches agent-reply soft pause reason, null category, null escalated_at.
-- Also closes false escalation tasks that startup_backfill created for those leftovers.

BEGIN;

WITH stuck AS (
  SELECT c.id AS conversation_id, c.organization_id, l.id AS lead_id
  FROM conversations c
  INNER JOIN leads l
    ON l.conversation_id = c.id
   AND l.deleted_at IS NULL
  WHERE c.deleted_at IS NULL
    AND c.ai_status = 'paused_by_human'
    AND c.ai_auto_resume_at IS NULL
    AND c.escalation_category IS NULL
    AND c.escalated_at IS NULL
    AND c.ai_pause_reason LIKE 'Agent replied — AI auto-resumes%'
),
updated_convs AS (
  UPDATE conversations c
  SET
    ai_status = 'active',
    ai_paused_at = NULL,
    ai_paused_by = NULL,
    ai_pause_reason = NULL,
    ai_auto_resume_at = NULL,
    updated_at = NOW()
  FROM stuck s
  WHERE c.id = s.conversation_id
  RETURNING c.id, s.organization_id, s.lead_id
),
closed_tasks AS (
  UPDATE tasks t
  SET
    status = 'done',
    completed_at = NOW(),
    completed_reason = 'ai_resumed',
    updated_at = NOW()
  WHERE t.deleted_at IS NULL
    AND t.status IN ('todo', 'in_progress', 'blocked')
    AND t.source = 'startup_backfill'
    AND t.description LIKE 'Agent replied — AI auto-resumes%'
  RETURNING t.id, t.lead_id, t.organization_id
),
act_resume AS (
  INSERT INTO lead_activities (id, organization_id, lead_id, type, description, created_at)
  SELECT
    gen_random_uuid(),
    u.organization_id,
    u.lead_id,
    'ai_resumed',
    'Cleared leftover soft AI pause after agent reply (passive/failed auto-resume cleanup).',
    NOW()
  FROM updated_convs u
  RETURNING id
),
act_tasks AS (
  INSERT INTO lead_activities (id, organization_id, lead_id, type, description, metadata, created_at)
  SELECT
    gen_random_uuid(),
    c.organization_id,
    c.lead_id,
    'task_completed',
    'Closed false soft-pause backfill task (agent-reply auto-resume leftover).',
    jsonb_build_object('taskId', c.id, 'reason', 'ai_resumed'),
    NOW()
  FROM closed_tasks c
  RETURNING id
)
SELECT
  (SELECT COUNT(*) FROM updated_convs) AS conversations_cleared,
  (SELECT COUNT(*) FROM closed_tasks) AS false_tasks_closed;

COMMIT;
