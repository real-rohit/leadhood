/**
 * Remove "live" hangup rows (calllog:live:*) that never merged into their
 * Android CallLog row. The phone's CallLog journal already holds every call
 * once it has synced past that time, so a bare live row is either a duplicate
 * or — on OPPO builds ≤31 — a fake carrying the previous call's number.
 *
 * Kept: rows with a recording, note or activity, rows newer than 1 hour, and
 * rows whose phone has not synced a CallLog row at or after them.
 *
 * Usage (dry run lists counts; --execute writes a backup JSON first):
 *   DATABASE_URL=... npx tsx src/scripts/remove-stale-live-call-rows.ts --since=2026-10-09 [--execute]
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import postgres from 'postgres';

dotenv.config();

const arg = (name: string) =>
  process.argv
    .find((a) => a.startsWith(`--${name}=`))
    ?.split('=')
    .slice(1)
    .join('=');
const sinceArg = arg('since');
const execute = process.argv.includes('--execute');
if (!sinceArg || !/^\d{4}-\d{2}-\d{2}$/.test(sinceArg)) {
  throw new Error('--since=YYYY-MM-DD is required');
}
const since: string = sinceArg;
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

const sql = postgres(process.env.DATABASE_URL, { max: 2 });

async function main() {
  const rows = await sql`
    SELECT l.*
    FROM agent_phone_call_events l
    WHERE l.source_fingerprint LIKE 'calllog:live:%'
      AND l.created_at >= ${since}::date
      AND l.created_at < now() - interval '1 hour'
      AND l.note_id IS NULL
      AND l.activity_id IS NULL
      AND coalesce(l.has_recording, false) = false
      AND EXISTS (
        SELECT 1 FROM agent_phone_call_events c
        WHERE c.user_id = l.user_id
          AND c.organization_id = l.organization_id
          AND c.source_fingerprint LIKE 'calllog:%'
          AND c.source_fingerprint NOT LIKE 'calllog:live:%'
          AND c.called_at >= l.called_at
      )`;
  const byUser = new Map<string, number>();
  for (const r of rows) byUser.set(r.user_id, (byUser.get(r.user_id) || 0) + 1);
  console.log(`stale live rows since ${since}: ${rows.length}`);
  for (const [user, n] of byUser) console.log(`  user ${user}: ${n}`);
  if (!execute) {
    console.log('dry run — pass --execute to delete');
    await sql.end();
    return;
  }

  const file = `live-call-rows-backup-${Date.now()}.json`;
  fs.writeFileSync(
    file,
    JSON.stringify({ at: new Date().toISOString(), since, rows }),
  );
  console.log(`backup written: ${file}`);

  const ids = rows.map((r) => r.id);
  for (let i = 0; i < ids.length; i += 500) {
    await sql`DELETE FROM agent_phone_call_events WHERE id = ANY(${ids.slice(i, i + 500)})`;
  }
  console.log(`deleted: ${ids.length}`);
  await sql.end();
}

main().catch(async (err) => {
  console.error(err);
  await sql.end();
  process.exit(1);
});
