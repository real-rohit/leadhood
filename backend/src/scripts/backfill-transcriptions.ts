/**
 * Bulk backfill script for transcribing existing call recordings and chat voice messages.
 * Uses the organization's configured AI transcription model (Gemini / OpenAI / Groq).
 *
 * Usage:
 *   # Dry-run (lists untranscribed recordings without calling AI):
 *   npm run backfill:transcriptions
 *
 *   # Execute backfill for all organizations (up to 200 recordings):
 *   npm run backfill:transcriptions -- --execute --unbilled
 *
 *   # Execute backfill for a specific organization:
 *   npm run backfill:transcriptions -- --execute --unbilled --org <orgId>
 *
 *   # Custom limit & delay:
 *   npm run backfill:transcriptions -- --execute --unbilled --limit 500 --delay 1500
 *
 *   # Filter by type: 'calls', 'chat', or 'all' (default: all):
 *   npm run backfill:transcriptions -- --execute --unbilled --type calls
 */
import dotenv from 'dotenv';
import { transcriptionPrompt } from '../modules/ai/services/transcription-prompt.util.js';
import postgres from 'postgres';
import axios from 'axios';
import fs from 'node:fs';
import path from 'node:path';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';

dotenv.config();

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl) {
  console.error('❌ DATABASE_URL is not defined in environment.');
  process.exit(1);
}

const sql = postgres(dbUrl, { max: 5 });

// S3 Client initialization if configured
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
    credentials: { accessKeyId: s3AccessKeyId, secretAccessKey: s3SecretAccessKey },
    forcePathStyle: s3ForcePathStyle,
  });
}

/**
 * Retrieve audio bytes from S3, local storage, or public HTTP URL.
 */
async function loadAudioBuffer(
  storageKey?: string | null,
  mediaUrl?: string | null,
): Promise<{ buffer: Buffer; mimeType: string } | null> {
  // 1. Try S3 storage if available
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

  // 2. Try local uploads directory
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

  // 3. Try HTTP mediaUrl
  if (mediaUrl && /^https?:\/\//i.test(mediaUrl)) {
    try {
      const res = await axios.get<ArrayBuffer>(mediaUrl, {
        responseType: 'arraybuffer',
        timeout: 30000,
        validateStatus: (s) => s >= 200 && s < 300,
      });
      const buffer = Buffer.from(res.data);
      const mime = (res.headers['content-type'] as string) || 'audio/mpeg';
      return { buffer, mimeType: mime };
    } catch {
      // fallback
    }
  }

  return null;
}

/**
 * Transcribe audio using Google Gemini multimodal generateContent.
 */
async function transcribeWithGemini(
  apiKey: string,
  model: string,
  audio: Buffer,
  mimeType: string,
): Promise<string> {
  let cleanMime = (mimeType || 'audio/mpeg').split(';')[0].trim().toLowerCase();
  if (cleanMime === 'audio/x-m4a') cleanMime = 'audio/m4a';

  const prompt = transcriptionPrompt();

  const generateUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${apiKey}`;
  const response = await fetch(generateUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: cleanMime,
                data: audio.toString('base64'),
              },
            },
            { text: prompt },
          ],
        },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Gemini transcription failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as any;
  const text = (data.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
  if (!text) {
    throw new Error('Gemini returned empty transcription text');
  }
  return text;
}

/**
 * Transcribe audio using OpenAI Whisper or Groq Whisper.
 */
async function transcribeWithWhisper(
  apiKey: string,
  model: string,
  isGroq: boolean,
  audio: Buffer,
  fileName: string,
  mimeType: string,
): Promise<string> {
  const baseUrl = isGroq ? 'https://api.groq.com/openai/v1' : 'https://api.openai.com/v1';
  const form = new FormData();
  const blob = new Blob([new Uint8Array(audio)], { type: mimeType || 'application/octet-stream' });
  form.append('file', blob, fileName || 'recording.m4a');
  form.append('model', model || (isGroq ? 'whisper-large-v3' : 'whisper-1'));
  form.append('response_format', 'json');

  const response = await fetch(`${baseUrl}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form as any,
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new Error(`Whisper transcription failed (${response.status}): ${errText}`);
  }

  const data = (await response.json()) as { text?: string };
  const text = (data.text || '').trim();
  if (!text) {
    throw new Error('Whisper returned empty transcription text');
  }
  return text;
}

async function run() {
  const args = process.argv.slice(2);
  const execute = args.includes('--execute');
  const dryRun = !execute;
  // This script calls Gemini / Whisper directly: nothing is written to ai_usage_logs, so the calls
  // are never charged in AI credits and never reach the spend caps. Customers' recordings go
  // through the in-app backfill (start_transcription_backfill / TranscriptionBackfillService),
  // which is metered; this one runs only when the operator accepts that Leadhood pays.
  if (execute && !args.includes('--unbilled')) {
    console.error(
      '❌ --execute runs AI calls that are not metered or charged in AI credits. Use the in-app backfill ' +
        '(MCP start_transcription_backfill) for customer orgs, or add --unbilled to run it at Leadhood\'s cost.',
    );
    process.exit(1);
  }

  const orgIdx = args.indexOf('--org');
  const orgFilter = orgIdx !== -1 ? args[orgIdx + 1] : null;

  const limitIdx = args.indexOf('--limit');
  const limit = limitIdx !== -1 ? parseInt(args[limitIdx + 1], 10) : 200;

  const delayIdx = args.indexOf('--delay');
  const delayMs = delayIdx !== -1 ? parseInt(args[delayIdx + 1], 10) : 1000;

  const typeIdx = args.indexOf('--type');
  const typeFilter = typeIdx !== -1 ? args[typeIdx + 1]?.toLowerCase() : 'all'; // 'calls' | 'chat' | 'all'

  console.log('================================================================');
  console.log('🎙️  Bulk Audio Transcription Backfill Script');
  console.log(`   Mode:    ${dryRun ? '🔍 DRY RUN (Preview only — pass --execute to run)' : '⚡ EXECUTE'}`);
  console.log(`   Org:     ${orgFilter || 'ALL organizations'}`);
  console.log(`   Type:    ${typeFilter}`);
  console.log(`   Limit:   ${limit}`);
  console.log(`   Delay:   ${delayMs}ms between calls`);
  console.log('================================================================\n');

  try {
    // 1. Build type condition
    const orgClause = orgFilter ? sql`AND m.organization_id = ${orgFilter}` : sql``;
    let typeClause = sql`
      (
        (m.metadata->>'mediaType' = 'audio') OR
        ((m.metadata->>'isCallRecording')::boolean = TRUE) OR
        (m.content ILIKE '%Call recording%') OR
        (m.content ILIKE '%[Audio]%')
      )
    `;

    if (typeFilter === 'calls') {
      typeClause = sql`(m.is_internal = TRUE AND (((m.metadata->>'isCallRecording')::boolean = TRUE) OR m.content ILIKE '%Call recording%'))`;
    } else if (typeFilter === 'chat') {
      typeClause = sql`(m.is_internal = FALSE AND (m.metadata->>'mediaType' = 'audio' OR m.content ILIKE '%[Audio]%'))`;
    }

    // 2. Fetch rows
    const rows = await sql`
      SELECT
        m.id,
        m.organization_id,
        m.conversation_id,
        m.sender_type,
        m.content,
        m.is_internal,
        m.metadata,
        m.created_at
      FROM messages m
      WHERE
        ${typeClause}
        AND (
          m.metadata->>'storageKey' IS NOT NULL
          OR m.metadata->>'mediaUrl' IS NOT NULL
        )
        AND (
          m.metadata->>'transcript' IS NULL
          OR m.metadata->>'transcript' = ''
        )
        AND m.deleted_at IS NULL
        ${orgClause}
      ORDER BY m.created_at DESC
      LIMIT ${limit}
    `;

    console.log(`Found ${rows.length} untranscribed audio recording(s) matching criteria.\n`);

    if (rows.length === 0) {
      console.log('✅ Nothing to backfill. All recordings already have transcripts!');
      return;
    }

    if (dryRun) {
      console.log('--- Sample preview of recordings found (up to 10): ---');
      rows.slice(0, 10).forEach((item: any, i: number) => {
        const meta = item.metadata || {};
        const isCall = meta.isCallRecording || item.content?.includes('Call recording');
        console.log(
          `[#${i + 1}] ID: ${item.id} | Org: ${item.organization_id} | Type: ${isCall ? '📞 Call Recording' : '💬 Chat Voice Note'} | Key: ${meta.storageKey || (meta.mediaUrl?.slice(0, 40) + '...')}`,
        );
      });
      console.log('\n💡 To process these recordings, run:');
      console.log(`   npm run backfill:transcriptions -- --execute --unbilled ${orgFilter ? `--org ${orgFilter}` : ''}\n`);
      return;
    }

    // Cache org AI settings to avoid re-querying every message
    const orgSettingsMap = new Map<string, any>();

    let successCount = 0;
    let failCount = 0;
    let skipCount = 0;

    for (let i = 0; i < rows.length; i++) {
      const item = rows[i];
      const meta = (item.metadata as Record<string, any>) || {};
      const orgId = item.organization_id;
      const isCall = meta.isCallRecording || item.content?.includes('Call recording');
      const storageKey = meta.storageKey;
      const mediaUrl = meta.mediaUrl;
      const fileName = meta.fileName || (isCall ? 'call-recording.m4a' : 'voice-note.ogg');

      console.log(
        `[${i + 1}/${rows.length}] Processing ${isCall ? '📞 Call' : '💬 Voice Note'} (${item.id}) for org ${orgId}...`,
      );

      // Fetch org settings
      let orgAi = orgSettingsMap.get(orgId);
      if (!orgAi) {
        const [orgRow] = await sql`SELECT settings FROM organizations WHERE id = ${orgId} LIMIT 1`;
        orgAi = (orgRow?.settings as any)?.aiSettings || {};
        orgSettingsMap.set(orgId, orgAi);
      }

      if (orgAi.transcriptionEnabled === false) {
        console.log(`   ⚠️ Skipped: Transcription disabled in settings for org ${orgId}`);
        skipCount++;
        continue;
      }

      // Determine provider & API key
      const provider = String(orgAi.provider || 'gemini').toLowerCase();
      const model = orgAi.transcriptionModel?.trim();
      const geminiKey =
        (provider === 'gemini' && orgAi.apiKey) ||
        (orgAi.fallbackProvider === 'gemini' && orgAi.fallbackApiKey) ||
        process.env.GEMINI_API_KEY ||
        process.env.GOOGLE_API_KEY;

      const openaiKey =
        (provider === 'openai' && orgAi.apiKey) ||
        (orgAi.fallbackProvider === 'openai' && orgAi.fallbackApiKey) ||
        process.env.OPENAI_API_KEY;

      const groqKey =
        (provider === 'groq' && orgAi.apiKey) ||
        (orgAi.fallbackProvider === 'groq' && orgAi.fallbackApiKey) ||
        process.env.GROQ_API_KEY;

      const isGemini =
        model?.includes('gemini') ||
        (!model && (provider === 'gemini' || !!geminiKey));

      const isGroq =
        provider === 'groq' ||
        model?.includes('whisper-large') ||
        model?.includes('distil-whisper');

      let transcript = '';

      // Load audio buffer
      const audioData = await loadAudioBuffer(storageKey, mediaUrl);
      if (!audioData?.buffer?.length) {
        console.log('   ❌ Could not load audio bytes (storageKey/mediaUrl missing or unreachable).');
        failCount++;
        continue;
      }

      // Perform transcription
      try {
        if (isGemini) {
          if (!geminiKey) {
            throw new Error(`No Gemini API key found for org ${orgId}`);
          }
          const chosenModel = model || 'gemini-2.5-flash';
          transcript = await transcribeWithGemini(
            geminiKey,
            chosenModel,
            audioData.buffer,
            audioData.mimeType,
          );
        } else if (isGroq) {
          const key = groqKey || openaiKey;
          if (!key) throw new Error('No Groq/OpenAI key found');
          transcript = await transcribeWithWhisper(
            key,
            model || 'whisper-large-v3',
            true,
            audioData.buffer,
            fileName,
            audioData.mimeType,
          );
        } else {
          if (!openaiKey) throw new Error('No OpenAI key found');
          transcript = await transcribeWithWhisper(
            openaiKey,
            model || 'whisper-1',
            false,
            audioData.buffer,
            fileName,
            audioData.mimeType,
          );
        }

        if (!transcript) {
          throw new Error('Empty transcript returned');
        }

        // 1. Update message metadata and content
        const nextMeta = {
          ...meta,
          transcript,
          transcriptionSource: 'backfill',
        };

        let newContent = item.content;
        if (isCall && !newContent.includes('Transcript:')) {
          newContent = `${newContent.trim()}\n\nTranscript:\n${transcript}`;
        }

        await sql`
          UPDATE messages
          SET metadata = ${sql.json(nextMeta)},
              content = ${newContent}
          WHERE id = ${item.id}
        `;

        // 2. If it's a call recording, also update lead_activities
        if (isCall) {
          await sql`
            UPDATE lead_activities
            SET metadata = jsonb_set(
              COALESCE(metadata, '{}'::jsonb),
              '{transcript}',
              to_jsonb(${transcript}::text),
              true
            )
            WHERE
              organization_id = ${orgId}
              AND type = 'call'
              AND (
                metadata->>'storageKey' = ${storageKey || ''}
                OR metadata->>'conversationId' = ${item.conversation_id || ''}
              )
          `;
        }

        console.log(
          `   ✅ Success: "${transcript.slice(0, 60).replace(/\n/g, ' ')}..." (${transcript.length} chars)`,
        );
        successCount++;
      } catch (err: any) {
        console.log(`   ❌ Transcription error: ${err.message || err}`);
        failCount++;

        // Save error flag to avoid endless loops
        try {
          const errMeta = {
            ...meta,
            transcriptionError: err.message || String(err),
          };
          await sql`
            UPDATE messages
            SET metadata = ${sql.json(errMeta)}
            WHERE id = ${item.id}
          `;
        } catch {}
      }

      // Delay between calls to respect rate limits
      if (delayMs > 0 && i < rows.length - 1) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    console.log('\n================================================================');
    console.log('🎉 Backfill Summary:');
    console.log(`   Total Processed: ${rows.length}`);
    console.log(`   ✅ Succeeded:     ${successCount}`);
    console.log(`   ❌ Failed:        ${failCount}`);
    console.log(`   ⚠️ Skipped:       ${skipCount}`);
    console.log('================================================================\n');
  } catch (err: any) {
    console.error('Fatal script error:', err);
  } finally {
    await sql.end();
  }
}

run();
