/**
 * Flag OLD inbound bot messages (WhatsApp Business greeting / away messages) with
 * `metadata.isAutoReply = true`.
 *
 * Why: since 12 Oct 2026 the ingest path flags these messages and every "did the customer reply?"
 * check skips flagged ones (no AI turn, no silent-lead / reply-while-paused task). Messages saved
 * BEFORE that carry no flag, so the silent-lead scanner and the startup backfills still treat them
 * as real customer replies and keep opening tasks for agents (13 Oct: 26 such tasks, 14 Oct: 6 by
 * 10:00 IST, mostly right after a deploy restarted the backfill).
 *
 * This applies the SAME detector the ingest path uses (looksLikeAutoReply) to old customer
 * messages and sets the flag. It never touches tasks, leads, conversations or message text.
 *
 * Rows it writes also get `metadata.autoReplyBackfill = true`, so they can be told apart from
 * ingest-flagged ones and undone if needed:
 *   UPDATE messages SET metadata = metadata - 'isAutoReply' - 'autoReplyBackfill'
 *   WHERE metadata->>'autoReplyBackfill' = 'true';
 *
 * Usage (from backend/):
 *   npx tsx src/scripts/backfill-auto-reply-flags.ts                     # dry-run, last 120 days
 *   npx tsx src/scripts/backfill-auto-reply-flags.ts --days 30           # dry-run, last 30 days
 *   npx tsx src/scripts/backfill-auto-reply-flags.ts --org <uuid>        # one org
 *   npx tsx src/scripts/backfill-auto-reply-flags.ts --execute           # write
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import { AUTO_REPLY_META_KEY, looksLikeAutoReply } from '../modules/ai/utils/auto-reply.util.js';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const argValue = (name: string): string | null => {
  const i = process.argv.indexOf(name);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
};

const execute = process.argv.includes('--execute');
const onlyOrg = argValue('--org');
const days = Number(argValue('--days') ?? 120);
if (!Number.isFinite(days) || days <= 0) {
  console.error('--days must be a positive number');
  process.exit(1);
}

const BATCH = 2000;
/** Marks rows flagged by this script (vs. at ingest), so the backfill can be undone. */
const BACKFILL_MARKER_KEY = 'autoReplyBackfill';

async function main() {
  const sql = postgres(dbUrl!, { max: 2 });
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  console.log(
    `${execute ? 'EXECUTE' : 'DRY-RUN'} — customer messages since ${since.toISOString()}` +
      (onlyOrg ? ` in org ${onlyOrg}` : ' in all orgs'),
  );

  let lastId = '00000000-0000-0000-0000-000000000000';
  let scanned = 0;
  let matched = 0;
  let written = 0;
  const samples: string[] = [];

  for (;;) {
    const rows = await sql<{ id: string; content: string }[]>`
      SELECT id, content
      FROM messages
      WHERE sender_type = 'customer'
        AND is_internal = false
        AND deleted_at IS NULL
        AND created_at >= ${since}
        AND COALESCE(metadata->>${AUTO_REPLY_META_KEY}, '') <> 'true'
        AND id > ${lastId}
        ${onlyOrg ? sql`AND organization_id = ${onlyOrg}` : sql``}
      ORDER BY id
      LIMIT ${BATCH}
    `;
    if (rows.length === 0) break;
    lastId = rows[rows.length - 1].id;
    scanned += rows.length;

    const hits = rows.filter((r) => looksLikeAutoReply(r.content));
    matched += hits.length;
    for (const h of hits) {
      if (samples.length < 25) samples.push(h.content.replace(/\s+/g, ' ').slice(0, 90));
    }

    if (execute && hits.length > 0) {
      const ids = hits.map((h) => h.id);
      const res = await sql`
        UPDATE messages
        SET metadata = COALESCE(metadata, '{}'::jsonb)
          || jsonb_build_object(${AUTO_REPLY_META_KEY}::text, true, ${BACKFILL_MARKER_KEY}::text, true)
        WHERE id = ANY(${ids}::uuid[])
          AND (metadata IS NULL OR jsonb_typeof(metadata) = 'object')
      `;
      written += res.count;
    }
  }

  console.log(`Scanned ${scanned} unflagged customer messages; ${matched} look like bot auto-replies.`);
  if (samples.length) {
    console.log('Samples:');
    for (const s of samples) console.log(`  - ${s}`);
  }
  console.log(execute ? `Flagged ${written} messages.` : 'Dry-run: nothing written. Re-run with --execute.');
  await sql.end();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
