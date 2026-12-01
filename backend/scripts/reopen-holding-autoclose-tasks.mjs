#!/usr/bin/env node
/**
 * reopen-holding-autoclose-tasks.mjs
 * ---------------------------------------------------------------------------
 * System / holding / silence-followup outbounds were incorrectly completing
 * escalation tasks as `agent_replied` while AI stayed paused. Reopen when:
 *   - task is done with completed_reason = agent_replied
 *   - conversation is still paused (needs human)
 *   - lead is open (not won/lost)
 *   - no REAL human agent reply after pause
 *   - completion coincided with a system/followup/holding outbound (±3s)
 *     OR task was closed within 30s of create (classic holding autoclose)
 *
 * USAGE (from backend/):
 *   node --env-file=.env.host scripts/reopen-holding-autoclose-tasks.mjs
 *   node --env-file=.env.host scripts/reopen-holding-autoclose-tasks.mjs --execute
 *   node --env-file=.env.host scripts/reopen-holding-autoclose-tasks.mjs --org <uuid> --execute
 */
import pg from 'pg';

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const getVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const EXECUTE = hasFlag('--execute');
const ORG = getVal('--org', null);
const LIMIT = parseInt(getVal('--limit', '2000'), 10);
const DB_URL = process.env.DATABASE_URL;

if (!DB_URL) {
  console.error('❌ DATABASE_URL not set');
  process.exit(1);
}

const FIND_SQL = `
WITH candidates AS (
  SELECT
    t.id AS task_id,
    t.organization_id,
    t.lead_id,
    t.conversation_id,
    t.title,
    t.created_at AS task_created,
    t.completed_at,
    c.ai_status,
    c.ai_paused_at,
    c.escalation_category,
    left(coalesce(c.ai_pause_reason, ''), 80) AS pause_reason,
    l.name AS lead_name,
    CASE
      WHEN t.completed_at - t.created_at < interval '30 seconds'
        THEN 'holding_fast_close'
      ELSE 'system_outbound_close'
    END AS reopen_reason
  FROM tasks t
  JOIN conversations c ON c.id = t.conversation_id
  JOIN leads l ON l.id = t.lead_id AND l.deleted_at IS NULL AND l.is_open = true
  LEFT JOIN lead_stages ls ON ls.id = l.stage_id
  WHERE t.task_type = 'escalation_follow_up'
    AND t.status = 'done'
    AND t.completed_reason = 'agent_replied'
    AND t.deleted_at IS NULL
    AND t.completed_at IS NOT NULL
    AND c.deleted_at IS NULL
    AND c.ai_status IN ('paused_by_system', 'paused_by_human')
    AND c.ai_auto_resume_at IS NULL
    AND ($1::uuid IS NULL OR t.organization_id = $1::uuid)
    AND NOT (
      lower(coalesce(ls.name, '')) LIKE '%won%'
      OR lower(coalesce(ls.name, '')) LIKE '%lost%'
    )
    AND (
      t.completed_at - t.created_at < interval '30 seconds'
      OR EXISTS (
        SELECT 1 FROM messages m
        WHERE m.conversation_id = c.id
          AND m.deleted_at IS NULL
          AND m.sender_type = 'user'
          AND abs(extract(epoch from (m.created_at - t.completed_at))) < 3
          AND (
            coalesce(m.metadata->>'sentBy', '') IN ('system', 'system_agent')
            OR coalesce(m.metadata->>'isFollowup', '') = 'true'
            OR coalesce(m.metadata->>'isEscalationHolding', '') = 'true'
          )
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM messages m
      WHERE m.conversation_id = c.id
        AND m.deleted_at IS NULL
        AND m.created_at > coalesce(c.ai_paused_at, c.escalated_at, t.created_at)
        AND m.sender_type = 'user'
        AND m.is_internal = false
        AND coalesce(m.metadata->>'sentBy', '') NOT IN ('system', 'system_agent')
        AND coalesce(m.metadata->>'isEscalationHolding', '') <> 'true'
        AND coalesce(m.metadata->>'isFollowup', '') <> 'true'
    )
    AND NOT EXISTS (
      SELECT 1 FROM tasks t2
      WHERE t2.lead_id = t.lead_id
        AND t2.task_type = 'escalation_follow_up'
        AND t2.status IN ('todo', 'in_progress', 'blocked')
        AND t2.deleted_at IS NULL
    )
  ORDER BY t.completed_at DESC
  LIMIT $2
)
SELECT * FROM candidates;
`;

async function main() {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();

  console.log('====================================================');
  console.log(
    ` REOPEN SYSTEM-AUTOCLOSE TASKS  —  mode: ${EXECUTE ? 'EXECUTE' : 'DRY-RUN'}`,
  );
  console.log(`  org: ${ORG || 'ALL'} | limit: ${LIMIT}`);
  console.log('====================================================');

  const { rows } = await client.query(FIND_SQL, [ORG, LIMIT]);
  console.log(`\nFound ${rows.length} task(s) to reopen.\n`);

  for (const r of rows) {
    const closedIn = Math.round(
      (new Date(r.completed_at) - new Date(r.task_created)) / 1000,
    );
    console.log(
      `  • ${r.task_id}  lead=${(r.lead_name || '?').slice(0, 28).padEnd(28)}  cat=${String(r.escalation_category || '-').padEnd(12)}  ` +
        `closed_in=${closedIn}s  via=${r.reopen_reason}  reason="${r.pause_reason}"`,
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
      await client.query(
        `UPDATE tasks
         SET status = 'todo',
             completed_at = NULL,
             completed_reason = NULL,
             updated_at = now(),
             metadata = coalesce(metadata, '{}'::jsonb) || jsonb_build_object(
               'reopenedFromSystemAutoclose', true,
               'reopenedAt', now(),
               'reopenReason', $2::text
             )
         WHERE id = $1`,
        [r.task_id, r.reopen_reason],
      );
      if (r.lead_id) {
        await client.query(
          `INSERT INTO lead_activities (organization_id, lead_id, type, description, metadata)
           VALUES ($1, $2, 'task_reopened', $3, $4::jsonb)`,
          [
            r.organization_id,
            r.lead_id,
            'Escalation task reopened — was auto-closed by system/followup/holding outbound',
            JSON.stringify({
              taskId: r.task_id,
              source: 'reopen-holding-autoclose-tasks',
              reopenReason: r.reopen_reason,
            }),
          ],
        );
      }
      await client.query('COMMIT');
      ok++;
      console.log(`  ✅ reopened ${r.task_id}`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.log(`  ❌ ${r.task_id} FAILED: ${e.message}`);
    }
  }

  console.log(`\nDone. Reopened: ${ok}/${rows.length}`);
  await client.end();
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
