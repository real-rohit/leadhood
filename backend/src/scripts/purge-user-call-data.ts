/**
 * Permanently remove one user's phone-call data for one day: call-recording
 * notes (+ their audio in storage), call lead-activities and call-log /
 * recording events. Leads and chats stay. Used to reset test calls.
 *
 * Usage (dry run lists what would go; --execute writes a backup JSON first):
 *   DATABASE_URL=... S3_ENDPOINT=... S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... S3_BUCKET_NAME=... \
 *     npx tsx src/scripts/purge-user-call-data.ts --user=<uuid> --date=2026-10-09 [--tz=Asia/Kolkata] [--execute]
 */
import dotenv from 'dotenv';
import fs from 'node:fs';
import postgres from 'postgres';
import { DeleteObjectCommand, S3Client } from '@aws-sdk/client-s3';

dotenv.config();

const arg = (name: string) =>
  process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const userIdArg = arg('user');
const dayArg = arg('date');
const tz = arg('tz') || 'Asia/Kolkata';
const execute = process.argv.includes('--execute');
if (!userIdArg || !/^[0-9a-f-]{36}$/.test(userIdArg)) throw new Error('--user=<uuid> is required');
if (!dayArg || !/^\d{4}-\d{2}-\d{2}$/.test(dayArg)) throw new Error('--date=YYYY-MM-DD is required');
const userId: string = userIdArg;
const day: string = dayArg;
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');

const sql = postgres(process.env.DATABASE_URL, { max: 2 });

async function main() {
  const onDay = (col: string) => sql`(${sql.unsafe(col)} AT TIME ZONE ${tz})::date = ${day}::date`;
  const notes = await sql`
    SELECT * FROM messages
    WHERE metadata->>'isCallRecording' = 'true' AND metadata->>'sentBy' = ${userId}
      AND ${onDay('created_at')}`;
  const activities = await sql`
    SELECT * FROM lead_activities
    WHERE type = 'call' AND performed_by_id = ${userId} AND ${onDay('created_at')}`;
  const events = await sql`
    SELECT * FROM agent_phone_call_events
    WHERE user_id = ${userId}
      AND (${onDay('created_at')} OR ${onDay('coalesce(called_at, created_at)')})`;
  const keys = [
    ...new Set(
      [...notes, ...activities]
        .map((r) => (r.metadata as Record<string, unknown> | null)?.storageKey)
        .filter((k): k is string => typeof k === 'string' && k.length > 0),
    ),
  ];
  console.log(
    `user ${userId}, ${day} (${tz}): ${notes.length} recording notes, ${activities.length} call activities, ` +
      `${events.length} call events, ${keys.length} audio files`,
  );
  if (!execute) {
    console.log('dry run — pass --execute to delete permanently');
    await sql.end();
    return;
  }

  const file = `call-purge-backup-${userId}-${day}-${Date.now()}.json`;
  fs.writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), notes, activities, events, keys }));
  console.log(`backup written: ${file}`);

  await sql.begin(async (tx) => {
    if (events.length) await tx`DELETE FROM agent_phone_call_events WHERE id = ANY(${events.map((r) => r.id)})`;
    if (activities.length) await tx`DELETE FROM lead_activities WHERE id = ANY(${activities.map((r) => r.id)})`;
    if (notes.length) await tx`DELETE FROM messages WHERE id = ANY(${notes.map((r) => r.id)})`;
  });
  console.log('database rows deleted');

  const bucket = process.env.S3_BUCKET_NAME;
  if (!process.env.S3_ENDPOINT || !bucket) {
    console.log('S3 not configured here — audio files NOT deleted (keys are in the backup)');
  } else {
    const s3 = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION || 'auto',
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
      },
      forcePathStyle: process.env.S3_FORCE_PATH_STYLE !== 'false',
    });
    let removed = 0;
    for (const key of keys) {
      try {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
        removed += 1;
      } catch (err: any) {
        console.warn(`could not delete ${key}: ${err?.message || err}`);
      }
    }
    console.log(`audio files deleted: ${removed}/${keys.length}`);
  }
  await sql.end();
}

main().catch(async (err) => {
  console.error(err);
  await sql.end();
  process.exit(1);
});
