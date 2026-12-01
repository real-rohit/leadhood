#!/usr/bin/env node
/**
 * recover-doubletick-outbound.mjs
 * ---------------------------------------------------------------------------
 * Re-enqueues outbound WhatsApp jobs for CRM messages that were saved to the
 * DB but never delivered via DoubleTick (Evolution 404 routing bug).
 *
 * Does NOT insert duplicate inbox rows — only pushes jobs to the live
 * `outbound-messages` queue so the fixed worker sends via DoubleTick API.
 *
 * USAGE (from backend/):
 *   node --env-file=.env.host scripts/recover-doubletick-outbound.mjs
 *   node --env-file=.env.host scripts/recover-doubletick-outbound.mjs --execute
 *   node --env-file=.env.host scripts/recover-doubletick-outbound.mjs --since "2026-07-04T17:31:00Z" --execute
 *
 * Flags:
 *   --execute       Enqueue jobs (default: dry-run).
 *   --since <iso>   Only messages created at/after this time (default: deploy).
 *   --org <uuid>    Restrict to one organization.
 *   --limit <n>     Max messages (default 500).
 *   --delay <ms>    Throttle between enqueues (default 2000).
 * ---------------------------------------------------------------------------
 */
import pg from 'pg';
import { Queue } from 'bullmq';
import IORedis from 'ioredis';

const DEFAULT_SINCE = '2026-07-04T17:31:00Z';

const args = process.argv.slice(2);
const hasFlag = (f) => args.includes(f);
const getVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};

const EXECUTE = hasFlag('--execute');
const SINCE = getVal('--since', DEFAULT_SINCE);
const ORG = getVal('--org', null);
const LIMIT = parseInt(getVal('--limit', '500'), 10);
const DELAY_MS = parseInt(getVal('--delay', '2000'), 10);

const DB_URL = process.env.DATABASE_URL;
const REDIS_URL = process.env.REDIS_URL;

if (!DB_URL) {
  console.error('❌ DATABASE_URL not set. Run with: node --env-file=.env.host scripts/recover-doubletick-outbound.mjs');
  process.exit(1);
}
if (EXECUTE && !REDIS_URL) {
  console.error('❌ REDIS_URL not set (needed to enqueue outbound jobs).');
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TARGET_SQL = `
SELECT
  m.id AS message_id,
  m.conversation_id,
  m.content,
  m.created_at,
  m.metadata,
  c.customer_phone,
  c.organization_id,
  c.ai_status,
  wi.provider_instance_id,
  wi.provider,
  wi.phone_number AS from_phone
FROM messages m
JOIN conversations c ON c.id = m.conversation_id
JOIN whatsapp_instances wi
  ON wi.organization_id = c.organization_id
 AND wi.provider = 'doubletick'
 AND wi.provider_instance_id = m.metadata->>'providerInstanceId'
WHERE m.created_at >= $1::timestamptz
  AND m.sender_type = 'user'
  AND m.is_internal = false
  AND m.deleted_at IS NULL
  AND m.metadata->>'providerInstanceId' IS NOT NULL
  AND ($2::uuid IS NULL OR c.organization_id = $2::uuid)
  -- Skip if customer already replied AFTER this outbound (would be stale/duplicate)
  AND NOT EXISTS (
    SELECT 1 FROM messages cm
    WHERE cm.conversation_id = m.conversation_id
      AND cm.sender_type = 'customer'
      AND cm.created_at > m.created_at
      AND cm.deleted_at IS NULL
  )
ORDER BY m.created_at ASC
LIMIT $3;
`;

function parsePayload(content) {
  try {
    const parsed = JSON.parse(content);
    if (
      parsed &&
      (parsed.message || parsed.images || parsed.documents)
    ) {
      return parsed;
    }
  } catch {
    // plain text
  }
  return { message: content, images: [], documents: [] };
}

function buildJobs(row) {
  const payload = parsePayload(row.content);
  const sentBy = row.metadata?.sentBy;
  const isAutomated = sentBy === 'system' || sentBy === 'system_agent';
  const allowWhilePaused = row.metadata?.isEscalationHolding === true;
  const base = {
    providerInstanceId: row.provider_instance_id,
    channel: 'whatsapp',
    to: row.customer_phone,
    conversationId: row.conversation_id,
    organizationId: row.organization_id,
    isAutomated,
    allowWhilePaused,
  };
  const jobs = [];

  if (payload.message) {
    jobs.push({ ...base, type: 'text', text: payload.message });
  }
  for (const img of payload.images || []) {
    const url = typeof img === 'string' ? img : img?.url;
    if (!url) continue;
    jobs.push({
      ...base,
      type: 'media',
      mediaUrl: url,
      mediaType: 'image',
      caption: typeof img === 'object' ? img.caption : undefined,
    });
  }
  for (const doc of payload.documents || []) {
    const url = typeof doc === 'string' ? doc : doc?.url;
    if (!url) continue;
    jobs.push({
      ...base,
      type: 'media',
      mediaUrl: url,
      mediaType: 'document',
      fileName: typeof doc === 'object' ? doc.fileName : undefined,
      caption: typeof doc === 'object' ? doc.caption : undefined,
    });
  }
  return jobs;
}

async function main() {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();

  console.log('====================================================');
  console.log(` DOUBLETICK OUTBOUND RECOVERY  —  ${EXECUTE ? 'EXECUTE' : 'DRY-RUN'}`);
  console.log(`  since: ${SINCE} | org: ${ORG || 'ALL'} | limit: ${LIMIT}`);
  console.log('====================================================');

  const { rows } = await client.query(TARGET_SQL, [SINCE, ORG, LIMIT]);
  console.log(`\nFound ${rows.length} undelivered message(s) safe to resend.\n`);

  if (rows.length === 0) {
    await client.end();
    return;
  }

  let totalJobs = 0;
  for (const r of rows) {
    const jobs = buildJobs(r);
    totalJobs += jobs.length;
    const preview = (jobs[0]?.text || jobs[0]?.mediaUrl || r.content)
      .replace(/\s+/g, ' ')
      .slice(0, 55);
    console.log(
      `  • ${r.message_id.slice(0, 8)}…  ${String(r.customer_phone).padEnd(14)}  ` +
        `${r.created_at.toISOString()}  jobs:${jobs.length}  "${preview}"`,
    );
  }
  console.log(`\nTotal outbound jobs to enqueue: ${totalJobs}`);

  if (!EXECUTE) {
    console.log('\n(DRY-RUN) Nothing enqueued. Re-run with --execute after deploy is live.');
    await client.end();
    return;
  }

  const connection = new IORedis(REDIS_URL, {
    maxRetriesPerRequest: null,
    connectTimeout: 5000,
    lazyConnect: true,
  });
  await connection.connect();
  const queue = new Queue('outbound-messages', { connection });

  let enqueued = 0;
  const failures = [];

  for (const r of rows) {
    const jobs = buildJobs(r);
    for (let i = 0; i < jobs.length; i++) {
      const jobId = `recover-dt-${r.message_id}-${i}`;
      try {
        const existing = await queue.getJob(jobId);
        if (existing) {
          console.log(`  ↷ skip ${jobId} (already queued)`);
          continue;
        }
        await queue.add('send-message', jobs[i], {
          jobId,
          removeOnComplete: true,
          removeOnFail: false,
        });
        enqueued++;
      } catch (e) {
        failures.push({ jobId, err: e.message });
        console.log(`  ❌ ${jobId}: ${e.message}`);
      }
    }
    await sleep(DELAY_MS);
  }

  console.log('\n====================================================');
  console.log(` Done. Enqueued: ${enqueued} | failures: ${failures.length}`);
  console.log(' Watch prod logs for DoubletickProvider / OutboundMessagesProcessor.');
  console.log('====================================================');

  await queue.close();
  await connection.quit();
  await client.end();
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
