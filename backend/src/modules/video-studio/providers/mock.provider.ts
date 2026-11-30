import { spawn } from 'node:child_process';
import { promises as fsp } from 'node:fs';
import path from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import {
  dryRunColor,
  dryRunSize,
} from '../../ai/utils/ai-studio-media.util.js';
import type { StudioVideoModel } from '../studio.types.js';
import {
  findModelSpec,
  MOCK_VIDEO_MODEL_ID,
  publicModels,
  snapModelSeconds,
  VIDEO_PROVIDER_LABELS,
} from './price-table.js';
import { makeClipTempDir } from './video-provider.http.js';
import type {
  StudioVideoPollResult,
  StudioVideoProvider,
  StudioVideoStartRequest,
  StudioVideoStartResult,
} from './video-provider.interface.js';
import {
  dryRunJobId,
  parseDryRunJobId,
  wrapPlaceholderText,
  type DryRunJob,
} from './video-provider.util.js';

const FFMPEG_TIMEOUT_MS = 60_000;
const MAX_PLACEHOLDER_SECONDS = 12;

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    child.stderr.on('data', (d) => (err = (err + d).slice(-2000)));
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('ffmpeg took too long'));
    }, FFMPEG_TIMEOUT_MS);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else {
        const tail = err.split('\n').filter(Boolean).slice(-2).join(' ');
        reject(new Error(`ffmpeg failed (${code}): ${tail}`.slice(0, 300)));
      }
    });
  });
}

/** A file path inside an ffmpeg filter option. */
const filterPath = (file: string) =>
  file.replace(/\\/g, '\\\\').replace(/:/g, '\\:').replace(/'/g, "\\'");

/**
 * Dry run and tests: no provider, no cost. start() only builds a job id; poll() makes a
 * placeholder clip on this machine with ffmpeg (a calm colour from the prompt, the prompt text
 * on top, silent audio) in the right shape and length. In a dry run the registry sends every
 * provider's start / poll here.
 */
@Injectable()
export class MockVideoProvider implements StudioVideoProvider {
  private readonly logger = new Logger(MockVideoProvider.name);
  readonly id = 'mock' as const;
  readonly label = VIDEO_PROVIDER_LABELS.mock;
  /** drawtext needs an ffmpeg built with freetype; remembered after the first miss. */
  private drawtext: boolean | null = null;

  models(): StudioVideoModel[] {
    return publicModels(this.id);
  }

  async isAvailable(): Promise<boolean> {
    return true;
  }

  estimateUsd(): number {
    return 0;
  }

  async start(
    _orgId: string,
    req: StudioVideoStartRequest,
  ): Promise<StudioVideoStartResult> {
    return this.startAs(this.id, req, req.seconds);
  }

  /** The placeholder job for another provider's request (seconds already snapped to its model). */
  async startAs(
    provider: string,
    req: Pick<StudioVideoStartRequest, 'prompt' | 'aspect'>,
    seconds: number,
  ): Promise<StudioVideoStartResult> {
    const prompt = String(req?.prompt || '').trim();
    if (!prompt) throw new Error('A clip prompt is needed');
    const spec = findModelSpec(this.id, MOCK_VIDEO_MODEL_ID);
    const secs = spec
      ? snapModelSeconds(spec, Number(seconds))
      : Math.min(
          MAX_PLACEHOLDER_SECONDS,
          Math.max(1, Math.round(Number(seconds) || 1)),
        );
    return {
      jobId: dryRunJobId(provider, req.aspect, secs, prompt),
      dryRun: true,
    };
  }

  async poll(
    _orgId: string,
    _modelId: string,
    jobId: string,
  ): Promise<StudioVideoPollResult> {
    const job = parseDryRunJobId(jobId);
    if (!job) return { done: true, error: 'Unknown dry-run clip', costUsd: 0 };
    try {
      const file = await this.makeClip(job);
      return {
        done: true,
        video: { path: file },
        mime: 'video/mp4',
        costUsd: 0,
      };
    } catch (err) {
      return {
        done: true,
        error:
          `The dry-run placeholder clip could not be made: ${(err as Error)?.message || err}`.slice(
            0,
            300,
          ),
        costUsd: 0,
      };
    }
  }

  private async makeClip(job: DryRunJob): Promise<string> {
    const { width, height } = dryRunSize(job.aspect);
    const hex = dryRunColor(`${job.provider}:${job.text}`)
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('');
    const length = String(
      Math.min(Math.max(1, Math.round(job.seconds)), MAX_PLACEHOLDER_SECONDS),
    );
    const dir = await makeClipTempDir();
    const out = path.join(dir, 'clip.mp4');
    const args = (videoFilter: string | null) => [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=0x${hex}:s=${width}x${height}:r=24:d=${length}`,
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=44100:cl=stereo',
      '-t',
      length,
      ...(videoFilter ? ['-vf', videoFilter] : []),
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '64k',
      '-movflags',
      '+faststart',
      out,
    ];
    try {
      const text = wrapPlaceholderText(`AI clip (${job.provider}) ${job.text}`);
      if (this.drawtext !== false && text) {
        const textFile = path.join(dir, 'prompt.txt');
        await fsp.writeFile(textFile, text, 'utf8');
        const fontSize = Math.max(14, Math.round(width / 20));
        const filter =
          `drawtext=textfile='${filterPath(textFile)}':expansion=none:fontcolor=white:` +
          `fontsize=${fontSize}:line_spacing=6:x=(w-text_w)/2:y=(h-text_h)/2:` +
          'box=1:boxcolor=black@0.35:boxborderw=12';
        try {
          await runFfmpeg(args(filter));
          this.drawtext = true;
          return out;
        } catch (err) {
          // No freetype / no font on this machine: a plain colour clip still has the right shape.
          if (this.drawtext === null) {
            this.logger.warn(
              `Placeholder clips are made without text: ${(err as Error)?.message || err}`,
            );
          }
          this.drawtext = false;
        }
      }
      await runFfmpeg(args(null));
      return out;
    } catch (err) {
      await fsp
        .rm(dir, { recursive: true, force: true })
        .catch(() => undefined);
      throw err;
    }
  }
}
