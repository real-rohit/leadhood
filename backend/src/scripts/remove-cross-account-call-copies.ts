/**
 * Remove call-log rows copied onto a second account when a phone was signed
 * into another agent's account (the Android call log belongs to the phone).
 *
 * A copy = same org, same number (last 10 digits), start within 2 s and same
 * duration on two different accounts. The row synced first is the phone's
 * real user at the time and stays; the later one is the copy. Copies with a
 * recording note or lead activity attached are only listed, never deleted.
 *
 * Usage (dry run lists; --execute writes a backup JSON first):
 *   DATABASE_URL=... npx tsx src/scripts/remove-cross-account-call-copies.ts --since=2026-09-01 [--execute]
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
  const copies = await sql`
    SELECT DISTINCT ON (later.id)
      later.*, ku.name AS copy_account, ou.name AS kept_account, earlier.id AS kept_id
    FROM agent_phone_call_events later
    JOIN agent_phone_call_events earlier
      ON earlier.organization_id = later.organization_id
     AND earlier.user_id <> later.user_id
     AND earlier.source_fingerprint LIKE 'calllog:%'
     AND earlier.source_fingerprint NOT LIKE 'calllog:live:%'
     AND right(regexp_replace(coalesce(earlier.phone, ''), '[^0-9]', '', 'g'), 10)
       = right(regexp_replace(coalesce(later.phone, ''), '[^0-9]', '', 'g'), 10)
     AND abs(extract(epoch from (earlier.called_at - later.called_at))) <= 2
     AND coalesce(earlier.duration_seconds, 0) = coalesce(later.duration_seconds, 0)
     AND earlier.created_at < later.created_at
    JOIN users ku ON ku.id = later.user_id
    JOIN users ou ON ou.id = earlier.user_id
    WHERE later.source_fingerprint LIKE 'calllog:%'
      AND later.source_fingerprint NOT LIKE 'calllog:live:%'
      AND later.called_at >= ${since}::date
      AND length(regexp_replace(coalesce(later.phone, ''), '[^0-9]', '', 'g')) >= 10
    ORDER BY later.id, earlier.created_at`;

  const linked = copies.filter((r) => r.note_id || r.activity_id);
  const removable = copies.filter((r) => !r.note_id && !r.activity_id);
  const byPair = new Map<string, number>();
  for (const r of removable) {
    const k = `${r.copy_account} (copy of ${r.kept_account})`;
    byPair.set(k, (byPair.get(k) || 0) + 1);
  }
  console.log(`cross-account copies since ${since}: ${copies.length}`);
  for (const [k, n] of byPair) console.log(`  remove ${n} on ${k}`);
  for (const r of linked) {
    console.log(
      `  KEEP (has recording/activity) ${r.copy_account} ${String(r.phone).slice(-10)} ` +
        `${new Date(r.called_at).toISOString()} — review by hand`,
    );
  }
  if (!execute) {
    console.log('dry run — pass --execute to delete the removable copies');
    await sql.end();
    return;
  }

  const file = `cross-account-call-copies-backup-${Date.now()}.json`;
  fs.writeFileSync(
    file,
    JSON.stringify({ at: new Date().toISOString(), since, rows: removable }),
  );
  console.log(`backup written: ${file}`);
  const ids = removable.map((r) => r.id);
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
