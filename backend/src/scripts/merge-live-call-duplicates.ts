/**
 * Cleanup: one physical call stored twice — the hangup ("live") row and the
 * Android CallLog row. Pairs them by order (the first live row of the number
 * just after the CallLog start, with no other call of that number started in
 * between — the same rule the server now applies to old app builds), copies
 * what the live row learned (lead, chat, recording, note) onto the CallLog row,
 * records the live fingerprint there, and deletes the live row.
 * Needs migration 0145 (agent_phone_call_events.live_fingerprint).
 *
 * Usage:
 *   DATABASE_URL=... npx tsx src/scripts/merge-live-call-duplicates.ts            # dry run
 *   DATABASE_URL=... npx tsx src/scripts/merge-live-call-duplicates.ts --execute  # writes backup JSON first
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import postgres from 'postgres';

dotenv.config();

const execute = process.argv.includes('--execute');
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const sql = postgres(url, { max: 2 });

// Keep in step with COMPAT_LIVE_* in phone-call-events.service.ts.
const BEFORE_SECONDS = 2;
const AFTER_SECONDS = 10;

async function main() {
  const pairs = await sql`
    SELECT c.id AS call_log_id, l.id AS live_id, l.source_fingerprint AS live_fp,
           c.organization_id, c.user_id
    FROM agent_phone_call_events c
    JOIN LATERAL (
      SELECT l.*
      FROM agent_phone_call_events l
      WHERE l.organization_id = c.organization_id
        AND l.user_id = c.user_id
        AND l.source = 'call_log'
        AND l.source_fingerprint LIKE 'calllog:live:%'
        AND right(regexp_replace(coalesce(l.phone, ''), '[^0-9]', '', 'g'), 10)
          = right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 10)
        AND l.called_at >= c.called_at - make_interval(secs => ${BEFORE_SECONDS})
        AND l.called_at < c.called_at + make_interval(secs => ${AFTER_SECONDS})
        AND NOT EXISTS (
          SELECT 1 FROM agent_phone_call_events other
          WHERE other.organization_id = c.organization_id
            AND other.user_id = c.user_id
            AND other.source = 'call_log'
            AND other.source_fingerprint NOT LIKE 'calllog:live:%'
            AND other.id <> c.id
            AND right(regexp_replace(coalesce(other.phone, ''), '[^0-9]', '', 'g'), 10)
              = right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 10)
            AND other.called_at > c.called_at
            AND other.called_at <= l.called_at
        )
      ORDER BY l.called_at
      LIMIT 1
    ) l ON true
    WHERE c.source = 'call_log'
      AND c.source_fingerprint NOT LIKE 'calllog:live:%'
      AND c.live_fingerprint IS NULL
      AND length(right(regexp_replace(coalesce(c.phone, ''), '[^0-9]', '', 'g'), 10)) >= 8
  `;
  // A live row is claimed once: the order rule already makes this so; guard anyway.
  const seen = new Set<string>();
  const unique = pairs.filter((p) => !seen.has(p.live_id) && seen.add(p.live_id));
  console.log(`pairs found: ${unique.length} (dropped ${pairs.length - unique.length} repeats)`);
  if (!execute) {
    console.log('dry run — pass --execute to merge');
    await sql.end();
    return;
  }

  const liveIds = unique.map((p) => p.live_id);
  const callLogIds = unique.map((p) => p.call_log_id);
  const backup = {
    at: new Date().toISOString(),
    pairs: unique,
    liveRows: liveIds.length
      ? await sql`SELECT * FROM agent_phone_call_events WHERE id = ANY(${liveIds})`
      : [],
    callLogRowsBefore: callLogIds.length
      ? await sql`SELECT * FROM agent_phone_call_events WHERE id = ANY(${callLogIds})`
      : [],
  };
  const file = `live-call-merge-backup-${Date.now()}.json`;
  fs.writeFileSync(file, JSON.stringify(backup));
  console.log(`backup written: ${file}`);

  let merged = 0;
  for (const p of unique) {
    await sql.begin(async (tx) => {
      const [l] = await tx`SELECT * FROM agent_phone_call_events WHERE id = ${p.live_id} FOR UPDATE`;
      if (!l) return;
      const updated = await tx`
        UPDATE agent_phone_call_events c SET
          live_fingerprint = ${l.source_fingerprint},
          is_crm = c.is_crm OR ${l.is_crm},
          lead_id = coalesce(c.lead_id, ${l.lead_id}),
          conversation_id = coalesce(c.conversation_id, ${l.conversation_id}),
          note_id = coalesce(c.note_id, ${l.note_id}),
          activity_id = coalesce(c.activity_id, ${l.activity_id}),
          file_name = coalesce(c.file_name, ${l.file_name}),
          has_recording = c.has_recording OR ${l.has_recording},
          recording_status = CASE WHEN c.has_recording OR ${l.has_recording} THEN 'found'
            ELSE coalesce(c.recording_status, ${l.recording_status}) END,
          match_method = coalesce(c.match_method, ${l.match_method}),
          updated_at = now()
        WHERE c.id = ${p.call_log_id} AND c.live_fingerprint IS NULL
        RETURNING c.id`;
      if (updated.length === 0) return;
      await tx`DELETE FROM agent_phone_call_events WHERE id = ${l.id}`;
      merged += 1;
    });
  }
  console.log(`merged: ${merged}`);
  await sql.end();
}

main().catch(async (err) => {
  console.error(err);
  await sql.end();
  process.exit(1);
});
