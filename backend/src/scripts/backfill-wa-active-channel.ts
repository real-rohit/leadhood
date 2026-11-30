/**
 * Stamp social→WA merge notes with the surviving WhatsApp instance id so
 * last-instance / composer channel follows WhatsApp after an agent sends
 * from Evolution (failed IG/Messenger dumps must not keep the thread on Meta).
 *
 * Usage:
 *   npx tsx src/scripts/backfill-wa-active-channel.ts
 *   npx tsx src/scripts/backfill-wa-active-channel.ts --execute
 *   npx tsx src/scripts/backfill-wa-active-channel.ts --execute --org=<uuid>
 */
import dotenv from 'dotenv';
import postgres from 'postgres';

dotenv.config();

const EXECUTE = process.argv.includes('--execute');
const orgArg = process.argv.find((a) => a.startsWith('--org='));
const ORG_FILTER = orgArg ? orgArg.slice('--org='.length) : null;

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in env.');
  process.exit(1);
}

const sql = postgres(dbUrl, { max: 1 });

const orgClause = ORG_FILTER
  ? sql`AND c.organization_id = ${ORG_FILTER}`
  : sql``;

async function run() {
  console.log(
    EXECUTE ? 'EXECUTE: stamping merge notes' : 'DRY RUN (pass --execute to write)',
  );

  const stuck = await sql`
    SELECT c.id AS conversation_id,
           c.customer_phone,
           l.id AS lead_id,
           l.name AS lead_name,
           l.ai_memory->>'origin_channel' AS origin_channel,
           last_any.channel AS last_any_channel,
           last_wa.inst AS wa_instance_id
    FROM conversations c
    JOIN leads l
      ON l.conversation_id = c.id
     AND l.deleted_at IS NULL
    JOIN LATERAL (
      SELECT m.metadata->>'channel' AS channel,
             m.metadata->>'providerInstanceId' AS inst,
             m.metadata->>'deliveryStatus' AS delivery
      FROM messages m
      WHERE m.conversation_id = c.id
        AND m.deleted_at IS NULL
        AND coalesce(m.metadata->>'providerInstanceId', '') <> ''
      ORDER BY m.created_at DESC
      LIMIT 1
    ) last_any ON TRUE
    JOIN LATERAL (
      SELECT m.metadata->>'providerInstanceId' AS inst
      FROM messages m
      WHERE m.conversation_id = c.id
        AND m.deleted_at IS NULL
        AND coalesce(m.metadata->>'providerInstanceId', '') <> ''
        AND lower(coalesce(m.metadata->>'channel', '')) = 'whatsapp'
        AND lower(coalesce(m.metadata->>'deliveryStatus', '')) <> 'failed'
      ORDER BY m.created_at DESC
      LIMIT 1
    ) last_wa ON last_wa.inst IS NOT NULL
    WHERE c.deleted_at IS NULL
      ${orgClause}
      AND lower(coalesce(last_any.channel, '')) IN ('instagram', 'messenger')
    ORDER BY c.last_message_at DESC NULLS LAST
    LIMIT 200
  `;

  console.log(
    `Stuck threads (successful WA send, but last instance is IG/Messenger): ${stuck.length}`,
  );
  for (const row of stuck.slice(0, 30)) {
    console.log(
      `  conv=${row.conversation_id} lead=${row.lead_name} origin=${row.origin_channel} last=${row.last_any_channel} waInst=${row.wa_instance_id}`,
    );
  }

  const unstamped = await sql`
    SELECT m.id, m.conversation_id, last_wa.inst AS wa_instance_id
    FROM messages m
    JOIN LATERAL (
      SELECT msg.metadata->>'providerInstanceId' AS inst
      FROM messages msg
      WHERE msg.conversation_id = m.conversation_id
        AND msg.deleted_at IS NULL
        AND coalesce(msg.metadata->>'providerInstanceId', '') <> ''
        AND lower(coalesce(msg.metadata->>'channel', '')) = 'whatsapp'
        AND lower(coalesce(msg.metadata->>'deliveryStatus', '')) <> 'failed'
      ORDER BY msg.created_at DESC
      LIMIT 1
    ) last_wa ON last_wa.inst IS NOT NULL
    WHERE m.deleted_at IS NULL
      AND m.sender_type = 'system'
      AND m.is_internal = true
      AND m.metadata->>'source' = 'social_whatsapp_merge'
      AND coalesce(m.metadata->>'providerInstanceId', '') = ''
    LIMIT 500
  `;

  console.log(`Merge notes missing WA instance id: ${unstamped.length}`);

  if (!EXECUTE) {
    console.log('No writes. Re-run with --execute to stamp merge notes.');
    await sql.end();
    return;
  }

  let updated = 0;
  for (const row of unstamped) {
    await sql`
      UPDATE messages
      SET metadata = metadata || jsonb_build_object(
        'providerInstanceId', ${row.wa_instance_id},
        'channel', 'whatsapp'
      )
      WHERE id = ${row.id}
    `;
    updated += 1;
  }
  console.log(`Stamped ${updated} merge notes with WhatsApp instance id.`);
  await sql.end();
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
