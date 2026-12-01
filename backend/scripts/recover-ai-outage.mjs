#!/usr/bin/env node
/**
 * recover-ai-outage.mjs
 * ---------------------------------------------------------------------------
 * One-off / reusable recovery tool for conversations that were escalated
 * (AI paused) purely because the AI provider was unavailable during an outage.
 *
 * For each affected conversation it:
 *   1. Soft-deletes the (undelivered) escalation "holding" message(s) so the AI
 *      does not get confused by its own "a human will connect" promise on resume.
 *   2. Resumes the AI (mirrors InboxService.resumeAi DB effects):
 *        - conversation -> active, clears pause/escalation fields
 *        - completes the open escalation_follow_up task
 *        - writes an ai_resumed audit activity
 *   3. Re-triggers the AI by enqueuing a job to the LIVE prod `message-aggregation`
 *      queue with the last customer message as fallbackContent, so the running
 *      backend replies to the waiting customer.
 *
 * It is PRODUCER-ONLY: it never starts BullMQ workers, so it will not compete
 * with the live prod backend. The live backend (must be on the NEW code with the
 * holding-delivery + api_failure fixes) does the actual AI reply + WhatsApp send.
 *
 * SAFETY:
 *   - Dry-run by default. Pass --execute to actually mutate.
 *   - Skips any conversation where a HUMAN agent replied after the pause.
 *   - Throttled (default 4s between conversations) to avoid hammering the provider.
 *   - Everything is reversible: holding messages are soft-deleted (deleted_at),
 *     nothing is hard-deleted.
 *
 * USAGE (from backend/):
 *   node --env-file=.env.host scripts/recover-ai-outage.mjs                 # dry-run
 *   node --env-file=.env.host scripts/recover-ai-outage.mjs --execute       # real
 *   node --env-file=.env.host scripts/recover-ai-outage.mjs --org <uuid> --limit 5 --execute
 *
 * Flags:
 *   --execute        Perform mutations + enqueue (otherwise dry-run only).
 *   --org <uuid>     Restrict to one organization.
 *   --limit <n>      Max conversations to process.
 *   --delay <ms>     Throttle between conversations (default 4000).
 *   --no-trigger     Do DB recovery but do NOT enqueue the AI re-trigger.
 * ---------------------------------------------------------------------------
 */
import pg from 'pg';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const getVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const EXECUTE = hasFlag('--execute');
const NO_TRIGGER = hasFlag('--no-trigger');
const ORG = getVal('--org', null);
const LIMIT = parseInt(getVal('--limit', '1000'), 10);
const DELAY_MS = parseInt(getVal('--delay', '4000'), 10);

const DB_URL = process.env.DATABASE_URL;
const REDIS_URL = process.env.REDIS_URL;

if (!DB_URL) {
  console.error('❌ DATABASE_URL not set. Run with: node --env-file=.env.host scripts/recover-ai-outage.mjs');
  process.exit(1);
}
if (!NO_TRIGGER && EXECUTE && !REDIS_URL) {
  console.error('❌ REDIS_URL not set (needed to enqueue the AI re-trigger). Use --no-trigger to skip.');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TARGET_SQL = `
WITH affected AS (
  SELECT c.id AS conv_id, c.organization_id, c.ai_paused_at, c.customer_phone
  FROM conversations c
  WHERE c.ai_status = 'paused_by_system'
    AND (c.escalation_category = 'api_failure'
         OR c.ai_pause_reason LIKE 'AI provider unavailable%')
    AND c.deleted_at IS NULL
    AND ($1::uuid IS NULL OR c.organization_id = $1::uuid)
),
human_after AS (
  SELECT DISTINCT m.conversation_id
  FROM messages m
  JOIN affected a ON a.conv_id = m.conversation_id
  WHERE m.sender_type = 'user'
    AND (m.metadata->>'sentBy') IS NOT NULL
    AND (m.metadata->>'sentBy') NOT IN ('system', 'system_agent')
    AND m.created_at > a.ai_paused_at
    AND m.deleted_at IS NULL
),
last_customer AS (
  SELECT DISTINCT ON (m.conversation_id)
    m.conversation_id, m.content, m.metadata
  FROM messages m
  JOIN affected a ON a.conv_id = m.conversation_id
  WHERE m.sender_type = 'customer' AND m.deleted_at IS NULL
  ORDER BY m.conversation_id, m.created_at DESC
),
holding AS (
  SELECT m.conversation_id, count(*) AS cnt
  FROM messages m
  JOIN affected a ON a.conv_id = m.conversation_id
  WHERE (m.metadata->>'isEscalationHolding') = 'true' AND m.deleted_at IS NULL
  GROUP BY m.conversation_id
)
SELECT
  a.conv_id,
  a.organization_id,
  a.customer_phone,
  lc.content AS last_customer_content,
  lc.metadata->>'providerInstanceId' AS provider_instance_id,
  COALESCE(lc.metadata->>'channel', 'whatsapp') AS channel,
  COALESCE(h.cnt, 0) AS holding_cnt,
  (SELECT l.id FROM leads l WHERE l.conversation_id = a.conv_id AND l.deleted_at IS NULL LIMIT 1) AS lead_id,
  (SELECT om.user_id FROM organization_memberships om
    WHERE om.organization_id = a.organization_id AND om.role = 'owner' LIMIT 1) AS owner_user_id
FROM affected a
LEFT JOIN last_customer lc ON lc.conversation_id = a.conv_id
LEFT JOIN holding h ON h.conversation_id = a.conv_id
WHERE a.conv_id NOT IN (SELECT conversation_id FROM human_after)
ORDER BY a.conv_id
LIMIT $2;
`;

async function main() {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();

  console.log('====================================================');
  console.log(` AI OUTAGE RECOVERY  —  mode: ${EXECUTE ? 'EXECUTE (will mutate)' : 'DRY-RUN (no changes)'}`);
  console.log(`  org filter: ${ORG || 'ALL'} | limit: ${LIMIT} | delay: ${DELAY_MS}ms | trigger: ${NO_TRIGGER ? 'off' : 'on'}`);
  console.log('====================================================');

  // Provider health hint (ai_usage_logs only records SUCCESSFUL calls).
  try {
    const health = await client.query(
      `SELECT count(*)::int AS c, max(created_at) AS last
       FROM ai_usage_logs WHERE created_at > now() - interval '15 minutes'`,
    );
    console.log(
      `ℹ️  Provider health: ${health.rows[0].c} successful AI calls in last 15 min (last: ${health.rows[0].last || 'none'})`,
    );
    if (EXECUTE && health.rows[0].c === 0) {
      console.log('⚠️  No recent successful AI calls — provider may still be down. Resumed chats could re-escalate.');
    }
  } catch (e) {
    console.log(`ℹ️  Could not read provider health: ${e.message}`);
  }

  const { rows } = await client.query(TARGET_SQL, [ORG, LIMIT]);
  console.log(`\nFound ${rows.length} conversation(s) safe to recover (human-handled ones excluded).\n`);

  if (rows.length === 0) {
    await client.end();
    return;
  }

  // Print the plan
  for (const r of rows) {
    const preview = (r.last_customer_content || '(no customer msg)').replace(/\s+/g, ' ').slice(0, 45);
    console.log(
      `  • ${r.conv_id}  ${String(r.customer_phone || '').padEnd(14)}  holding:${r.holding_cnt}  ` +
        `lead:${r.lead_id ? 'y' : 'n'}  owner:${r.owner_user_id ? 'y' : 'n'}  last:"${preview}"`,
    );
  }

  if (!EXECUTE) {
    console.log('\n(DRY-RUN) Nothing changed. Re-run with --execute to apply.');
    await client.end();
    return;
  }

  // Real run
  let queue = null;
  let connection = null;
  if (!NO_TRIGGER) {
    // Pre-flight: verify Redis is reachable BEFORE any DB mutation so we never
    // leave a conversation resumed-but-not-triggered (half-state).
    connection = new IORedis(REDIS_URL, {
      maxRetriesPerRequest: null,
      connectTimeout: 5000,
      lazyConnect: true,
    });
    try {
      await connection.connect();
      const pong = await connection.ping();
      console.log(`\n🔌 Redis reachable (PING → ${pong}). Proceeding.\n`);
    } catch (e) {
      console.error(`\n❌ Redis not reachable (${e.message}). Aborting BEFORE any change.`);
      console.error('   Bring up the tunnel (port 6380) or run with --no-trigger to skip AI re-trigger.');
      await connection.quit().catch(() => {});
      await client.end();
      process.exit(2);
    }
    queue = new Queue('message-aggregation', { connection });
  }

  let ok = 0;
  let triggered = 0;
  const failures = [];

  for (const r of rows) {
    try {
      await client.query('BEGIN');

      await client.query(
        `UPDATE messages SET deleted_at = now(), updated_at = now()
         WHERE conversation_id = $1 AND (metadata->>'isEscalationHolding') = 'true' AND deleted_at IS NULL`,
        [r.conv_id],
      );

      await client.query(
        `UPDATE conversations
         SET ai_status = 'active', ai_paused_at = NULL, ai_paused_by = NULL,
             ai_pause_reason = NULL, escalation_category = NULL, updated_at = now()
         WHERE id = $1`,
        [r.conv_id],
      );

      await client.query(
        `UPDATE tasks SET status = 'done', completed_at = now(),
             completed_reason = 'ai_resumed', updated_at = now()
         WHERE conversation_id = $1 AND task_type = 'escalation_follow_up'
           AND status IN ('todo', 'in_progress', 'blocked') AND deleted_at IS NULL`,
        [r.conv_id],
      );

      if (r.lead_id) {
        // Clear any stale "pending_review" so the lead drops out of the
        // Process Diagnostics list (AI is active again — no review needed).
        await client.query(
          `UPDATE leads SET review_status = 'resolved', updated_at = now()
           WHERE id = $1 AND review_status = 'pending_review' AND deleted_at IS NULL`,
          [r.lead_id],
        );

        await client.query(
          `INSERT INTO lead_activities (organization_id, lead_id, type, description, performed_by_id, metadata)
           VALUES ($1, $2, 'ai_resumed', $3, $4, $5::jsonb)`,
          [
            r.organization_id,
            r.lead_id,
            'AI auto-resumed after provider-outage recovery',
            r.owner_user_id || null,
            JSON.stringify({ source: 'recover-ai-outage' }),
          ],
        );
      }

      await client.query('COMMIT');
      ok++;

      if (queue && r.last_customer_content) {
        // Use the SAME jobId the live message pipeline uses so this re-trigger
        // dedups against any in-flight aggregation for this conversation. Without
        // this, a customer replying around the same time produced a second,
        // overlapping AI run -> duplicate replies (root cause of the 07-04 spike).
        const jobId = `aggregate-${r.conv_id}`;
        try {
          const existing = await queue.getJob(jobId);
          if (existing) {
            // A live aggregation is already queued for this conversation; let the
            // live path handle it instead of double-triggering.
            console.log(`  ↷ ${r.conv_id} skip re-trigger (live aggregation already queued)`);
          } else {
            await queue.add(
              'aggregate',
              {
                organizationId: r.organization_id,
                conversationId: r.conv_id,
                providerInstanceId: r.provider_instance_id || undefined,
                channel: r.channel || 'whatsapp',
                fallbackContent: r.last_customer_content,
                apiFailureRetryAttempt: 1,
              },
              { jobId, removeOnComplete: true, removeOnFail: false },
            );
            triggered++;
          }
        } catch (e) {
          console.log(`  ⚠️  ${r.conv_id} re-trigger enqueue issue: ${e.message}`);
        }
      }

      console.log(`  ✅ ${r.conv_id} recovered${queue && r.last_customer_content ? ' + AI re-triggered' : ''}`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      failures.push({ conv: r.conv_id, err: e.message });
      console.log(`  ❌ ${r.conv_id} FAILED: ${e.message}`);
    }

    await sleep(DELAY_MS);
  }

  console.log('\n====================================================');
  console.log(` Done. Recovered: ${ok}/${rows.length} | AI re-triggered: ${triggered} | failed: ${failures.length}`);
  if (failures.length) console.log(' Failures:', JSON.stringify(failures, null, 2));
  console.log('====================================================');

  if (queue) await queue.close();
  if (connection) await connection.quit();
  await client.end();
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
