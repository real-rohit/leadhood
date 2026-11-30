import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import type { studioTakes } from '../../core/database/schema/video_studio.js';
import { AiCoreService } from '../ai/services/ai-core.service.js';
import {
  probeVideo,
  type VideoInfo,
} from '../videos/video-captions.service.js';
import {
  STUDIO_MAX_TAKE_SECONDS,
  STUDIO_OPS,
  studioAiDryRun,
  studioTimingModel,
  type StudioScript,
  type StudioTranscript,
} from './studio.types.js';
import {
  cleanHeardWords,
  scriptMatchRatio,
  scriptSpokenText,
  snapWordsToSpeech,
  speechSpansFromSilences,
  spreadScriptWords,
} from './studio-takes.util.js';
import { runFfmpegCapture } from './references/studio-reference-stats.util.js';
import type { StudioSttRecord } from './studio-issues.util.js';

/** Short side of the editor copy. */
const PROXY_SHORT_SIDE = 720;
const PROXY_TIMEOUT_MS = 15 * 60 * 1000;
const AUDIO_TIMEOUT_MS = 5 * 60 * 1000;
/** A little over the limit is fine (recorders stop a moment late). */
const TAKE_SECONDS_SLACK = 5;
const DRY_RUN_MODEL = 'dry-run';

type StudioTakeRow = typeof studioTakes.$inferSelect;
/** The take columns this service reads (a full `studio_takes` row fits). */
export type StudioTakeSource = Pick<
  StudioTakeRow,
  'id' | 'projectId' | 'storageKey'
> &
  Partial<Pick<StudioTakeRow, 'proxyKey' | 'durationSec' | 'mimeType'>>;

export interface StudioProxyResult {
  proxyKey: string;
  durationSec: number;
  /** Size of the recording as it plays (rotation applied), not of the proxy. */
  width: number;
  height: number;
}

/** A failure with a message that can be shown to the person as it is. */
export class StudioTakeError extends Error {}

/**
 * Studio steps `proxy` and `transcribe` for one take. Files stay on disk in a temp folder (never
 * a whole video in memory); only the small 16 kHz mono MP3 goes to the AI as a buffer.
 */
@Injectable()
export class StudioTranscribeService {
  private readonly logger = new Logger(StudioTranscribeService.name);

  constructor(
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService)) private readonly ai: AiCoreService,
  ) {}

  /**
   * Makes the 720p H.264 + AAC copy the editor plays (`+faststart`, constant 30 fps) and reads the
   * take's length and size. Saved next to the raw take under the private `studio/` prefix.
   */
  async makeProxy(
    orgId: string,
    take: StudioTakeSource,
  ): Promise<StudioProxyResult> {
    const sourceKey = this.ownedKey(orgId, take.storageKey);
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-proxy-'));
    try {
      const sourceFile = join(dir, 'source');
      await this.download(sourceKey, sourceFile);
      const source = await this.probe(sourceFile);
      // Browser WebM recordings carry no length; those are checked after the encode.
      this.assertLength(source.duration);

      const proxyFile = join(dir, 'proxy.mp4');
      const side = PROXY_SHORT_SIDE;
      await runFfmpeg(
        [
          '-y',
          '-i',
          sourceFile,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          // Short side 720 (never upscaled), even sizes; phone rotation is applied by ffmpeg.
          '-vf',
          `scale=w='if(gte(iw,ih),-2,trunc(min(${side},iw)/2)*2)':h='if(gte(iw,ih),trunc(min(${side},ih)/2)*2,-2)',format=yuv420p`,
          '-r',
          '30',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '26',
          '-pix_fmt',
          'yuv420p',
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
          proxyFile,
        ],
        PROXY_TIMEOUT_MS,
      );
      const proxy = await this.probe(proxyFile);
      const durationSec = round3(proxy.duration || source.duration);
      if (!(durationSec > 0))
        throw new StudioTakeError('This take could not be read.');
      this.assertLength(durationSec);

      const proxyKey = this.storage.buildObjectKey(
        'studio',
        orgId,
        take.projectId,
        `proxy-${take.id}.mp4`,
      );
      await this.storage.uploadFile(proxyKey, proxyFile, 'video/mp4');
      const { size } = await stat(proxyFile);
      this.logger.log(
        `Studio proxy for take ${take.id}: ${durationSec}s, ${Math.round(size / 1024)} KB`,
      );

      // ffprobe gives the stored size; a phone clip filmed upright is stored on its side.
      const long = Math.max(source.width, source.height);
      const short = Math.min(source.width, source.height);
      const upright = proxy.height > proxy.width;
      return {
        proxyKey,
        durationSec,
        width: upright ? short : long,
        height: upright ? long : short,
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /**
   * Word timestamps for one take. The script is the spelling hint. In a dry run
   * (VIDEO_STUDIO_AI_DRY_RUN=true) no file is fetched and no AI is called: the script words are
   * spread evenly over the take.
   */
  async transcribeTake(
    orgId: string,
    take: StudioTakeSource,
    script: StudioScript,
    opts: { onRecord?: (rec: StudioSttRecord) => Promise<void> | void } = {},
  ): Promise<StudioTranscript> {
    const savedDuration = Number(take.durationSec) || 0;
    if (studioAiDryRun()) return this.dryRunTranscript(script, savedDuration);

    const sourceKey = this.ownedKey(orgId, take.proxyKey || take.storageKey);
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-audio-'));
    try {
      const sourceFile = join(dir, 'source');
      await this.download(sourceKey, sourceFile);
      const info = await this.probe(sourceFile);
      if (!info.hasAudio)
        throw new StudioTakeError('This take has no sound. Record it again.');
      const durationSec = info.duration || savedDuration;

      const audioFile = join(dir, 'audio.mp3');
      await runFfmpeg(
        [
          '-y',
          '-i',
          sourceFile,
          '-vn',
          '-ac',
          '1',
          '-ar',
          '16000',
          '-c:a',
          'libmp3lame',
          '-b:a',
          '64k',
          audioFile,
        ],
        AUDIO_TIMEOUT_MS,
      );
      // 64 kbps mono: about 0.5 MB a minute, so a 3-minute take is ~1.5 MB.
      const audio = await readFile(audioFile);
      const hintText = scriptSpokenText(script);
      // Every speech-to-text call is recorded on the take (provider, model, language, sound
      // level, error): the error card's developer detail shows it, so a failure has a reason.
      const level = await audioLevel(audioFile);
      const started = Date.now();
      const record = (ok: boolean, words: number, model: string | null, error: string | null): StudioSttRecord => ({
        at: new Date().toISOString(),
        provider: 'gemini',
        model: model || studioTimingModel() || null,
        language: script?.language || null,
        meanDb: level.meanDb,
        maxDb: level.maxDb,
        words,
        ok,
        error: error ? error.slice(0, 300) : null,
        ms: Date.now() - started,
      });
      const note = async (rec: StudioSttRecord) => {
        const line = `Studio STT take ${take.id}: ${rec.ok ? `${rec.words} words` : `failed: ${rec.error}`} (model ${rec.model}, language ${rec.language}, ${rec.meanDb} dB, ${rec.ms} ms)`;
        if (rec.ok) this.logger.log(line);
        else this.logger.warn(line);
        await Promise.resolve(opts.onRecord?.(rec)).catch(() => undefined);
      };
      let heard: { words?: unknown; model?: string; dryRun?: boolean };
      try {
        heard = (await this.ai.transcribeWordTimingsLong(
          orgId,
          audio,
          'audio/mpeg',
          {
            hintText,
            operationType: STUDIO_OPS.transcribe,
            durationSec: durationSec > 0 ? durationSec : undefined,
            model: studioTimingModel(),
          },
        )) as { words?: unknown; model?: string; dryRun?: boolean };
      } catch (err) {
        await note(record(false, 0, null, (err as Error)?.message || String(err)));
        throw err;
      }
      if (heard?.dryRun) return this.dryRunTranscript(script, durationSec);

      const heardWords = cleanHeardWords(heard?.words, durationSec);
      await note(
        record(heardWords.length > 0, heardWords.length, heard?.model ?? null, heardWords.length ? null : 'No words came back from speech-to-text'),
      );
      // The heard times can be guesses: lay them over the take's real speech (its pauses are exact).
      const words = snapWordsToSpeech(heardWords, await speechSpans(audioFile, durationSec));
      return {
        words,
        text: words.map((w) => w.w).join(' '),
        language: script?.language || undefined,
        model: heard?.model || undefined,
        matchRatio: scriptMatchRatio(words, script),
      };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  private dryRunTranscript(
    script: StudioScript,
    durationSec: number,
  ): StudioTranscript {
    const words = spreadScriptWords(script, durationSec);
    return {
      words,
      text: words.map((w) => w.w).join(' '),
      language: script?.language || undefined,
      model: DRY_RUN_MODEL,
      matchRatio: words.length ? 1 : 0,
    };
  }

  /** Studio files are private per organization: only keys under `studio/{org}/` are read. */
  private ownedKey(orgId: string, key: string | null | undefined): string {
    const clean = String(key ?? '').replace(/^\/+/, '');
    if (!clean) throw new StudioTakeError('This take has no uploaded file.');
    if (!clean.startsWith(`studio/${orgId}/`) || clean.includes('..'))
      throw new StudioTakeError('This take file cannot be used.');
    return clean;
  }

  private async download(key: string, file: string): Promise<void> {
    const found = await this.storage.downloadToFile(key, file);
    if (!found)
      throw new StudioTakeError(
        'The take file was not found. Upload the take again.',
      );
  }

  private async probe(file: string): Promise<VideoInfo> {
    try {
      return await probeVideo(file);
    } catch {
      throw new StudioTakeError(
        'This take could not be read. Record it again or upload an MP4.',
      );
    }
  }

  private assertLength(durationSec: number): void {
    if (durationSec > STUDIO_MAX_TAKE_SECONDS + TAKE_SECONDS_SLACK) {
      throw new StudioTakeError(
        `A take can be up to ${Math.round(STUDIO_MAX_TAKE_SECONDS / 60)} minutes long.`,
      );
    }
  }
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function runFfmpeg(args: string[], timeoutMs: number): Promise<void> {
  const bin = process.env.FFMPEG_PATH || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const child = spawn(
      bin,
      ['-hide_banner', '-loglevel', 'error', '-nostdin', ...args],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let err = '';
    child.stderr.on('data', (d) => (err = (err + d).slice(-4000)));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new StudioTakeError('Reading this take took too long.'));
    }, timeoutMs);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `ffmpeg failed (${code}): ${err.split('\n').filter(Boolean).slice(-2).join(' ')}`.slice(
              0,
              400,
            ),
          ),
        );
    });
  });
}

/** Mean and peak sound level of an audio file (ffmpeg volumedetect, dBFS); nulls when unknown. */
export async function audioLevel(audioFile: string): Promise<{ meanDb: number | null; maxDb: number | null }> {
  try {
    const stderr = await runFfmpegCapture(['-hide_banner', '-nostats', '-i', audioFile, '-af', 'volumedetect', '-f', 'null', '-']);
    return parseVolumeDetect(stderr);
  } catch {
    return { meanDb: null, maxDb: null };
  }
}

/** mean_volume / max_volume of ffmpeg volumedetect's log. */
export function parseVolumeDetect(stderr: string): { meanDb: number | null; maxDb: number | null } {
  const num = (re: RegExp) => {
    const m = String(stderr ?? '').match(re);
    return m ? Math.round(Number(m[1]) * 10) / 10 : null;
  };
  return { meanDb: num(/mean_volume:\s*(-?[\d.]+) dB/), maxDb: num(/max_volume:\s*(-?[\d.]+) dB/) };
}

/**
 * Where the audio is spoken (ffmpeg silencedetect: quieter than -35 dB for a quarter second is a
 * pause). An empty list (no ffmpeg output, an error) leaves the heard times as they are.
 */
export async function speechSpans(audioFile: string, durationSec: number) {
  try {
    const stderr = await runFfmpegCapture([
      '-hide_banner', '-nostats', '-i', audioFile, '-af', 'silencedetect=noise=-35dB:d=0.25', '-f', 'null', '-',
    ]);
    return speechSpansFromSilences(stderr, durationSec);
  } catch {
    return [];
  }
}
