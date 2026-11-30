/**
 * Probe stored call recordings and overwrite durationSeconds from the audio file.
 * CallLog / telephony timestamps are often 0 or include ringing — this is the
 * source of truth for duration filters.
 *
 * Usage:
 *   # Dry-run (lists recordings, does not write):
 *   npm run backfill:call-durations
 *
 *   # Overwrite durations for all orgs (default 2000):
 *   npm run backfill:call-durations -- --execute
 *
 *   # One organization:
 *   npm run backfill:call-durations -- --execute --org <orgId>
 *
 *   # Custom limit & delay:
 *   npm run backfill:call-durations -- --execute --limit 500 --delay 200
 */
import dotenv from 'dotenv';
import postgres from 'postgres';
import axios from 'axios';
import fs from 'node:fs';
import path from 'node:path';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { probeAudioDurationSeconds } from '../shared/utils/audio-duration.util.js';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('❌ DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const sql = postgres(dbUrl, { max: 5 });

const s3Endpoint = process.env.S3_ENDPOINT;
const s3AccessKeyId = process.env.S3_ACCESS_KEY_ID;
const s3SecretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
const s3Bucket = process.env.S3_BUCKET_NAME;
const s3Region = process.env.S3_REGION || 'garage';
const s3ForcePathStyle = process.env.S3_FORCE_PATH_STYLE !== 'false';

let s3Client: S3Client | null = null;
if (s3Endpoint && s3AccessKeyId && s3SecretAccessKey && s3Bucket) {
  s3Client = new S3Client({
    endpoint: s3Endpoint,
    region: s3Region,
    credentials: {
      accessKeyId: s3AccessKeyId,
      secretAccessKey: s3SecretAccessKey,
    },
    forcePathStyle: s3ForcePathStyle,
  });
}

type WorkItem = {
  kind: 'note' | 'activity';
  id: string;
  organizationId: string;
  storageKey: string | null;
  mediaUrl: string | null;
  fileName: string | null;
  mimeType: string | null;
  previousDuration: number | null;
};

function asMeta(raw: unknown): Record<string, any> {
  return raw && typeof raw === 'object' ? (raw as Record<string, any>) : {};
}

function asDuration(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return Math.round(raw);
  if (typeof raw === 'string' && raw.trim() && !Number.isNaN(Number(raw))) {
    return Math.round(Number(raw));
  }
  return null;
}

async function loadAudioBuffer(
  storageKey?: string | null,
  mediaUrl?: string | null,
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  if (s3Client && s3Bucket && storageKey) {
    try {
      const cleanKey = storageKey.replace(/^\/+/, '');
      const s3Res = await s3Client.send(
        new GetObjectCommand({
          Bucket: s3Bucket,
          Key: cleanKey,
        }),
      );
      if (s3Res.Body) {
        const bytes = await s3Res.Body.transformToByteArray();
        if (bytes?.length) {
          return {
            buffer: Buffer.from(bytes),
            mimeType: s3Res.ContentType || 'audio/mpeg',
          };
        }
      }
    } catch {
      // fallback
    }
  }

  if (storageKey) {
    const cleanKey = storageKey.replace(/^\/+/, '');
    const localPath = path.join(process.cwd(), 'uploads', cleanKey);
    if (fs.existsSync(localPath)) {
      const buffer = await fs.promises.readFile(localPath);
      if (buffer.length) {
        return { buffer, mimeType: 'audio/mpeg' };
      }
    }
  }

  if (mediaUrl && /^https?:\/\//i.test(mediaUrl)) {
    try {
      const res = await axios.get<ArrayBuffer>(mediaUrl, {
        responseType: 'arraybuffer',
        timeout: 30_000,
        maxContentLength: 100 * 1024 * 1024,
        validateStatus: (s) => s >= 200 && s < 300,
      });
      return {
        buffer: Buffer.from(res.data),
        mimeType: String(res.headers['content-type'] || 'audio/mpeg'),
      };
    } catch {
      // fallback
    }
  }

  return null;
}

function cacheKey(item: WorkItem): string | null {
  const key = (item.storageKey || '').trim();
  if (key) return `key:${key}`;
  const url = (item.mediaUrl || '').trim();
  if (url) return `url:${url}`;
  return null;
}

async function persistDuration(item: WorkItem, durationSeconds: number) {
  const durationJson = JSON.stringify(durationSeconds);
  const sourceJson = JSON.stringify('audio_file');

  if (item.kind === 'note') {
    await sql`
      UPDATE messages
      SET
        metadata = jsonb_set(
          jsonb_set(
            COALESCE(metadata, '{}'::jsonb),
            '{durationSeconds}',
            ${durationJson}::jsonb,
            true
          ),
          '{durationSource}',
          ${sourceJson}::jsonb,
          true
        ),
        updated_at = now()
      WHERE id = ${item.id}
    `;
    await sql`
      UPDATE lead_activities
      SET
        metadata = jsonb_set(
          jsonb_set(
            COALESCE(metadata, '{}'::jsonb),
            '{durationSeconds}',
            ${durationJson}::jsonb,
            true
          ),
          '{durationSource}',
          ${sourceJson}::jsonb,
          true
        )
      WHERE
        type = 'call'
        AND organization_id = ${item.organizationId}
        AND (
          metadata->>'noteId' = ${item.id}
          OR metadata->>'messageId' = ${item.id}
          ${item.storageKey
            ? sql`OR metadata->>'storageKey' = ${item.storageKey}`
            : sql``}
        )
    `;
    await sql`
      UPDATE agent_phone_call_events
      SET duration_seconds = ${durationSeconds}, updated_at = now()
      WHERE organization_id = ${item.organizationId}
        AND note_id = ${item.id}
    `;
    return;
  }

  await sql`
    UPDATE lead_activities
    SET
      metadata = jsonb_set(
        jsonb_set(
          COALESCE(metadata, '{}'::jsonb),
          '{durationSeconds}',
          ${durationJson}::jsonb,
          true
        ),
        '{durationSource}',
        ${sourceJson}::jsonb,
        true
      )
    WHERE id = ${item.id}
  `;
  await sql`
    UPDATE agent_phone_call_events
    SET duration_seconds = ${durationSeconds}, updated_at = now()
    WHERE organization_id = ${item.organizationId}
      AND activity_id = ${item.id}
  `;
}

async function loadWorkItems(
  orgFilter: string | null,
  limit: number,
): Promise<WorkItem[]> {
  const orgClause = orgFilter
    ? sql`AND m.organization_id = ${orgFilter}`
    : sql``;
  const noteRows = await sql`
    SELECT
      m.id,
      m.organization_id,
      m.metadata
    FROM messages m
    WHERE
      m.deleted_at IS NULL
      AND m.is_internal = TRUE
      AND (
        COALESCE((m.metadata->>'isCallRecording')::boolean, false) = TRUE
        OR m.content ILIKE '%Call recording%'
      )
      AND (
        COALESCE(m.metadata->>'storageKey', '') <> ''
        OR COALESCE(m.metadata->>'mediaUrl', '') <> ''
      )
      ${orgClause}
    ORDER BY m.created_at DESC
    LIMIT ${limit}
  `;

  const items: WorkItem[] = [];
  const seenKeys = new Set<string>();

  for (const row of noteRows) {
    const meta = asMeta(row.metadata);
    const storageKey =
      typeof meta.storageKey === 'string' && meta.storageKey.trim()
        ? meta.storageKey.trim()
        : null;
    const mediaUrl =
      typeof meta.mediaUrl === 'string' && meta.mediaUrl.trim()
        ? meta.mediaUrl.trim()
        : null;
    const item: WorkItem = {
      kind: 'note',
      id: String(row.id),
      organizationId: String(row.organization_id),
      storageKey,
      mediaUrl,
      fileName: typeof meta.fileName === 'string' ? meta.fileName : null,
      mimeType:
        typeof meta.mimeType === 'string'
          ? meta.mimeType
          : typeof meta.mediaType === 'string'
            ? meta.mediaType
            : null,
      previousDuration: asDuration(meta.durationSeconds),
    };
    items.push(item);
    const key = cacheKey(item);
    if (key) seenKeys.add(key);
  }

  const activityOrgClause = orgFilter
    ? sql`AND organization_id = ${orgFilter}`
    : sql``;
  const activityRows = await sql`
    SELECT id, organization_id, metadata
    FROM lead_activities
    WHERE
      type = 'call'
      AND (
        COALESCE(metadata->>'storageKey', '') <> ''
        OR COALESCE(metadata->>'mediaUrl', '') <> ''
      )
      ${activityOrgClause}
    ORDER BY created_at DESC
    LIMIT ${limit}
  `;

  for (const row of activityRows) {
    const meta = asMeta(row.metadata);
    const storageKey =
      typeof meta.storageKey === 'string' && meta.storageKey.trim()
        ? meta.storageKey.trim()
        : null;
    const mediaUrl =
      typeof meta.mediaUrl === 'string' && meta.mediaUrl.trim()
        ? meta.mediaUrl.trim()
        : null;
    const item: WorkItem = {
      kind: 'activity',
      id: String(row.id),
      organizationId: String(row.organization_id),
      storageKey,
      mediaUrl,
      fileName: typeof meta.fileName === 'string' ? meta.fileName : null,
      mimeType:
        typeof meta.mimeType === 'string'
          ? meta.mimeType
          : typeof meta.mediaType === 'string'
            ? meta.mediaType
            : null,
      previousDuration: asDuration(meta.durationSeconds),
    };
    const key = cacheKey(item);
    if (key && seenKeys.has(key)) continue;
    items.push(item);
    if (key) seenKeys.add(key);
  }

  return items;
}

async function run() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const dryRun = !execute;

  const orgIdx = args.indexOf('--org');
  const orgFilter = orgIdx !== -1 ? args[orgIdx + 1] : null;

  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx !== -1 ? parseInt(args[limitIdx + 1], 10) : 2000;

  const delayIdx = args.indexOf('--delay');
  const delayMs = delayIdx !== -1 ? parseInt(args[delayIdx + 1], 10) : 150;

  console.log('================================================================');
  console.log('🎧  Call recording duration backfill');
  console.log(
    `   Mode:    ${dryRun ? '🔍 DRY RUN (pass --execute to overwrite)' : '⚡ EXECUTE (overwrites existing duration)'}`,
  );
  console.log(`   Org:     ${orgFilter || 'ALL organizations'}`);
  console.log(`   Limit:   ${limit}`);
  console.log(`   Delay:   ${delayMs}ms between files`);
  console.log('================================================================\n');

  try {
    const items = await loadWorkItems(orgFilter, limit);
    console.log(`Found ${items.length} call recording(s) with audio.\n`);

    if (items.length === 0) {
      console.log('✅ Nothing to backfill.');
      return;
    }

    if (dryRun) {
      console.log('--- Preview (up to 15): ---');
      items.slice(0, 15).forEach((item, i) => {
        console.log(
          `[#${i + 1}] ${item.kind} ${item.id} | org ${item.organizationId} | ` +
            `stored=${item.previousDuration ?? '—'}s | ${item.fileName || item.storageKey || item.mediaUrl}`,
        );
      });
      console.log('\n💡 To overwrite stored durations from the audio files, run:');
      console.log(
        `   npm run backfill:call-durations -- --execute ${orgFilter ? `--org ${orgFilter}` : ''}\n`,
      );
      return;
    }

    const probedByFile = new Map<string, number | null>();
    let successCount = 0;
    let failCount = 0;
    let skipCount = 0;

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const fileCache = cacheKey(item);
      console.log(
        `[${i + 1}/${items.length}] ${item.kind} ${item.id} (was ${item.previousDuration ?? '—'}s)`,
      );

      let duration: number | null = null;
      if (fileCache && probedByFile.has(fileCache)) {
        duration = probedByFile.get(fileCache) ?? null;
      } else {
        const audio = await loadAudioBuffer(item.storageKey, item.mediaUrl);
        if (!audio?.buffer?.length) {
          console.log('   ⚠️  could not load audio');
          failCount += 1;
          if (fileCache) probedByFile.set(fileCache, null);
          continue;
        }
        try {
          duration = await probeAudioDurationSeconds(audio.buffer, {
            mimeType: item.mimeType || audio.mimeType,
            fileName: item.fileName,
          });
        } catch (err: any) {
          console.log(`   ⚠️  probe failed: ${err?.message || err}`);
          duration = null;
        }
        if (fileCache) probedByFile.set(fileCache, duration);
      }

      if (duration == null) {
        console.log('   ⚠️  no duration in file — left unchanged');
        skipCount += 1;
        continue;
      }

      await persistDuration(item, duration);
      console.log(
        `   ✅ ${item.previousDuration ?? '—'}s → ${duration}s (${item.fileName || 'audio'})`,
      );
      successCount += 1;

      if (i < items.length - 1 && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    console.log('\n================================================================');
    console.log(`Done. overwritten=${successCount} skipped=${skipCount} failed=${failCount}`);
    console.log('================================================================\n');
  } finally {
    await sql.end({ timeout: 5 });
  }
}

run().catch((err) => {
  console.error('❌ Backfill failed:', err);
  process.exit(1);
});
