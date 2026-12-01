import {
  BadRequestException,
  ConflictException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { studioProjects } from '../../../core/database/schema/video_studio.js';
import { videoDesignSettings } from '../../../core/database/schema/video_design_settings.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { probeMedia, runFfmpeg } from '../render/ffmpeg-runner.js';
import { renderSize, smartCrop } from '../render/smart-crop.js';
import {
  downloadClipToTempFile,
  isTransientProviderError,
  providerJson,
} from '../providers/video-provider.http.js';
import {
  pickVideoUrl,
  providerErrorText,
  replicateJobState,
} from '../providers/video-provider.util.js';
import { costConfirmed } from '../studio-broll-plan.util.js';
import { StudioBrollCostConfirmError } from '../studio-broll.service.js';
import {
  STUDIO_OPS,
  studioAiDryRun,
  type StudioAspect,
  type TimelineV1,
} from '../studio.types.js';
import { isStudioKeyOfOrg, isUuid } from '../studio-upload.util.js';
import { VideoStudioService } from '../video-studio.service.js';
import {
  BG_LIBRARY,
  BG_MATTING_MODEL,
  BG_PRICES,
  backgroundSegmentChains,
  borderKeyColor,
  cleanBackgroundChoice,
  cleanPolish,
  fillSignature,
  isBackgroundInstruction,
  matteUsd,
  needsServerWork,
  optionPrices,
  quoteBackground,
  rangesToMatte,
  takeRanges,
  type BgChoice,
  type BgMatte,
  type BgMediaInfo,
  type BgQuote,
  type BgRenderInput,
  type StudioBackground,
} from './studio-background.util.js';
import { localMatteAvailable, runLocalMatte } from './local-matte.js';

const REPLICATE_API = 'https://api.replicate.com/v1';
/** Next look at a matting job. */
export const BG_POLL_DELAY_MS = 8_000;
const BG_POLL_DELAY_DRY_RUN_MS = 1_000;
/** A matting job that is not done after this is given up. */
const BG_POLL_MAX_MS = 20 * 60 * 1000;
const FFMPEG_TIMEOUT_MS = 10 * 60 * 1000;

export interface StudioBackgroundJobData {
  orgId: string;
  projectId: string;
  userId?: string | null;
}

const BG_UPLOAD_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

/** A background job with no news for this long is taken as lost (a new choice may replace it). */
const BG_STALE_MS = 30 * 60 * 1000;

function stillWorking(bg: StudioBackground | null): boolean {
  if (bg?.status !== 'working') return false;
  const at = Date.parse(bg.updatedAt ?? '');
  return !Number.isFinite(at) || Date.now() - at < BG_STALE_MS;
}

/** A readable reason for the person (fixed English sentences). */
class BackgroundStepError extends Error {}

/**
 * New background for selfie / talking-head videos: prices every option, applies a choice (free
 * ones at once, paid ones in a background job after the cost was confirmed), makes the person
 * matte (Replicate Robust Video Matting, or the same model on our own server when no Replicate key
 * is set; a local oval matte in dry run), the AI picture and the
 * AI fine-tune, and keeps the result in timelineMeta.background for the render.
 */
@Injectable()
export class StudioBackgroundService {
  private readonly logger = new Logger(StudioBackgroundService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly ai: AiCoreService,
    private readonly studio: VideoStudioService,
  ) {}

  private get db() {
    return this.database.db;
  }

  // ================================================================ read

  private async projectRow(orgId: string, projectId: string) {
    if (!isUuid(projectId)) throw new NotFoundException('Video not found');
    const [row] = await this.db
      .select()
      .from(studioProjects)
      .where(
        and(
          eq(studioProjects.id, projectId),
          eq(studioProjects.organizationId, orgId),
          isNull(studioProjects.deletedAt),
        ),
      )
      .limit(1);
    if (!row) throw new NotFoundException('Video not found');
    return row;
  }

  private current(row: { timelineMeta: unknown }): StudioBackground | null {
    const bg = (row.timelineMeta as { background?: StudioBackground } | null)?.background;
    return bg && typeof bg === 'object' ? bg : null;
  }

  private ranges(row: { timeline: unknown }) {
    return takeRanges(((row.timeline as TimelineV1 | null)?.aroll ?? []) as never);
  }

  private async imageUsd(orgId: string): Promise<number> {
    try {
      const usd = await this.ai.studioImageEstimateUsd(orgId);
      return usd > 0 ? usd : 0.04;
    } catch {
      return 0.04;
    }
  }

  /** True when the cut-out runs on our own server (no Replicate key here, local model ready). */
  private async usesLocalMatte(orgId: string): Promise<boolean> {
    if (!localMatteAvailable()) return false;
    const info = await this.ai.videoProviderKeyInfo(orgId, 'replicate').catch(() => null);
    return !info?.key;
  }

  private async mattingUsdPerSecond(orgId: string): Promise<number> {
    if (await this.usesLocalMatte(orgId)) return 0;
    const table = BG_PRICES.mattingUsdPerSecond;
    try {
      const usd = await this.ai.mediaQuoteUsd('replicate', BG_MATTING_MODEL, { seconds: 1 }, table);
      return usd > 0 ? usd : table;
    } catch {
      return table;
    }
  }

  /** The org's brand colour (video design settings), or null. */
  private async brandColor(orgId: string): Promise<string | null> {
    try {
      const [row] = await this.db
        .select({ bg1: videoDesignSettings.brandBg1, accent: videoDesignSettings.brandAccent })
        .from(videoDesignSettings)
        .where(eq(videoDesignSettings.organizationId, orgId))
        .limit(1);
      const c = (row?.bg1 || row?.accent || '').toLowerCase();
      return /^#[0-9a-f]{6}$/.test(c) ? c : null;
    } catch {
      return null;
    }
  }

  /** The person's view of the background (no job internals). */
  view(bg: StudioBackground | null) {
    if (!bg) return null;
    const { pending: _p, quotedUsd: _q, ...rest } = bg;
    return { ...rest, mattes: (bg.mattes ?? []).length };
  }

  /**
   * Every option with its price (USD; the MCP edge and the web show credits), the current
   * background and the Studio backdrops. Free to call.
   */
  async options(orgId: string, projectId: string) {
    await this.studio.assertEnabled(orgId);
    const row = await this.projectRow(orgId, projectId);
    const current = this.current(row);
    const ranges = this.ranges(row);
    const dryRun = studioAiDryRun();
    const prices = optionPrices({
      ranges,
      current,
      imageUsd: await this.imageUsd(orgId),
      mattingUsdPerSecond: await this.mattingUsdPerSecond(orgId),
      dryRun,
    });
    const seconds = Math.round(ranges.reduce((s, r) => s + (r.toMs - r.fromMs), 0) / 100) / 10;
    return {
      projectId,
      hasTimeline: !!row.timeline && ranges.length > 0,
      seconds,
      dryRun,
      prices: {
        removal: {
          chromaUsd: prices.removal.chroma,
          portraitUsd: prices.removal.portrait,
          softUsd: prices.removal.soft,
        },
        fill: Object.fromEntries(
          Object.entries(prices.fill).map(([k, v]) => [`${k}Usd`, v]),
        ),
        polishUsd: prices.polish,
        autoUsd: prices.auto,
        mattingSeconds: prices.mattingSeconds,
      },
      library: BG_LIBRARY.map((l) => ({ id: l.id, label: l.label, from: l.from, to: l.to })),
      brandColor: await this.brandColor(orgId),
      current: this.view(current),
    };
  }

  /** What a choice costs now (what the person confirms). */
  async quote(orgId: string, projectId: string, input: unknown): Promise<BgQuote & { choice: BgChoice }> {
    await this.studio.assertEnabled(orgId);
    const row = await this.projectRow(orgId, projectId);
    const choice = this.checkChoice(orgId, input);
    const q = quoteBackground(choice, {
      ranges: this.ranges(row),
      current: this.current(row),
      imageUsd: await this.imageUsd(orgId),
      mattingUsdPerSecond: await this.mattingUsdPerSecond(orgId),
      dryRun: studioAiDryRun(),
    });
    return { ...q, choice };
  }

  /**
   * Auto edit: what a background choice costs before the AI edit has cut the video. With no
   * timeline yet, every take counts whole (the cut only makes it shorter), so this is the most
   * the background can cost; after the edit the real quote is made again and never charged above.
   */
  async quoteForAutoEdit(orgId: string, projectId: string, choice: BgChoice): Promise<BgQuote> {
    const row = await this.projectRow(orgId, projectId);
    let ranges = this.ranges(row);
    if (!ranges.length) {
      const takes = await this.studio.takesOf(projectId);
      ranges = takes
        .filter((t) => t.storageKey && t.status !== 'failed' && t.status !== 'uploading' && t.device !== 'tts' && t.device !== 'avatar')
        .map((t) => ({ takeKey: t.storageKey!, fromMs: 0, toMs: Math.max(1000, Math.round(Number(t.durationSec ?? 0) * 1000)) }));
    }
    return quoteBackground(choice, {
      ranges,
      current: this.current(row),
      imageUsd: await this.imageUsd(orgId),
      mattingUsdPerSecond: await this.mattingUsdPerSecond(orgId),
      dryRun: studioAiDryRun(),
    });
  }

  /** The org's brand colour (Video design settings), or null. */
  async brandColorOf(orgId: string): Promise<string | null> {
    return this.brandColor(orgId);
  }

  /**
   * Auto edit: one sentence describing the AI background for this video, from the skill's theme
   * map (industry → background ideas, palette), the person's note and the script, never one of
   * the brand's last backgrounds. The AI never draws logos or text (the logo is the real file).
   */
  async themePrompt(
    orgId: string,
    row: { title: string; script: unknown },
    userId: string | null,
    hint: { theme?: string | null; note?: string | null; avoid?: string[] },
  ): Promise<string> {
    const fallback = `A clean, softly lit modern studio that suits a video about: ${row.title}, empty centre, no text, no logos`.slice(0, 300);
    if (studioAiDryRun()) return fallback;
    try {
      const script = JSON.stringify(row.script ?? {}).slice(0, 1500);
      const parts = [
        `Video title: ${row.title}`,
        `Script (JSON): ${script}`,
        hint.note?.trim() ? `The person's note: ${hint.note.trim().slice(0, 300)}` : '',
        hint.theme?.trim() ? `The video skill's theme rules (find the industry of this video and use its background ideas and palette):
${hint.theme.trim().slice(0, 1800)}` : '',
        hint.avoid?.length ? `Do not repeat any of these recent backgrounds:
- ${hint.avoid.slice(0, 10).map((a) => a.slice(0, 160)).join('\n- ')}` : '',
        'Describe in one sentence (max 35 words) the background behind the speaker: a real place or a studio set that fits the industry, with its palette, an empty centre behind the person, no people, no text, no logos.',
      ].filter(Boolean);
      const res = await this.ai.generateText(
        orgId,
        STUDIO_OPS.script,
        parts.join('\n\n'),
        'You choose backgrounds for short business videos. Answer with the one sentence only.',
        false,
        'low',
        undefined,
        undefined,
        userId ?? undefined,
      );
      const line = String(res?.text || '').replace(/\s+/g, ' ').trim().replace(/^"|"$/g, '');
      return line.length >= 8 ? line.slice(0, 400) : fallback;
    } catch (err) {
      this.logger.warn(`Auto edit background theme fell back: ${(err as Error).message}`);
      return fallback;
    }
  }

  private checkChoice(orgId: string, input: unknown): BgChoice {
    const { value, error } = cleanBackgroundChoice(input);
    if (!value) throw new BadRequestException(error ?? 'Choose a background.');
    if (value.fill.mediaKey && !isStudioKeyOfOrg(value.fill.mediaKey, orgId)) {
      throw new BadRequestException(
        'The background file does not belong to this organization.',
      );
    }
    return value;
  }

  // ================================================================ apply

  /**
   * Saves a background choice. Free choices are ready at once; a paid one (portrait cut-out, AI
   * picture, AI fine-tune, fully AI) needs confirmCostUsd ≥ the quote (else nothing starts and the
   * answer is a cost confirmation request) and then runs in the background. Never charged above
   * the confirmed quote.
   */
  async apply(
    orgId: string,
    userId: string | null,
    projectId: string,
    input: unknown,
    confirmCostUsd?: number,
  ) {
    await this.studio.assertEnabled(orgId);
    const row = await this.projectRow(orgId, projectId);
    if (row.status === 'processing' || row.status === 'rendering') {
      throw new ConflictException('Wait for the AI edit or the render to finish first.');
    }
    const ranges = this.ranges(row);
    if (!ranges.length) {
      throw new BadRequestException(
        'A new background needs a recorded video. Run the AI edit first.',
      );
    }
    const current = this.current(row);
    if (stillWorking(current)) {
      throw new ConflictException('The background is being made. Wait for it to finish.');
    }
    const choice = this.checkChoice(orgId, input);
    if (choice.fill.kind === 'brand' && !choice.fill.color) {
      const brand = await this.brandColor(orgId);
      if (!brand) {
        throw new BadRequestException(
          'Set your brand colour first (Video design settings), or pick a colour.',
        );
      }
      choice.fill.color = brand;
    }
    const quote = quoteBackground(choice, {
      ranges,
      current,
      imageUsd: await this.imageUsd(orgId),
      mattingUsdPerSecond: await this.mattingUsdPerSecond(orgId),
      dryRun: studioAiDryRun(),
    });
    if (!costConfirmed(confirmCostUsd, quote.totalUsd)) {
      throw new StudioBrollCostConfirmError(quote.totalUsd);
    }
    if (quote.totalUsd > 0) {
      const op = quote.lines.some((l) => l.item === 'matting') ? STUDIO_OPS.aiVideo : STUDIO_OPS.image;
      await this.ai.assertStudioSpendAllowed(orgId, quote.totalUsd, op);
    }

    // What stays from the current background (made for the same takes / fill).
    const keep: Partial<StudioBackground> = {
      mattes: current?.mattes ?? [],
      costUsd: current?.costUsd ?? 0,
    };
    const sameAi =
      !choice.auto &&
      choice.fill.kind === 'ai' &&
      current?.fill?.kind === 'ai' &&
      !!current.fill.mediaKey &&
      current.aiPromptFor === choice.fill.prompt;
    if (sameAi) {
      choice.fill.mediaKey = current!.fill.mediaKey;
      keep.aiPromptFor = current!.aiPromptFor;
    }
    const samePolish =
      !choice.auto &&
      !!choice.polish &&
      !!current?.polishParams &&
      current.removal === choice.removal &&
      current.polishFor === fillSignature(choice.fill);
    if (samePolish) {
      keep.polishParams = current!.polishParams;
      keep.polishFor = current!.polishFor;
    }
    const work = needsServerWork(choice, quote, current, ranges);
    const next: StudioBackground = {
      ...choice,
      ...keep,
      status: work ? 'working' : 'ready',
      error: null,
      quotedUsd: quote.totalUsd,
      pending: null,
      updatedAt: new Date().toISOString(),
    };
    await this.save(orgId, projectId, () => next);
    if (work) {
      await this.studio.enqueueBackground({ orgId, projectId, userId }, 0);
    }
    return { background: this.view(next), quote, started: work };
  }

  /**
   * A picture (JPEG / PNG / WebP, ≤ 15 MB) or a clip (MP4 / WebM / MOV, ≤ 140 MB) for the
   * background, sent as raw bytes. Returns its storage key for fill.mediaKey. Nothing is charged.
   */
  async upload(orgId: string, projectId: string, body: unknown, mimeType: string) {
    await this.studio.assertEnabled(orgId);
    await this.projectRow(orgId, projectId);
    const mime = String(mimeType || '').toLowerCase().split(';')[0].trim();
    const ext = BG_UPLOAD_EXT[mime];
    if (!ext) throw new BadRequestException('Send a JPEG, PNG or WebP picture, or an MP4, WebM or MOV video.');
    if (!Buffer.isBuffer(body) || !body.length) throw new BadRequestException('The file is empty.');
    const isImage = mime.startsWith('image/');
    if (isImage && body.length > 15 * 1024 * 1024) {
      throw new BadRequestException('The picture is too large (15 MB at most).');
    }
    const key = this.key(orgId, projectId, `upload-${Date.now()}.${ext}`);
    await this.storage.uploadBuffer(key, body, mime);
    return { mediaKey: key, kind: isImage ? 'image' : 'video' };
  }

  /** Takes the new background off (the video renders as filmed). Made files stay for reuse. */
  async remove(orgId: string, projectId: string) {
    await this.studio.assertEnabled(orgId);
    const row = await this.projectRow(orgId, projectId);
    if (stillWorking(this.current(row))) {
      throw new ConflictException('The background is being made. Wait for it to finish.');
    }
    await this.save(orgId, projectId, () => null);
    return { removed: true };
  }

  /** Writes timelineMeta.background under the row lock (editor saves take the same lock). */
  private async save(
    orgId: string,
    projectId: string,
    change: (bg: StudioBackground | null) => StudioBackground | null,
  ): Promise<StudioBackground | null> {
    const out = await this.db.transaction(async (tx) => {
      const [locked] = await tx
        .select({ timelineMeta: studioProjects.timelineMeta })
        .from(studioProjects)
        .where(and(eq(studioProjects.id, projectId), eq(studioProjects.organizationId, orgId)))
        .for('update')
        .limit(1);
      if (!locked) return null;
      const meta = { ...((locked.timelineMeta ?? {}) as Record<string, unknown>) };
      const next = change((meta.background as StudioBackground) ?? null);
      if (next) meta.background = next;
      else delete meta.background;
      // An old preview no longer shows the right background.
      delete meta.previewKey;
      delete meta.previewAt;
      await tx
        .update(studioProjects)
        .set({ timelineMeta: meta, updatedAt: new Date() })
        .where(eq(studioProjects.id, projectId));
      return next;
    });
    await this.studio.emitCurrent(orgId, projectId).catch(() => undefined);
    return out;
  }

  // ================================================================ the job

  /** `background` job: one step per run; waits on matting jobs by re-queueing itself. */
  async runJob(data: StudioBackgroundJobData): Promise<{ status: string }> {
    const { orgId, projectId } = data;
    if (!(await this.studio.isEnabled(orgId))) return { status: 'skipped' };
    const row = await this.studio.findProject(orgId, projectId);
    if (!row) return { status: 'missing' };
    const bg = this.current(row);
    if (!bg || bg.status !== 'working') return { status: bg?.status ?? 'none' };
    try {
      const done = await this.step(orgId, row, bg, data.userId ?? null);
      if (!done) {
        await this.studio.enqueueBackground(
          data,
          studioAiDryRun() ? BG_POLL_DELAY_DRY_RUN_MS : BG_POLL_DELAY_MS,
        );
        return { status: 'working' };
      }
      return { status: 'ready' };
    } catch (err) {
      const msg =
        err instanceof BackgroundStepError
          ? err.message
          : 'The new background could not be made. Try again.';
      this.logger.warn(
        `Studio background for project ${projectId} failed: ${(err as Error)?.message}`,
      );
      await this.save(orgId, projectId, (cur) =>
        cur ? { ...cur, status: 'failed', error: msg, pending: null } : cur,
      );
      return { status: 'failed' };
    }
  }

  /** Runs what is left; true when the background is ready. */
  private async step(
    orgId: string,
    row: Awaited<ReturnType<VideoStudioService['findProject']>> & object,
    bg: StudioBackground,
    userId: string | null,
  ): Promise<boolean> {
    const projectId = row.id;
    let budget = Math.max(0, bg.quotedUsd ?? 0);
    let spent = 0;
    const work: StudioBackground = { ...bg, fill: { ...bg.fill } };
    const startedAt = Date.parse(work.pending?.startedAt ?? '') || Date.now();

    // 1. Fully AI: the AI picks the background from the brief.
    if (work.auto && !work.fill.prompt) {
      work.fill.prompt = await this.pickPrompt(orgId, row, userId);
      const usd = studioAiDryRun() ? 0 : BG_PRICES.autoPickUsd;
      budget -= usd;
      work.costUsd = Math.round(((work.costUsd ?? 0) + usd) * 10_000) / 10_000;
      await this.addProjectCost(projectId, usd);
      await this.save(orgId, projectId, () => ({ ...work }));
    }

    // 2. Portrait: person mattes per take.
    if (work.removal === 'portrait') {
      const ranges = this.ranges(row);
      const todo = rangesToMatte(ranges, work.mattes);
      if (todo.length) {
        if (!work.pending?.mattes?.length) {
          const perSecond = await this.mattingUsdPerSecond(orgId);
          work.pending = { startedAt: new Date().toISOString(), mattes: [] };
          for (const r of todo) {
            const quoted = studioAiDryRun() ? 0 : Math.min(budget, matteUsd(r.toMs - r.fromMs, perSecond));
            budget -= quoted;
            const jobId = await this.startMatte(orgId, projectId, r.takeKey, r.fromMs, r.toMs - r.fromMs);
            work.pending.mattes!.push({
              takeKey: r.takeKey,
              offsetMs: r.fromMs,
              durMs: r.toMs - r.fromMs,
              jobId,
              quotedUsd: quoted,
            });
          }
          await this.save(orgId, projectId, () => ({ ...work }));
          return false;
        }
        const left: NonNullable<NonNullable<StudioBackground['pending']>['mattes']> = [];
        const made: BgMatte[] = [...(work.mattes ?? [])];
        for (const p of work.pending.mattes) {
          const matte = await this.pollMatte(orgId, projectId, p);
          if (matte === null) left.push(p);
          else {
            made.push(matte);
            spent += p.quotedUsd;
          }
        }
        work.mattes = made.filter(
          (m, i, all) => all.findIndex((x) => x.matteKey === m.matteKey) === i,
        );
        work.pending = left.length ? { ...work.pending, mattes: left } : null;
        work.costUsd = Math.round(((work.costUsd ?? 0) + spent) * 10_000) / 10_000;
        await this.addProjectCost(projectId, spent);
        await this.save(orgId, projectId, () => ({ ...work }));
        if (left.length) {
          if (Date.now() - startedAt > BG_POLL_MAX_MS) {
            throw new BackgroundStepError('The person cut-out took too long and was stopped.');
          }
          return false;
        }
        spent = 0;
      }
    }

    // 3. AI picture.
    if (work.fill.kind === 'ai' && (!work.fill.mediaKey || work.aiPromptFor !== work.fill.prompt)) {
      const wish = work.fill.prompt?.trim() || '';
      // "Use a background that suits the script" is an instruction, not a picture: the image
      // model answers it with text. Such a wish is first turned into a scene from the script.
      const scene = isBackgroundInstruction(wish)
        ? await this.pickPrompt(orgId, row, userId, wish)
        : wish || 'A clean, softly lit modern studio backdrop';
      const imageOf = (s: string) =>
        this.ai.generateStudioImage(
          orgId,
          `${s}. A background for a person speaking to the camera: no people, no text, soft depth of field.`,
          { aspect: (row.aspect as StudioAspect) || '9:16', operationType: STUDIO_OPS.image },
        );
      let image: Awaited<ReturnType<typeof imageOf>>;
      try {
        image = await imageOf(scene);
      } catch (err) {
        if (!/did not return an image/i.test((err as Error)?.message || '')) throw err;
        // One more try with a plain scene written from the script (and the wish).
        this.logger.warn(`Background picture had no image, retrying with a script scene: ${(err as Error).message}`);
        image = await imageOf(await this.pickPrompt(orgId, row, userId, wish));
      }
      const mime = (image.mime || 'image/png').toLowerCase();
      const key = this.key(orgId, projectId, `ai-${Date.now()}.${mime.includes('jpeg') ? 'jpg' : 'png'}`);
      await this.storage.uploadBuffer(key, image.buffer, mime);
      work.fill.mediaKey = key;
      work.aiPromptFor = work.fill.prompt ?? null;
      spent += image.dryRun ? 0 : Math.max(0, Number(image.costUsd) || 0);
    }

    // 4. AI fine-tune (light, colour and edge match).
    if (work.polish && work.removal !== 'soft' && work.polishFor !== fillSignature(work.fill)) {
      work.polishParams = await this.polish(orgId, row, work);
      work.polishFor = fillSignature(work.fill);
      spent += studioAiDryRun() ? 0 : BG_PRICES.polishUsd;
    }

    work.status = 'ready';
    work.updatedAt = new Date().toISOString();
    work.error = null;
    work.pending = null;
    work.costUsd = Math.round(((work.costUsd ?? 0) + spent) * 10_000) / 10_000;
    work.updatedAt = new Date().toISOString();
    await this.save(orgId, projectId, () => work);
    if (spent > 0) await this.addProjectCost(projectId, spent);
    return true;
  }

  private key(orgId: string, projectId: string, name: string): string {
    return this.storage.buildObjectKey('studio', orgId, projectId, 'background', name);
  }

  private async addProjectCost(projectId: string, usd: number): Promise<void> {
    if (!(usd > 0)) return;
    await this.db
      .update(studioProjects)
      .set({
        costUsd: sql`${studioProjects.costUsd} + ${usd.toFixed(4)}::numeric`,
        updatedAt: new Date(),
      })
      .where(eq(studioProjects.id, projectId));
  }

  // ================================================================ matting

  /** Cuts the used part of a take (720p, no sound) and stores it; returns its key and local path. */
  private async cutTake(
    orgId: string,
    projectId: string,
    takeKey: string,
    fromMs: number,
    durMs: number,
    dir: string,
  ): Promise<{ key: string; path: string }> {
    if (!isStudioKeyOfOrg(takeKey, orgId)) {
      throw new BackgroundStepError('The recording does not belong to this organization.');
    }
    const src = join(dir, 'take');
    if (!(await this.storage.downloadToFile(takeKey, src))) {
      throw new BackgroundStepError('The recording could not be loaded.');
    }
    const out = join(dir, 'cut.mp4');
    await runFfmpeg(
      [
        '-y', '-hide_banner', '-nostdin', '-loglevel', 'error',
        '-ss', String(fromMs / 1000), '-t', String(durMs / 1000), '-i', src,
        '-vf', "scale='if(gt(iw,ih),-2,720)':'if(gt(iw,ih),720,-2)',fps=30",
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
        out,
      ],
      { cwd: dir, durationMs: durMs, timeoutMs: FFMPEG_TIMEOUT_MS },
    );
    const hash = createHash('sha1').update(`${takeKey}:${fromMs}:${durMs}`).digest('hex').slice(0, 12);
    const key = this.key(orgId, projectId, `cut-${hash}.mp4`);
    await this.storage.uploadFile(key, out, 'video/mp4');
    return { key, path: out };
  }

  /** Starts a matte job; returns the provider job id ("dry:<key>" when the matte was made locally). */
  private async startMatte(
    orgId: string,
    projectId: string,
    takeKey: string,
    fromMs: number,
    durMs: number,
  ): Promise<string> {
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-bg-'));
    try {
      const cut = await this.cutTake(orgId, projectId, takeKey, fromMs, durMs, dir);
      if (studioAiDryRun()) {
        // Dry run: an oval matte made by ffmpeg stands in for the AI cut-out.
        const info = await probeMedia(cut.path);
        const W = info.width || 720;
        const H = info.height || 1280;
        const matte = join(dir, 'matte.mp4');
        await runFfmpeg(
          [
            '-y', '-hide_banner', '-nostdin', '-loglevel', 'error',
            '-f', 'lavfi', '-i', `color=c=black:s=${W}x${H}:r=30:d=${durMs / 1000}`,
            '-vf', `format=gray,geq=lum='255*clip((1-hypot((X-${Math.round(W / 2)})/${Math.round(W * 0.36)}\\,(Y-${Math.round(H * 0.62)})/${Math.round(H * 0.5)}))/0.15\\,0\\,1)'`,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', matte,
          ],
          { cwd: dir, durationMs: durMs, timeoutMs: FFMPEG_TIMEOUT_MS },
        );
        const key = this.key(orgId, projectId, `matte-${Date.now()}-${fromMs}.mp4`);
        await this.storage.uploadFile(key, matte, 'video/mp4');
        await this.storage.delete(cut.key).catch(() => undefined);
        return `dry:${key}`;
      }
      const info = await this.ai.videoProviderKeyInfo(orgId, 'replicate');
      if (!info?.key && localMatteAvailable()) {
        // No Replicate key: the cut-out is made on our own server (free).
        const size = await probeMedia(cut.path);
        const matte = join(dir, 'matte.mp4');
        try {
          await runLocalMatte(cut.path, matte, { width: size.width || 720, height: size.height || 1280 }, durMs);
        } catch (err) {
          this.logger.warn(`Local background matte failed: ${(err as Error).message}`);
          throw new BackgroundStepError('The AI person cut-out failed. Try again or use a green screen.');
        }
        const key = this.key(orgId, projectId, `matte-local-${Date.now()}-${fromMs}.mp4`);
        await this.storage.uploadFile(key, matte, 'video/mp4');
        await this.storage.delete(cut.key).catch(() => undefined);
        return `local:${key}`;
      }
      if (!info?.key) {
        throw new BackgroundStepError(
          'The AI person cut-out is not set up yet. Use a green screen or soft blur for now.',
        );
      }
      const url = await this.storage.signedDownloadUrl(cut.key, {
        fileName: 'cut.mp4',
        contentType: 'video/mp4',
        expiresInSeconds: 6 * 3600,
      });
      if (!url) throw new BackgroundStepError('The recording could not be shared with the cut-out service.');
      const headers = { Authorization: `Bearer ${info.key}` };
      const model = await providerJson('Replicate', `${REPLICATE_API}/models/${BG_MATTING_MODEL}`, { headers });
      const version = String(model?.latest_version?.id || '');
      if (!/^[a-f0-9]{20,}$/i.test(version)) {
        throw new BackgroundStepError('The AI person cut-out service is not available right now.');
      }
      // Never retried: a second POST would start (and bill) a second job.
      const job = await providerJson('Replicate', `${REPLICATE_API}/predictions`, {
        method: 'POST',
        headers,
        body: { version, input: { input_video: url, output_type: 'alpha-mask' } },
        start: true,
      });
      const id = String(job?.id || '');
      if (!/^[a-z0-9]{6,}$/i.test(id)) {
        throw new BackgroundStepError('The AI person cut-out did not start. Try again.');
      }
      return `replicate:${id}:${cut.key}`;
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** One look at a matte job: the matte when done, null while it runs. Throws when it failed. */
  private async pollMatte(
    orgId: string,
    projectId: string,
    p: { takeKey: string; offsetMs: number; durMs: number; jobId: string | null; quotedUsd: number },
  ): Promise<BgMatte | null> {
    const jobId = p.jobId ?? '';
    if (jobId.startsWith('dry:')) {
      return { takeKey: p.takeKey, matteKey: jobId.slice(4), offsetMs: p.offsetMs, durMs: p.durMs };
    }
    if (jobId.startsWith('local:')) {
      return { takeKey: p.takeKey, matteKey: jobId.slice(6), offsetMs: p.offsetMs, durMs: p.durMs };
    }
    const [, remoteId, cutKey] = jobId.match(/^replicate:([a-z0-9]+):(.+)$/i) ?? [];
    if (!remoteId) throw new BackgroundStepError('The AI person cut-out was lost. Try again.');
    const info = await this.ai.videoProviderKeyInfo(orgId, 'replicate');
    if (!info?.key) throw new BackgroundStepError('The AI person cut-out is not set up yet. Use a green screen or soft blur for now.');
    let data: any;
    try {
      data = await providerJson('Replicate', `${REPLICATE_API}/predictions/${remoteId}`, {
        headers: { Authorization: `Bearer ${info.key}` },
      });
    } catch (err) {
      if (isTransientProviderError(err)) return null;
      throw err;
    }
    const state = replicateJobState(data?.status);
    if (state === 'pending') return null;
    // Paid once it ran, whether or not it worked.
    if (p.quotedUsd > 0) {
      await this.ai.logExternalMediaUsage(orgId, {
        operationType: STUDIO_OPS.aiVideo,
        provider: 'replicate',
        model: BG_MATTING_MODEL,
        costUsd: p.quotedUsd,
        meta: { projectId, background: 'matte', seconds: Math.round(p.durMs / 1000) },
        ownKey: info.ownKey,
      });
    }
    if (state === 'failed') {
      this.logger.warn(`Background matte ${remoteId} failed: ${providerErrorText(data?.error, 'failed')}`);
      throw new BackgroundStepError('The AI person cut-out failed. Try again or use a green screen.');
    }
    const url = pickVideoUrl(data?.output);
    if (!url) throw new BackgroundStepError('The AI person cut-out finished without a result.');
    const file = await downloadClipToTempFile(url);
    try {
      const key = this.key(orgId, projectId, `matte-${remoteId}.mp4`);
      await this.storage.uploadFile(key, file.path, file.mime || 'video/mp4');
      if (cutKey && isStudioKeyOfOrg(cutKey, orgId)) await this.storage.delete(cutKey).catch(() => undefined);
      return { takeKey: p.takeKey, matteKey: key, offsetMs: p.offsetMs, durMs: p.durMs };
    } finally {
      await rm(file.path, { force: true }).catch(() => undefined);
    }
  }

  // ================================================================ AI steps

  /** Fully AI: one line describing the background that suits the video. */
  private async pickPrompt(
    orgId: string,
    row: { title: string; script: unknown },
    userId: string | null,
    wish?: string | null,
  ): Promise<string> {
    const fallback = `A clean, softly lit modern studio that suits a video about: ${row.title}`.slice(0, 300);
    if (studioAiDryRun()) return fallback;
    try {
      const script = JSON.stringify(row.script ?? {}).slice(0, 1500);
      const ask = wish?.trim()
        ? `\nThe person asked for this (follow it; it may be an instruction, not a description): ${wish.trim().slice(0, 400)}`
        : '';
      const res = await this.ai.generateText(
        orgId,
        STUDIO_OPS.script,
        `Video title: ${row.title}\nScript (JSON): ${script}${ask}\n\nDescribe in one sentence (max 30 words) the background behind the speaker that fits this video and the business. A real place or a studio set, no people, no text.`,
        'You choose backgrounds for short business videos. Answer with the one sentence only.',
        false,
        'low',
        undefined,
        undefined,
        userId ?? undefined,
      );
      const line = String(res?.text || '').replace(/\s+/g, ' ').trim().replace(/^"|"$/g, '');
      return line.length >= 8 ? line.slice(0, 300) : fallback;
    } catch (err) {
      this.logger.warn(`Background pick fell back: ${(err as Error).message}`);
      return fallback;
    }
  }

  /** AI fine-tune: reads one composited frame and picks the light / colour / edge match. */
  private async polish(
    orgId: string,
    row: { id: string; timeline: unknown; aspect: string },
    bg: StudioBackground,
  ) {
    if (studioAiDryRun()) return cleanPolish({ brightness: 0.02, contrast: 1.03, saturation: 1.02, warmth: 0.03, edge: 0.4 });
    const frame = await this.still(orgId, row, { ...bg, polishParams: null }, 'jpg').catch(() => null);
    if (!frame) return cleanPolish({});
    const fields = {
      brightness: 'number from -0.2 to 0.2: brightness change for the PERSON so they match the background light (0 = none)',
      contrast: 'number from 0.8 to 1.2 for the person (1 = none)',
      saturation: 'number from 0.7 to 1.3 for the person (1 = none)',
      warmth: 'number from -0.2 to 0.2: + makes the person warmer (more orange), - cooler (more blue)',
      edge: 'number from 0 to 1: how soft the cut-out edge around hair and shoulders should be (0 crisp, 1 soft)',
    };
    try {
      const out = await this.ai.generateStructuredFromMedia(
        orgId,
        STUDIO_OPS.referenceWatch,
        'This frame shows a person cut out of their video and placed on a new background. Pick small adjustments for the person so the light, colour and edges match the new background and look real.',
        [{ mimeType: 'image/jpeg', base64: frame.toString('base64') }],
        fields,
        'You are a video colourist. Prefer small, natural changes.',
      );
      return cleanPolish(out as Record<string, unknown>);
    } catch (err) {
      this.logger.warn(`Background fine-tune fell back: ${(err as Error).message}`);
      return cleanPolish({});
    }
  }

  // ================================================================ stills

  /**
   * One frame of the first talking clip as it will look (free, ffmpeg). Without a choice: the
   * frame as filmed plus the key colour guessed from its border (green / blue screen).
   */
  async preview(orgId: string, projectId: string, input?: unknown) {
    await this.studio.assertEnabled(orgId);
    const row = await this.projectRow(orgId, projectId);
    if (!this.ranges(row).length) {
      throw new BadRequestException('A new background needs a recorded video. Run the AI edit first.');
    }
    const raw = await this.still(orgId, row, null, 'jpg');
    const key = await this.keyColor(orgId, row).catch(() => null);
    let preview: Buffer | null = null;
    if (input) {
      const choice = this.checkChoice(orgId, input);
      const cur = this.current(row);
      if (choice.fill.kind === 'brand' && !choice.fill.color) {
        choice.fill.color = (await this.brandColor(orgId)) ?? '#1e293b';
      }
      if (choice.fill.kind === 'ai' && !choice.fill.mediaKey && cur?.fill?.kind === 'ai' && cur.fill.mediaKey) {
        choice.fill.mediaKey = cur.fill.mediaKey;
      }
      preview = await this.still(orgId, row, {
        ...choice,
        status: 'ready',
        mattes: cur?.mattes ?? [],
        polishParams: choice.polish ? (cur?.polishParams ?? null) : null,
      }, 'jpg');
    }
    const url = (b: Buffer | null) => (b ? `data:image/jpeg;base64,${b.toString('base64')}` : null);
    return {
      frame: url(raw),
      preview: url(preview),
      keyColor: key?.color ?? null,
      looksLikeScreen: key?.looksLikeScreen ?? false,
    };
  }

  private async keyColor(orgId: string, row: { timeline: unknown }) {
    const clip = ((row.timeline as TimelineV1 | null)?.aroll ?? [])[0];
    if (!clip) return null;
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-bgk-'));
    try {
      const src = join(dir, 'take');
      if (!isStudioKeyOfOrg(clip.takeKey, orgId) || !(await this.storage.downloadToFile(clip.takeKey, src))) return null;
      const out = join(dir, 'f.rgb');
      await runFfmpeg(
        ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', '-ss', String((clip.srcInMs + 300) / 1000), '-i', src,
          '-frames:v', '1', '-vf', 'scale=96:96', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out],
        { cwd: dir, durationMs: 100, timeoutMs: 60_000 },
      );
      return borderKeyColor(await readFile(out), 96, 96);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  /** A still of the first clip, with the background when one is given. */
  private async still(
    orgId: string,
    row: { id: string; timeline: unknown; aspect: string },
    bg: StudioBackground | null,
    _fmt: 'jpg',
  ): Promise<Buffer> {
    const tl = row.timeline as TimelineV1 | null;
    const clip = tl?.aroll?.[0];
    if (!clip || !isStudioKeyOfOrg(clip.takeKey, orgId)) {
      throw new BadRequestException('A new background needs a recorded video. Run the AI edit first.');
    }
    const dir = await mkdtemp(join(tmpdir(), 'ventaiq-studio-bgs-'));
    try {
      const take = join(dir, 'take');
      if (!(await this.storage.downloadToFile(clip.takeKey, take))) {
        throw new BadRequestException('The recording could not be loaded.');
      }
      const info = await probeMedia(take);
      const aspect = ((tl?.aspect ?? row.aspect) || '9:16') as StudioAspect;
      const { width: W, height: H } = renderSize(aspect, 'preview');
      const crop = smartCrop(info.width, info.height, aspect, clip.faceBox as never);
      const atMs = clip.srcInMs + Math.min(800, Math.max(0, (clip.srcOutMs - clip.srcInMs) / 2));
      const args: string[] = ['-ss', String(atMs / 1000), '-t', '0.2', '-i', take];
      let n = 1;
      const graph = [
        `[0:v]setpts=PTS-STARTPTS,fps=30,crop=${crop.w}:${crop.h}:${crop.x}:${crop.y},scale=${W}:${H},setsar=1,format=yuv420p[p]`,
      ];
      let out = 'p';
      if (bg) {
        const media: Record<string, BgMediaInfo> = {};
        const render: BgRenderInput = {
          removal: bg.removal,
          chroma: bg.chroma,
          fill: bg.fill,
          polishParams: bg.polishParams ?? null,
          mattes: bg.mattes ?? [],
        };
        const keys = [
          ...(render.removal === 'portrait' ? (render.mattes ?? []).filter((m) => m.takeKey === clip.takeKey).map((m) => m.matteKey) : []),
          ...(render.fill.mediaKey ? [render.fill.mediaKey] : []),
        ];
        let i = 0;
        for (const k of keys) {
          if (!isStudioKeyOfOrg(k, orgId)) continue;
          const file = join(dir, `m${i++}`);
          if (!(await this.storage.downloadToFile(k, file))) continue;
          const m = await probeMedia(file);
          media[k] = { path: file, width: m.width, height: m.height, durationMs: m.durationMs, isImage: m.isImage };
        }
        const made = backgroundSegmentChains({
          bg: render,
          personLabel: 'p',
          outLabel: 'o',
          W,
          H,
          fps: 30,
          durMs: 200,
          atMs: 0,
          takeKey: clip.takeKey,
          srcInMs: atMs,
          crop: { x: crop.x / info.width, y: crop.y / info.height, w: crop.w / info.width, h: crop.h / info.height },
          face: null,
          media,
          addInput: (o, p) => {
            args.push(...o, '-i', p);
            return n++;
          },
        });
        graph.push(...made.chains);
        out = 'o';
      }
      const file = join(dir, 'still.jpg');
      await runFfmpeg(
        ['-y', '-hide_banner', '-nostdin', '-loglevel', 'error', ...args, '-filter_complex', graph.join(';'),
          '-map', `[${out}]`, '-frames:v', '1', '-q:v', '4', file],
        { cwd: dir, durationMs: 200, timeoutMs: 120_000 },
      );
      return await readFile(file);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
