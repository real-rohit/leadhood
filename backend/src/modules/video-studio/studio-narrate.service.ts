import { readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { HttpException, Inject, Injectable, Logger, Optional, forwardRef } from '@nestjs/common';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import { cleanHeardWords, snapWordsToSpeech } from './studio-takes.util.js';
import { speechSpans } from './studio-transcribe.service.js';
import { alignToHeard } from './tts/word-timing.util.js';
import { StudioUploadService } from './studio-upload.service.js';
import { StudioDictionaryService } from './studio-dictionary.service.js';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  studioProjects,
  studioTakes,
} from '../../core/database/schema/video_studio.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { probeMedia, runFfmpeg } from './render/ffmpeg-runner.js';
import { isStudioKeyOfOrg } from './studio-upload.util.js';
import {
  STUDIO_MAX_TAKE_SECONDS,
  STUDIO_OPS,
  studioAiDryRun,
  studioTimingModel,
  type StudioAspect,
  type StudioProjectVoice,
  type StudioScript,
  type StudioTakeScore,
  type StudioTranscript,
} from './studio.types.js';
import {
  discardTtsAudio,
  makeTtsTempDir,
  type StudioTtsResult,
  type StudioTtsWord,
} from './tts/tts-provider.interface.js';
import {
  estimateWordTimings,
  synthBabbleWav,
} from './avatar/avatar-speech.util.js';
import { TTS_MAX_CHARS } from './tts/tts-price-table.js';
import { StudioTtsRegistry } from './tts/tts.registry.js';
import {
  narrationHash,
  narrationText,
  ttsWordsToStudioWords,
} from './tts/tts.util.js';
import type {
  StudioProjectRow,
  StudioTakeRow,
} from './video-studio.service.js';

/** Size of the plain narration frame (720p in the project's shape); B-roll covers it. */
export const NARRATION_FRAME_SIZE: Record<
  StudioAspect,
  { width: number; height: number }
> = {
  '9:16': { width: 720, height: 1280 },
  '1:1': { width: 720, height: 720 },
  '16:9': { width: 1280, height: 720 },
};
/** The plain frame shown where a slot has no media: a dark slate. */
export const NARRATION_FRAME_COLOR = '0x14161c';
const FFMPEG_TIMEOUT_MS = 10 * 60 * 1000;

/** A narration failure with a message that can be shown to the person as it is. */
export class StudioNarrationError extends Error {}

/** Fixed English sentences (translated in the apps) for a voice provider that failed. */
export const NARRATION_FAILED_KEY =
  'The AI voice needs an API key. Add it in Settings → AI, then run the AI edit again.';
export const NARRATION_FAILED_BUSY =
  'The AI voice service is busy right now. Wait a minute, then run the AI edit again.';
export const NARRATION_FAILED =
  'The AI voice could not read this script. Run the AI edit again, or pick another voice.';

export function narrationFailureMessage(err: unknown): string {
  const msg = String((err as Error)?.message ?? '');
  if (/api key is needed|api key|\(401\)|\(403\)/i.test(msg)) return NARRATION_FAILED_KEY;
  if (/\((429|5\d\d)\)|timeout|timed out|aborted|fetch failed|ECONN|ETIMEDOUT/i.test(msg)) {
    return NARRATION_FAILED_BUSY;
  }
  return NARRATION_FAILED;
}

/** The ffmpeg arguments of a narration file: the plain frame at 30 fps + the audio, as long as the audio. */
export function narrationFfmpegArgs(input: {
  audioPath: string;
  outPath: string;
  aspect: StudioAspect;
}): string[] {
  const size =
    NARRATION_FRAME_SIZE[input.aspect] ?? NARRATION_FRAME_SIZE['9:16'];
  return [
    '-hide_banner',
    '-loglevel',
    'error',
    '-nostdin',
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${NARRATION_FRAME_COLOR}:s=${size.width}x${size.height}:r=30`,
    '-i',
    input.audioPath,
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-shortest',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-tune',
    'stillimage',
    '-pix_fmt',
    'yuv420p',
    '-r',
    '30',
    '-c:a',
    'aac',
    '-b:a',
    '128k',
    '-ac',
    '2',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    input.outPath,
  ];
}

/** Reading speed of a silent track: slower than speech, so on-screen words can be read. */
export const SILENT_WPM = 130;

/** A silent "narration": word timings guessed from the text over silence of the same length. */
export async function silentSpeech(text: string): Promise<StudioTtsResult> {
  const words = estimateWordTimings(text, { wpm: SILENT_WPM });
  const durationMs = (words[words.length - 1]?.endMs ?? 0) + 600;
  const dir = await makeTtsTempDir();
  const audioPath = path.join(dir, 'narration.wav');
  await writeFile(audioPath, synthBabbleWav([], durationMs));
  return {
    audioPath,
    mime: 'audio/wav',
    durationMs,
    chars: 0,
    words,
    costUsd: 0,
    dryRun: false,
  };
}

/** Full marks: the narration says exactly the script. */
const NARRATION_SCORE: StudioTakeScore = {
  overall: 100,
  fluency: 100,
  scriptMatch: 100,
  audio: 100,
  notes: ['Narration made with an AI voice'],
};

/**
 * Studio step `narrate` (faceless): the script is read out by the project's voice (TTS with word
 * timings), ffmpeg puts the audio on a plain 720p frame, and that MP4 becomes the project's one
 * take (device 'tts', ready, transcript = the TTS word timings). A new narration replaces the old
 * take and its file. Dry run: the TTS registry answers with the free mock, nothing is paid.
 */
@Injectable()
export class StudioNarrationService {
  private readonly logger = new Logger(StudioNarrationService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly tts: StudioTtsRegistry,
    @Optional() private readonly uploads?: StudioUploadService,
    @Optional() @Inject(forwardRef(() => AiCoreService)) private readonly ai?: AiCoreService,
    @Optional() private readonly dictionary?: StudioDictionaryService,
  ) {}

  /**
   * Gemini voices send no word times (only an estimate from the pauses): a short transcription of
   * the narration gives the real ones, and the script's words take them. About a cent at most;
   * any failure keeps the estimate.
   */
  private async heardTimes(
    orgId: string,
    voice: StudioProjectVoice,
    speech: { audioPath: string; durationMs: number; words: StudioTtsWord[]; dryRun?: boolean },
    text: string,
    silent?: boolean,
  ): Promise<StudioTtsWord[]> {
    if (silent || speech.dryRun || voice.provider !== 'gemini') return speech.words;
    return this.alignedTimes(orgId, speech, text);
  }

  /** The text with the brand words list applied (how each word should sound). */
  async spokenText(orgId: string, text: string): Promise<string> {
    return this.dictionary ? this.dictionary.spokenText(orgId, text) : text;
  }

  /**
   * Word times for the person's own recording of the script (avatar videos): estimated from the
   * text over its length, then laid on what speech-to-text heard (any failure keeps the estimate).
   */
  async ownRecordingTimes(orgId: string, audioPath: string, durationMs: number, text: string): Promise<StudioTtsWord[]> {
    return this.alignedTimes(orgId, { audioPath, durationMs, words: this.estimatedTimes(durationMs, text) }, text);
  }

  /**
   * Word times estimated from the text over the audio's length, with no speech-to-text (free). For
   * audio nobody needs exact times for yet: Listen, a 5 / 10 s test clip, or a HeyGen clip that is
   * aligned only once HeyGen has made it (a refused clip costs no credits).
   */
  estimatedTimes(durationMs: number, text: string): StudioTtsWord[] {
    const est = estimateWordTimings(text);
    const last = est[est.length - 1]?.endMs || 1;
    const scale = durationMs / last;
    const words: StudioTtsWord[] = est.map((w) => ({
      ...w,
      startMs: Math.round(w.startMs * scale),
      endMs: Math.min(durationMs, Math.round(w.endMs * scale)),
    }));
    return words;
  }

  private async alignedTimes(
    orgId: string,
    speech: { audioPath: string; durationMs: number; words: StudioTtsWord[] },
    text: string,
  ): Promise<StudioTtsWord[]> {
    if (!this.ai || studioAiDryRun()) return speech.words;
    try {
      const audio = await readFile(speech.audioPath);
      const heard = (await this.ai.transcribeWordTimingsLong(orgId, audio, 'audio/mpeg', {
        hintText: text,
        operationType: STUDIO_OPS.transcribe,
        durationSec: speech.durationMs / 1000,
        model: studioTimingModel(),
      })) as { words?: unknown };
      const heardWords = cleanHeardWords(heard?.words, speech.durationMs / 1000);
      // Heard times can be guesses: lay them over the voice's real speech first (its pauses are exact).
      const words = snapWordsToSpeech(heardWords, await speechSpans(speech.audioPath, speech.durationMs / 1000));
      return alignToHeard(speech.words, words, speech.durationMs) ?? speech.words;
    } catch (err) {
      this.logger.warn(`Narration word times kept as estimated: ${(err as Error)?.message}`);
      return speech.words;
    }
  }

  /**
   * The script read out by the project's voice, with word times (heard ones for Gemini), and no
   * take made: an avatar presenter clip is lip-synced to it. The caller removes `audioPath`
   * (discardTtsAudio) when done.
   */
  /**
   * The provider's speech, or a message the person can act on: a provider failure (rate limit,
   * outage, no audio, missing key) used to end as "Something went wrong while editing this video".
   */
  private async voiceOrReadableError(
    orgId: string,
    project: StudioProjectRow,
    voice: StudioProjectVoice,
    text: string,
  ) {
    // FR-32: the org's brand words are said the way the org wrote them down ("Venta I Q").
    const spoken = this.dictionary ? await this.dictionary.spokenText(orgId, text) : text;
    try {
      return await this.tts.get(voice.provider).synthesize(orgId, {
        text: spoken,
        voiceId: voice.voiceId,
        model: voice.model,
        stability: voice.stability,
        similarity: voice.similarity,
        speed: voice.speed,
        language: project.language,
      });
    } catch (err) {
      if (err instanceof StudioNarrationError || err instanceof HttpException) throw err;
      if ((err as Error)?.name === 'AiSpendCapExceededError') throw err;
      this.logger.error(
        `AI voice failed for project ${project.id} (${voice.provider}/${voice.model}): ${(err as Error)?.message}`,
      );
      throw new StudioNarrationError(narrationFailureMessage(err));
    }
  }

  async speak(
    orgId: string,
    project: StudioProjectRow,
    voice: StudioProjectVoice,
  ): Promise<{
    audioPath: string;
    mime: string;
    durationMs: number;
    words: StudioTtsWord[];
    costUsd: number;
    dryRun: boolean;
  }> {
    const text = narrationText(project.script as StudioScript | null);
    if (!text) throw new StudioNarrationError('Write the script first.');
    if (text.length > TTS_MAX_CHARS) {
      throw new StudioNarrationError(
        `The script is too long for one narration (${TTS_MAX_CHARS} characters at most).`,
      );
    }
    const speech = await this.voiceOrReadableError(orgId, project, voice, text);
    try {
      const info = await probeMedia(speech.audioPath).catch(() => null);
      const durationMs = Math.max(1, info?.durationMs ?? 0, speech.durationMs);
      if (durationMs > (STUDIO_MAX_TAKE_SECONDS + 5) * 1000) {
        throw new StudioNarrationError(
          `The narration is longer than ${Math.round(STUDIO_MAX_TAKE_SECONDS / 60)} minutes. Shorten the script.`,
        );
      }
      const words = await this.heardTimes(orgId, voice, speech, text);
      return {
        audioPath: speech.audioPath,
        mime: speech.mime,
        durationMs,
        words,
        costUsd: speech.costUsd || 0,
        dryRun: !!speech.dryRun,
      };
    } catch (err) {
      await discardTtsAudio(speech.audioPath);
      throw err;
    }
  }

  async narrate(
    orgId: string,
    project: StudioProjectRow,
    voice: StudioProjectVoice,
    opts: { silent?: boolean } = {},
  ): Promise<{ take: StudioTakeRow; voice: StudioProjectVoice }> {
    const script = project.script as StudioScript | null;
    const text = narrationText(script);
    if (!text) throw new StudioNarrationError('Write the script first.');
    if (text.length > TTS_MAX_CHARS) {
      throw new StudioNarrationError(
        `The script is too long for one narration (${TTS_MAX_CHARS} characters at most).`,
      );
    }
    const aspect = (
      NARRATION_FRAME_SIZE[project.aspect as StudioAspect]
        ? project.aspect
        : '9:16'
    ) as StudioAspect;
    // No voice (music only, the clips' own sound, or none): a silent track that only times the
    // scenes and the on-screen words. No TTS call, nothing is paid.
    const speech = opts.silent
      ? await silentSpeech(text)
      : await this.voiceOrReadableError(orgId, project, voice, text);
    const outPath = path.join(path.dirname(speech.audioPath), 'narration.mp4');
    try {
      try {
        await runFfmpeg(
          narrationFfmpegArgs({ audioPath: speech.audioPath, outPath, aspect }),
          {
            cwd: path.dirname(speech.audioPath),
            durationMs: speech.durationMs,
            timeoutMs: FFMPEG_TIMEOUT_MS,
          },
        );
      } catch (err) {
        this.logger.error(
          `Narration video not made for project ${project.id}: ${(err as Error).message}`,
        );
        throw new StudioNarrationError(
          'The narration could not be put together. Try the AI edit again.',
        );
      }
      const info = await probeMedia(outPath).catch(() => null);
      const durationMs = Math.max(1, info?.durationMs ?? 0, speech.durationMs);
      if (durationMs > (STUDIO_MAX_TAKE_SECONDS + 5) * 1000) {
        throw new StudioNarrationError(
          `The narration is longer than ${Math.round(STUDIO_MAX_TAKE_SECONDS / 60)} minutes. Shorten the script.`,
        );
      }
      const key = this.storage.buildObjectKey(
        'studio',
        orgId,
        project.id,
        `narration-${Date.now()}.mp4`,
      );
      await this.storage.uploadFile(key, outPath, 'video/mp4');
      const { size } = await stat(outPath);
      const size720 = NARRATION_FRAME_SIZE[aspect];
      const timed = await this.heardTimes(orgId, voice, speech, text, opts.silent);
      const words = ttsWordsToStudioWords(timed);
      const transcript: StudioTranscript = {
        words,
        text,
        language: project.language,
        model: opts.silent
          ? 'silent'
          : `${speech.dryRun ? 'mock' : voice.provider}:${voice.model}`,
        matchRatio: 1,
      };

      const nextVoice: StudioProjectVoice = {
        ...voice,
        narrationKey: key,
        narrationMs: durationMs,
        words: timed.map((w) => ({
          text: w.text,
          startMs: w.startMs,
          endMs: w.endMs,
        })),
        costUsd: speech.costUsd,
        dryRun: speech.dryRun,
        narrationHash: narrationHash(text, voice, aspect),
        narratedAt: new Date().toISOString(),
      };

      const db = this.database.db;
      // Takes still uploading lose their open multipart upload first (its parts would stay forever).
      const uploading = await db
        .select({ id: studioTakes.id })
        .from(studioTakes)
        .where(
          and(
            eq(studioTakes.projectId, project.id),
            eq(studioTakes.status, 'uploading'),
          ),
        );
      for (const t of uploading)
        await this.uploads?.abortForTake(orgId, t.id).catch(() => undefined);
      const { take, oldKeys } = await db.transaction(async (tx) => {
        const old = await tx
          .select()
          .from(studioTakes)
          .where(eq(studioTakes.projectId, project.id));
        if (old.length) {
          await tx.delete(studioTakes).where(
            inArray(
              studioTakes.id,
              old.map((t) => t.id),
            ),
          );
        }
        const [row] = await tx
          .insert(studioTakes)
          .values({
            organizationId: orgId,
            projectId: project.id,
            takeNumber: 1,
            status: 'ready',
            storageKey: key,
            proxyKey: key,
            mimeType: 'video/mp4',
            sizeBytes: size,
            durationSec: String(Math.round(durationMs) / 1000),
            width: size720.width,
            height: size720.height,
            device: 'tts',
            checks: {},
            transcript,
            score: NARRATION_SCORE,
            createdBy: project.createdBy ?? null,
          })
          .returning();
        await tx
          .update(studioProjects)
          .set({
            voice: nextVoice,
            bestTakePlan: null,
            costUsd: sql`${studioProjects.costUsd} + ${String(speech.costUsd || 0)}::numeric`,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(studioProjects.id, project.id),
              eq(studioProjects.organizationId, orgId),
            ),
          );
        return {
          take: row,
          oldKeys: old
            .flatMap((t) => [t.storageKey, t.proxyKey])
            .filter((k): k is string => !!k && k !== key),
        };
      });
      // The old files stay until the new timeline is saved: if a later step fails, the earlier
      // timeline (which still points at them) keeps playing and rendering.
      const keep = [
        ...new Set([...(voice.previousKeys ?? []), ...oldKeys]),
      ].filter((k) => isStudioKeyOfOrg(k, orgId) && k !== key);
      if (keep.length) {
        nextVoice.previousKeys = keep;
        await db
          .update(studioProjects)
          .set({ voice: nextVoice })
          .where(
            and(
              eq(studioProjects.id, project.id),
              eq(studioProjects.organizationId, orgId),
            ),
          );
      }
      this.logger.log(
        `Studio narration for project ${project.id}: ${Math.round(durationMs / 100) / 10}s, ${words.length} words, ${speech.chars} characters, $${speech.costUsd.toFixed(4)}${speech.dryRun ? ' (dry run)' : ''}`,
      );
      return { take, voice: nextVoice };
    } finally {
      await discardTtsAudio(speech.audioPath);
    }
  }
}
