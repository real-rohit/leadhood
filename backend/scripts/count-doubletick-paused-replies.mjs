#!/usr/bin/env node
/**
 * Readonly count: DoubleTick inbound customer replies in last N hours
 * where AI is paused (escalated / stopped).
 *
 * Usage (from backend/):
 *   node --env-file=.env.host scripts/count-doubletick-paused-replies.mjs
 *   node --env-file=.env.host scripts/count-doubletick-paused-replies.mjs --hours 20
 */
import pg from 'pg';

const args = process.argv.slice(2);
const getVal = (f, d) => {
  const i = args.indexOf(f);
  return i >= 0 && args[i + 1] ? args[i + 1] : d;
};
const HOURS = parseInt(getVal('--hours', '20'), 10);
const ORG = getVal('--org', null);

const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) {
  console.error('DATABASE_URL not set. Use: node --env-file=.env.host scripts/count-doubletick-paused-replies.mjs');
  process.exit(1);
}

const client = new pg.Client({ connectionString: DB_URL, ssl: DB_URL.includes('localhost') ? false : { rejectUnauthorized: false } });

const orgClause = ORG ? 'AND c.organization_id = $2' : '';
const params = ORG ? [HOURS, ORG] : [HOURS];

const SQL = `
WITH dt_instances AS (
  SELECT provider_instance_id, organization_id, name
  FROM whatsapp_instances
  WHERE provider = 'doubletick'
),
inbound AS (
  SELECT
    m.id AS message_id,
    m.conversation_id,
    m.organization_id,
    m.created_at AS inbound_at,
    m.content,
    m.metadata->>'providerInstanceId' AS provider_instance_id
  FROM messages m
  WHERE m.deleted_at IS NULL
    AND m.is_internal = false
    AND m.sender_type = 'customer'
    AND m.created_at >= NOW() - ($1::text || ' hours')::interval
    AND (
      m.metadata->>'channel' = 'whatsapp'
      OR m.metadata->>'providerInstanceId' IS NOT NULL
      OR m.metadata->>'mediaSource' = 'doubletick'
    )
),
dt_inbound AS (
  SELECT i.*
  FROM inbound i
  INNER JOIN dt_instances d
    ON d.provider_instance_id = i.provider_instance_id
   AND d.organization_id = i.organization_id
),
joined AS (
  SELECT
    di.message_id,
    di.conversation_id,
    di.organization_id,
    di.inbound_at,
    LEFT(COALESCE(di.content, ''), 80) AS preview,
    c.ai_status,
    c.escalation_category,
    c.ai_pause_reason,
    c.ai_paused_at,
    c.assigned_user_id AS conv_assigned_user_id,
    l.id AS lead_id,
    l.name AS lead_name,
    l.assigned_user_id AS lead_assigned_user_id,
    ls.name AS stage_name
  FROM dt_inbound di
  INNER JOIN conversations c ON c.id = di.conversation_id AND c.deleted_at IS NULL
  LEFT JOIN leads l ON l.conversation_id = c.id AND l.deleted_at IS NULL
  LEFT JOIN lead_stages ls ON ls.id = l.stage_id
  WHERE 1=1
  ${orgClause}
)
SELECT
  (SELECT COUNT(*) FROM dt_inbound) AS dt_inbound_messages_total,
  (SELECT COUNT(DISTINCT conversation_id) FROM dt_inbound) AS dt_inbound_conversations_total,
  (SELECT COUNT(*) FROM joined WHERE ai_status IN ('paused_by_system', 'paused_by_human')) AS paused_inbound_messages,
  (SELECT COUNT(DISTINCT conversation_id) FROM joined WHERE ai_status IN ('paused_by_system', 'paused_by_human')) AS paused_inbound_conversations,
  (SELECT COUNT(DISTINCT conversation_id) FROM joined WHERE ai_status IN ('paused_by_system', 'paused_by_human') AND escalation_category = 'window_closed') AS paused_window_closed_conversations,
  (SELECT COUNT(DISTINCT conversation_id) FROM joined WHERE ai_status IN ('paused_by_system', 'paused_by_human') AND conv_assigned_user_id IS NULL) AS paused_unassigned_conversations,
  (SELECT COUNT(DISTINCT conversation_id) FROM joined WHERE ai_status = 'active') AS active_inbound_conversations
`;

const BREAKDOWN_SQL = `
WITH dt_instances AS (
  SELECT provider_instance_id, organization_id
  FROM whatsapp_instances
  WHERE provider = 'doubletick'
),
dt_inbound AS (
  SELECT m.conversation_id, m.organization_id, m.created_at
  FROM messages m
  INNER JOIN dt_instances d
    ON d.provider_instance_id = m.metadata->>'providerInstanceId'
   AND d.organization_id = m.organization_id
  WHERE m.deleted_at IS NULL
    AND m.is_internal = false
    AND m.sender_type = 'customer'
    AND m.created_at >= NOW() - ($1::text || ' hours')::interval
),
joined AS (
  SELECT DISTINCT ON (di.conversation_id)
    di.conversation_id,
    c.ai_status,
    COALESCE(c.escalation_category, '(none)') AS escalation_category,
    c.assigned_user_id IS NULL AS unassigned
  FROM dt_inbound di
  INNER JOIN conversations c ON c.id = di.conversation_id AND c.deleted_at IS NULL
  WHERE 1=1
  ${orgClause}
  ORDER BY di.conversation_id, di.created_at DESC
)
SELECT ai_status, escalation_category, unassigned, COUNT(*) AS conversations
FROM joined
GROUP BY 1, 2, 3
ORDER BY conversations DESC
`;

const SAMPLE_SQL = `
WITH dt_instances AS (
  SELECT provider_instance_id, organization_id
  FROM whatsapp_instances
  WHERE provider = 'doubletick'
),
dt_inbound AS (
  SELECT m.id, m.conversation_id, m.organization_id, m.created_at, m.content,
         m.metadata->>'providerInstanceId' AS provider_instance_id
  FROM messages m
  INNER JOIN dt_instances d
    ON d.provider_instance_id = m.metadata->>'providerInstanceId'
   AND d.organization_id = m.organization_id
  WHERE m.deleted_at IS NULL
    AND m.is_internal = false
    AND m.sender_type = 'customer'
    AND m.created_at >= NOW() - ($1::text || ' hours')::interval
)
SELECT
  l.name AS lead_name,
  c.ai_status,
  c.escalation_category,
  c.ai_pause_reason,
  c.assigned_user_id IS NULL AS conv_unassigned,
  di.created_at AS last_inbound_at,
  LEFT(COALESCE(di.content, ''), 100) AS preview
FROM dt_inbound di
INNER JOIN conversations c ON c.id = di.conversation_id AND c.deleted_at IS NULL
LEFT JOIN leads l ON l.conversation_id = c.id AND l.deleted_at IS NULL
WHERE c.ai_status IN ('paused_by_system', 'paused_by_human')
  ${orgClause}
ORDER BY di.created_at DESC
LIMIT 25
`;

async function main() {
  await client.connect();
  console.log(`\nDoubleTick inbound (last ${HOURS}h) — AI paused check\n`);

  const summary = await client.query(SQL, params);
  console.log('SUMMARY');
  console.table(summary.rows);

  const breakdown = await client.query(BREAKDOWN_SQL, params);
  console.log('\nBREAKDOWN (distinct conversations with DT inbound in window)');
  console.table(breakdown.rows);

  const sample = await client.query(SAMPLE_SQL, params);
  console.log('\nSAMPLE paused + DT inbound (latest 25)');
  console.table(sample.rows);

  await client.end();
}

main().catch(async (err) => {
  console.error(err);
  try { await client.end(); } catch {}
  process.exit(1);
});
