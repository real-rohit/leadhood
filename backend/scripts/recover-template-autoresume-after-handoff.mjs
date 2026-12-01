#!/usr/bin/env node
/**
 * recover-template-autoresume-after-handoff.mjs
 * ---------------------------------------------------------------------------
 * After human handoff / system pause, template-trigger auto-resume forced
 * ai_status back to `active`. AI kept chatting and escalation tasks auto-closed
 * as `agent_replied`.
 *
 * This recovery:
 *   1. Finds open leads where conversation is ACTIVE but still marked handoff
 *      (escalation_category=handoff and/or pause reason about handoff/process)
 *   2. Re-pauses AI (paused_by_system)
 *   3. Sets runtime salesMode=human_owned
 *   4. Reopens latest done escalation_follow_up task (if any), else creates one
 *
 * USAGE (from backend/, tunnel or prod DATABASE_URL):
 *   node --env-file=.env.host scripts/recover-template-autoresume-after-handoff.mjs
 *   node --env-file=.env.host scripts/recover-template-autoresume-after-handoff.mjs --execute
 *   node --env-file=.env.host scripts/recover-template-autoresume-after-handoff.mjs --org <uuid> --days 14 --execute
 *   node --env-file=.env.host scripts/recover-template-autoresume-after-handoff.mjs --phone 8107885287 --execute
 */
import pg from 'pg';
import { randomUUID } from 'crypto';

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const getVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const EXECUTE = hasFlag('--execute');
const ORG = getVal('--org', null);
const PHONE = getVal('--phone', null);
const DAYS = parseInt(getVal('--days', '14'), 10);
const LIMIT = parseInt(getVal('--limit', '200'), 10);
const DB_URL = process.env.DATABASE_URL;

if (!DB_URL) {
  console.error('❌ DATABASE_URL not set');
  process.exit(1);
}

const FIND_SQL = `
SELECT
  c.id AS conversation_id,
  c.organization_id,
  c.ai_status,
  c.escalation_category,
  c.ai_pause_reason,
  c.ai_paused_at,
  c.assigned_user_id AS conv_assignee,
  l.id AS lead_id,
  l.name AS lead_name,
  l.phone,
  l.assigned_user_id AS lead_assignee,
  ls.id AS lead_state_id,
  ls.runtime_context->>'salesMode' AS sales_mode,
  t.id AS task_id,
  t.status AS task_status,
  t.completed_reason AS task_completed_reason,
  t.assigned_to_id AS task_assignee
FROM conversations c
JOIN leads l
  ON l.conversation_id = c.id
 AND l.deleted_at IS NULL
 AND l.is_open = true
LEFT JOIN lead_states ls ON ls.lead_id = l.id
LEFT JOIN LATERAL (
  SELECT t.*
  FROM tasks t
  WHERE t.lead_id = l.id
    AND t.task_type = 'escalation_follow_up'
    AND t.deleted_at IS NULL
  ORDER BY t.created_at DESC
  LIMIT 1
) t ON true
WHERE c.deleted_at IS NULL
  AND c.ai_status = 'active'
  AND (
    c.escalation_category = 'handoff'
    OR c.ai_pause_reason ILIKE '%human handoff%'
    OR c.ai_pause_reason ILIKE '%handed off%'
    OR c.ai_pause_reason ILIKE '%Process %completed%'
    OR c.ai_pause_reason ILIKE '%AI Escalated%'
  )
  AND (
    c.ai_paused_at IS NULL
    OR c.ai_paused_at > now() - ($1::text || ' days')::interval
  )
  AND ($2::uuid IS NULL OR c.organization_id = $2::uuid)
  AND ($3::text IS NULL OR l.phone LIKE '%' || $3::text || '%')
  AND NOT EXISTS (
    SELECT 1 FROM tasks t2
    WHERE t2.lead_id = l.id
      AND t2.task_type = 'escalation_follow_up'
      AND t2.status IN ('todo', 'in_progress', 'blocked')
      AND t2.deleted_at IS NULL
  )
ORDER BY c.ai_paused_at DESC NULLS LAST
LIMIT $4
`;

async function main() {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();

  console.log('====================================================');
  console.log(
    ` RECOVER TEMPLATE AUTO-RESUME AFTER HANDOFF  —  mode: ${EXECUTE ? 'EXECUTE' : 'DRY-RUN'}`,
  );
  console.log(
    `  org: ${ORG || 'ALL'} | phone: ${PHONE || 'ALL'} | days: ${DAYS} | limit: ${LIMIT}`,
  );
  console.log('====================================================');

  const { rows } = await client.query(FIND_SQL, [String(DAYS), ORG, PHONE, LIMIT]);
  console.log(`\nFound ${rows.length} lead(s) to recover.\n`);

  for (const r of rows) {
    console.log(
      `  • ${String(r.phone || '').padEnd(12)} ${(r.lead_name || '?').slice(0, 24).padEnd(24)} ` +
        `cat=${String(r.escalation_category || '-').padEnd(10)} ` +
        `sales=${String(r.sales_mode || '-').padEnd(12)} ` +
        `task=${r.task_status || 'none'}/${r.task_completed_reason || '-'} ` +
        `"${String(r.ai_pause_reason || '').slice(0, 60)}"`,
    );
  }

  if (!EXECUTE) {
    console.log('\n(DRY-RUN) Nothing changed. Re-run with --execute to apply.');
    await client.end();
    return;
  }

  let ok = 0;
  for (const r of rows) {
    try {
      await client.query('BEGIN');

      const pauseReason =
        r.ai_pause_reason && String(r.ai_pause_reason).trim()
          ? r.ai_pause_reason
          : 'Recovered after template auto-resume overwrote human handoff pause.';

      await client.query(
        `UPDATE conversations
         SET ai_status = 'paused_by_system',
             ai_paused_at = coalesce(ai_paused_at, now()),
             ai_pause_reason = $2,
             escalation_category = coalesce(escalation_category, 'handoff'),
             ai_auto_resume_at = NULL,
             updated_at = now()
         WHERE id = $1`,
        [r.conversation_id, pauseReason],
      );

      if (r.lead_state_id) {
        await client.query(
          `UPDATE lead_states
           SET runtime_context = coalesce(runtime_context, '{}'::jsonb)
             || jsonb_build_object(
                  'salesMode', 'human_owned',
                  'recoveredFromTemplateAutoresume', true,
                  'recoveredFromTemplateAutoresumeAt', to_jsonb(now()::text)
                ),
               updated_at = now()
           WHERE id = $1`,
          [r.lead_state_id],
        );
      }

      const assignee =
        r.task_assignee || r.lead_assignee || r.conv_assignee || null;
      let taskId = r.task_id;

      if (r.task_id && r.task_status === 'done') {
        await client.query(
          `UPDATE tasks
           SET status = 'todo',
               completed_at = NULL,
               completed_reason = NULL,
               priority = 'urgent',
               assigned_to_id = coalesce(assigned_to_id, $2::uuid),
               updated_at = now(),
               metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
                 'reopenedFromTemplateAutoresume', true,
                 'reopenedAt', now()
               )
           WHERE id = $1`,
          [r.task_id, assignee],
        );
      } else {
        taskId = randomUUID();
        const title = `Follow up: ${r.lead_name || 'Lead'} — AI paused`;
        await client.query(
          `INSERT INTO tasks (
             id, organization_id, title, description, status, priority,
             assigned_to_id, lead_id, conversation_id, task_type, source,
             escalation_category, due_at, metadata, created_at, updated_at
           ) VALUES (
             $1, $2, $3, $4, 'todo', 'urgent',
             $5, $6, $7, 'escalation_follow_up', 'template_autoresume_recovery',
             coalesce($8, 'handoff'), now() + interval '30 minutes',
             jsonb_build_object(
               'recoveredFromTemplateAutoresume', true,
               'pausedAt', now(),
               'why', $4
             ),
             now(), now()
           )`,
          [
            taskId,
            r.organization_id,
            title,
            pauseReason,
            assignee,
            r.lead_id,
            r.conversation_id,
            r.escalation_category,
          ],
        );
      }

      await client.query(
        `INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata)
         VALUES ($1, $2, 'task_reopened', $3, $4::jsonb)`,
        [
          r.organization_id,
          r.lead_id,
          'Recovered handoff after template auto-resume — AI re-paused, task open for agent',
          JSON.stringify({
            conversationId: r.conversation_id,
            taskId,
            source: 'recover-template-autoresume-after-handoff',
          }),
        ],
      );

      await client.query('COMMIT');
      ok++;
      console.log(`  ✅ recovered ${r.phone} task=${taskId}`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.log(`  ❌ ${r.phone || r.lead_id} FAILED: ${e.message}`);
    }
  }

  console.log(`\nDone. Recovered: ${ok}/${rows.length}`);
  await client.end();
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
