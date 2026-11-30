#!/usr/bin/env node
/**
 * delete-group-leads.mjs
 * ---------------------------------------------------------------------------
 * HARD-deletes WhatsApp GROUP conversations (and their leads) that were
 * mistakenly ingested before group-blocking was added.
 *
 * Detection (safe): conversation.customer_phone LIKE '120363%' (WhatsApp group
 * JID prefix) AND the conversation has NO messenger/instagram message (so we can
 * never mis-delete a Meta PSID that merely looks numeric).
 *
 * Delete order (per FK rules):
 *   1. DELETE leads WHERE conversation_id = X   -> cascades lead_activities,
 *      lead_states, lead_conversation_states, lead_notes, lead_products,
 *      lead_followups, tasks, business_action_logs
 *   2. DELETE conversations WHERE id = X        -> cascades messages,
 *      ai_decision_traces, escalation_arbiter_logs
 *
 * This is a HARD delete (irreversible). Dry-run by default.
 *
 * USAGE (from backend/):
 *   node scripts/delete-group-leads.mjs                 # dry-run
 *   node scripts/delete-group-leads.mjs --execute       # real delete
 *   (DATABASE_URL must be set, e.g. via `--env-file=.env.host` or inline)
 * ---------------------------------------------------------------------------
 */
import pg from 'pg';

const args = process.argv.slice(2);
const EXECUTE = args.includes('--execute');
const DB_URL = process.env.DATABASE_URL;

if (!DB_URL) {
  console.error('❌ DATABASE_URL not set.');
  process.exit(1);
}

const FIND_SQL = `
SELECT c.id AS conv_id, c.organization_id, c.customer_phone,
  (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id) AS msg_count,
  (SELECT string_agg(DISTINCT l.name, ', ') FROM leads l WHERE l.conversation_id = c.id) AS lead_names,
  (SELECT count(*) FROM leads l WHERE l.conversation_id = c.id) AS lead_count
FROM conversations c
WHERE c.customer_phone LIKE '120363%'
  AND NOT EXISTS (
    SELECT 1 FROM messages m
    WHERE m.conversation_id = c.id
      AND m.metadata->>'channel' IN ('messenger', 'instagram')
  )
ORDER BY c.customer_phone;
`;

async function main() {
  const client = new pg.Client({ connectionString: DB_URL });
  await client.connect();

  console.log('====================================================');
  console.log(` DELETE WHATSAPP GROUP LEADS — mode: ${EXECUTE ? 'EXECUTE (HARD DELETE)' : 'DRY-RUN'}`);
  console.log('====================================================');

  const { rows } = await client.query(FIND_SQL);
  console.log(`\nFound ${rows.length} WhatsApp group conversation(s) to hard-delete:\n`);
  for (const r of rows) {
    console.log(
      `  • ${r.conv_id}  jid:${r.customer_phone}  msgs:${r.msg_count}  leads:${r.lead_count}  name:"${(r.lead_names || '').slice(0, 40)}"`,
    );
  }

  if (rows.length === 0) {
    await client.end();
    return;
  }

  if (!EXECUTE) {
    console.log('\n(DRY-RUN) Nothing deleted. Re-run with --execute to hard-delete.');
    await client.end();
    return;
  }

  let convDeleted = 0;
  let leadDeleted = 0;
  const failures = [];

  for (const r of rows) {
    try {
      await client.query('BEGIN');
      const leadRes = await client.query(
        `DELETE FROM leads WHERE conversation_id = $1`,
        [r.conv_id],
      );
      const convRes = await client.query(
        `DELETE FROM conversations WHERE id = $1`,
        [r.conv_id],
      );
      await client.query('COMMIT');
      leadDeleted += leadRes.rowCount || 0;
      convDeleted += convRes.rowCount || 0;
      console.log(`  🗑️  ${r.conv_id} deleted (leads: ${leadRes.rowCount}, conv: ${convRes.rowCount})`);
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      failures.push({ conv: r.conv_id, err: e.message });
      console.log(`  ❌ ${r.conv_id} FAILED: ${e.message}`);
    }
  }

  console.log('\n====================================================');
  console.log(` Done. Conversations deleted: ${convDeleted} | Leads deleted: ${leadDeleted} | Failed: ${failures.length}`);
  if (failures.length) console.log(' Failures:', JSON.stringify(failures, null, 2));
  console.log('====================================================');

  await client.end();
}

main().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
