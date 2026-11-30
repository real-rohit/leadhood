import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { RedisService } from '../../../core/redis/redis.service.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AvatarService } from './avatar.service.js';
import {
  AVATAR_SPEECH_PROVIDER,
  MAX_SCRIPT_CHARS,
  MOCK_VOICES,
  cleanWordTimings,
  type AvatarSpeechProvider,
} from './avatar-speech.util.js';
import {
  AVATAR_ASPECTS,
  BACKGROUND_IDS,
  MAX_TAKE_MS,
  STOCK_AVATAR_IDS,
  timelineForTake,
  type AvatarAspect,
} from './avatar-take.util.js';
import { AvatarRenderService } from './render/avatar-render.service.js';

export type AvatarRenderStatus = 'queued' | 'rendering' | 'done' | 'failed';

export interface AvatarRenderJob {
  id: string;
  status: AvatarRenderStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: string | null;
  scriptPreview: string;
  avatarId: string;
  backgroundId: string;
  aspect: AvatarAspect;
  quality: 'hd' | 'fullhd';
  voiceId: string;
  provider?: string;
  durationMs?: number;
  takeKey?: string;
  url?: string;
  timeline?: ReturnType<typeof timelineForTake>;
  error?: string;
}

export interface CreateAvatarRenderInput {
  script: string;
  avatarId?: string;
  backgroundId?: string;
  aspect?: string;
  quality?: string;
  voiceId?: string;
}

const JOB_TTL_S = 14 * 24 * 3600;
const LIST_MAX = 30;
export const DAILY_RENDER_LIMIT = 30;
/** A job not updated for this long was cut off (restart / deploy). */
const STALE_MS = 20 * 60 * 1000;

const jobKey = (org: string, id: string) => `vs:avatar:render:${org}:${id}`;
const listKey = (org: string) => `vs:avatar:renders:${org}`;
const dayKey = (org: string) =>
  `vs:avatar:renders-day:${org}:${new Date().toISOString().slice(0, 10)}`;

/** Normalises and checks the inputs of a server render. Pure; English errors. */
export function parseRenderInput(
  input: CreateAvatarRenderInput,
):
  | { ok: true; value: Required<CreateAvatarRenderInput> }
  | { ok: false; error: string } {
  const script = typeof input.script === 'string' ? input.script.trim() : '';
  if (!script) return { ok: false, error: 'Write a script first.' };
  if (script.length > MAX_SCRIPT_CHARS)
    return {
      ok: false,
      error: `The script can be at most ${MAX_SCRIPT_CHARS} characters.`,
    };
  const avatarId = input.avatarId ?? 'aarav';
  if (!(STOCK_AVATAR_IDS as readonly string[]).includes(avatarId))
    return {
      ok: false,
      error: `avatarId must be one of: ${STOCK_AVATAR_IDS.join(', ')}.`,
    };
  const backgroundId = input.backgroundId ?? 'studio';
  if (!(BACKGROUND_IDS as readonly string[]).includes(backgroundId))
    return {
      ok: false,
      error: `backgroundId must be one of: ${BACKGROUND_IDS.join(', ')}.`,
    };
  const aspect = input.aspect ?? '9:16';
  if (!(AVATAR_ASPECTS as readonly string[]).includes(aspect))
    return { ok: false, error: 'aspect must be 9:16, 1:1 or 16:9.' };
  const quality = input.quality ?? 'hd';
  if (quality !== 'hd' && quality !== 'fullhd')
    return { ok: false, error: 'quality must be hd or fullhd.' };
  const voiceId =
    typeof input.voiceId === 'string' && input.voiceId.trim()
      ? input.voiceId.trim()
      : 'mock-a';
  return {
    ok: true,
    value: { script, avatarId, backgroundId, aspect, quality, voiceId },
  };
}

/**
 * Avatar videos made on the server (for MCP and API callers): voice → headless render → MP4 in R2 →
 * Timeline v1. Jobs live in Redis for 14 days; one render runs at a time per server process.
 */
@Injectable()
export class AvatarRendersService {
  private readonly logger = new Logger(AvatarRendersService.name);
  private chain: Promise<void> = Promise.resolve();

  constructor(
    private readonly avatar: AvatarService,
    private readonly renderer: AvatarRenderService,
    private readonly storage: StorageService,
    private readonly redis: RedisService,
    @Inject(AVATAR_SPEECH_PROVIDER)
    private readonly speech: AvatarSpeechProvider,
  ) {}

  async catalog(orgId: string) {
    const opts = await this.avatar.options(orgId);
    return {
      ...opts,
      avatars: STOCK_AVATAR_IDS,
      backgrounds: BACKGROUND_IDS,
      qualities: ['hd', 'fullhd'],
      dailyLimit: DAILY_RENDER_LIMIT,
      note: 'Server renders use the stock presenters. "Make my avatar" (selfie) and 3D VRM avatars are made in the web Video Studio.',
    };
  }

  private async save(org: string, job: AvatarRenderJob) {
    job.updatedAt = new Date().toISOString();
    await this.redis.set(jobKey(org, job.id), JSON.stringify(job), JOB_TTL_S);
  }

  private async load(org: string, id: string): Promise<AvatarRenderJob | null> {
    const raw = await this.redis.get(jobKey(org, id));
    if (!raw) return null;
    const job = JSON.parse(raw) as AvatarRenderJob;
    const stale = Date.now() - Date.parse(job.updatedAt) > STALE_MS;
    if ((job.status === 'queued' || job.status === 'rendering') && stale) {
      job.status = 'failed';
      job.error =
        'The render was cut off (the server restarted). Make it again.';
    }
    return job;
  }

  async create(
    orgId: string,
    userId: string | null,
    input: CreateAvatarRenderInput,
  ) {
    await this.avatar.assertEnabled(orgId);
    const parsed = parseRenderInput(input);
    if (!parsed.ok) throw new BadRequestException(parsed.error);
    const v = parsed.value;
    // Server renders (also started by AI over MCP) only use the free sample voices: a paid voice
    // needs a person to confirm its cost first, which only the web Avatar step does.
    if (v.voiceId && !MOCK_VOICES.some((m) => m.id === v.voiceId)) {
      throw new BadRequestException(
        'Server renders use the free sample voices. Pick one of them, or make a paid-voice clip in the Avatar step of the Video Studio.',
      );
    }
    // INCR is atomic, so parallel calls cannot get past the limit.
    const client = this.redis.getClient();
    const used = await client.incr(dayKey(orgId));
    if (used === 1) await client.expire(dayKey(orgId), 26 * 3600);
    if (used > DAILY_RENDER_LIMIT) {
      throw new HttpException(
        `Today's limit of ${DAILY_RENDER_LIMIT} avatar videos is used. Try again tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const now = new Date().toISOString();
    const job: AvatarRenderJob = {
      id: randomUUID(),
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      createdBy: userId,
      scriptPreview: v.script.slice(0, 200),
      avatarId: v.avatarId,
      backgroundId: v.backgroundId,
      aspect: v.aspect as AvatarAspect,
      quality: v.quality as 'hd' | 'fullhd',
      voiceId: v.voiceId,
    };
    await this.save(orgId, job);
    const ids = JSON.parse(
      (await this.redis.get(listKey(orgId))) ?? '[]',
    ) as string[];
    await this.redis.set(
      listKey(orgId),
      JSON.stringify([job.id, ...ids].slice(0, LIST_MAX)),
      JOB_TTL_S,
    );
    this.chain = this.chain
      .then(() => this.run(orgId, job, v.script))
      .catch(() => undefined);
    return {
      id: job.id,
      status: job.status,
      message:
        'Queued. The video renders on the server in about 1-2x its length; check it with get_avatar_video.',
    };
  }

  private async run(orgId: string, job: AvatarRenderJob, script: string) {
    try {
      job.status = 'rendering';
      await this.save(orgId, job);
      const speech = await this.speech.getSpeech(script, job.voiceId, orgId);
      const words = cleanWordTimings(speech.words);
      if (speech.durationMs > MAX_TAKE_MS)
        throw new Error(
          'The script is too long: keep it under 3 minutes of speech.',
        );
      job.provider = speech.provider;
      const out = await this.renderer.render(
        {
          aspect: job.aspect,
          quality: job.quality,
          avatarId: job.avatarId,
          backgroundId: job.backgroundId,
          durationMs: speech.durationMs,
          words,
          visemes: speech.visemes,
        },
        speech.audio,
      );
      const name = this.storage.buildUniqueFileName(
        `${job.avatarId}-${job.aspect.replace(':', 'x')}.mp4`,
        'video/mp4',
      );
      const takeKey = this.storage.buildObjectKey(
        'products',
        orgId,
        'video-studio',
        'avatar-takes',
        name,
      );
      await this.storage.uploadBuffer(takeKey, out.mp4, 'video/mp4');
      job.status = 'done';
      job.durationMs = out.durationMs;
      job.takeKey = takeKey;
      job.url = this.storage.getPublicUrl(takeKey);
      job.timeline = timelineForTake({
        takeKey,
        durationMs: out.durationMs,
        aspect: job.aspect,
        words,
        faceBox: out.faceBox,
      });
      await this.save(orgId, job);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.logger.warn(`avatar render ${job.id} failed: ${msg}`);
      job.status = 'failed';
      job.error = msg.slice(0, 500);
      await this.save(orgId, job).catch(() => undefined);
    }
  }

  async get(orgId: string, id: string) {
    const job = await this.load(orgId, id);
    if (!job)
      throw new NotFoundException(
        'No avatar video with this id (they are kept for 14 days).',
      );
    return job;
  }

  async list(orgId: string) {
    const ids = JSON.parse(
      (await this.redis.get(listKey(orgId))) ?? '[]',
    ) as string[];
    const jobs = await Promise.all(ids.map((id) => this.load(orgId, id)));
    return {
      videos: jobs
        .filter((j): j is AvatarRenderJob => Boolean(j))
        .map((j) => ({ ...j, timeline: undefined })),
    };
  }
}
