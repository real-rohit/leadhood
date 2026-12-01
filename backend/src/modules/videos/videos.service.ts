import { VideoMusicService } from './video-music.service.js';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { mkdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { and, desc, eq, gte, inArray, isNull, lt, sql, ne } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { marketingVideos } from '../../core/database/schema/marketing_videos.js';
import { marketingMaterials } from '../../core/database/schema/marketing_materials.js';
import {
  products,
  productCategories,
} from '../../core/database/schema/products.js';
import { testimonials } from '../../core/database/schema/knowledge_sources.js';
import { businessProfiles } from '../../core/database/schema/business_rules.js';
import { organizations } from '../../core/database/schema/organizations.js';
import { sites } from '../../core/database/schema/sites.js';
import { socialContentProfiles } from '../../core/database/schema/social.js';
import { whatsappInstances } from '../../core/database/schema/whatsapp.js';
import { organizationMemberships } from '../../core/database/schema/organization_memberships.js';
import { firstImage, formatPrice } from '../sites/sites.service.js';
import { VideoRendererService } from './video-renderer.service.js';
import {
  GSAP_FILE,
  HyperframesRendererService,
  gsapPath,
  videoEngine,
} from './hyperframes-renderer.service.js';
import {
  TEMPLATE_LABELS,
  VIDEO_ASPECTS,
  VIDEO_STYLES,
  VIDEO_TEMPLATE_INFO,
  VIDEO_TEMPLATES,
  VIDEO_TRANSITIONS,
  fitScenes,
  type Scene,
  type SceneOverlay,
  type TemplateVideoOptions,
  type VideoAspect,
  type VideoTemplate,
  type VideoLook,
  type LookSpec,
  VIDEO_LOOKS,
  LOOK_SPECS,
  resolveLook,
  logoCardCss,
} from './video-plan.util.js';
import { VideoDesignService } from './video-design.service.js';
import {
  buildComposition,
  type CompositionScene,
  type CompositionSceneKind,
} from './video-composition.util.js';

import { CAPTION_TEMPLATE } from './captions-align.util.js';
/** marketing_videos.template of a video made by the AI + Human Video Studio. */
const STUDIO_TEMPLATE = 'studio';

const DAILY_LIMIT = Math.max(1, Number(process.env.VIDEO_DAILY_LIMIT) || 30);
/** "Remake older videos" leaves this many of the day's videos for automatic ones (Status, new stock). */
const REMAKE_RESERVE = 5;
const STALE_RENDER_MS = 20 * 60 * 1000;
const DEFAULT_PRIMARY = '#1f6feb';
const DEFAULT_ACCENT = '#f2a541';

export interface CreateVideoInput {
  template: string;
  aspect: string;
  options?: TemplateVideoOptions;
}

/** A scene before its photos are downloaded. */
interface PlannedScene {
  /** Composition kind (grid / cell / compare); unset = photo or card. */
  kind?: CompositionSceneKind;
  imageUrl?: string;
  /** grid: one per cell; compare: [before, after]. */
  imageUrls?: string[];
  backgroundColor: string;
  overlay: SceneOverlay;
  seconds: number;
}

/** Bumps updated_at while a long render runs, so the stale-render sweep leaves it alone. */
const PROGRESS_TOUCH_MS = 60 * 1000;

export interface Brand {
  name: string;
  primary: string;
  accent: string;
  logoUrl?: string;
  contactLine?: string;
  description?: string | null;
  /** The resolved look (colours, style, transition) when the video has one. */
  look?: LookSpec;
  /** CSS background behind the logo; null = no card (transparent, default). */
  logoCard?: string | null;
}

@Injectable()
export class VideosService {
  private readonly logger = new Logger(VideosService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly renderer: VideoRendererService,
    @InjectQueue('video-render') private readonly queue: Queue,
    private readonly hyperframes: HyperframesRendererService,
    private readonly design: VideoDesignService,
    @Optional() private readonly music?: VideoMusicService,
    @Optional() private readonly eventEmitter?: EventEmitter2,
  ) {}

  private gsapCode?: Promise<string>;

  private get db() {
    return this.database.db;
  }

  // ---------------------------------------------------------------- jobs

  async create(
    organizationId: string,
    userId: string | null,
    input: CreateVideoInput,
    /** Internal: set before the job is queued (a "Make again" copy names the video it replaces). */
    internal: { regeneratedFrom?: string } = {},
  ) {
    const { template, aspect, options } = validInput(input);
    if (internal.regeneratedFrom) options.regeneratedFrom = internal.regeneratedFrom;
    // No look chosen: the org's Video design setting picks one (content match / rotation). A
    // style or transition picked by hand still applies on top; colours always come from a look,
    // so the brand colour shows only in the "My brand" look.
    if (!options.look) {
      options.look = await this.design.pick(organizationId, await this.lookContent(organizationId, template, options));
    }

    const [{ n }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          gte(marketingVideos.createdAt, sql`now() - interval '24 hours'`),
          // Caption copies of HeyGen videos are made automatically; they don't use this limit.
          ne(marketingVideos.template, CAPTION_TEMPLATE),
        ),
      );
    if (n >= DAILY_LIMIT) {
      throw new BadRequestException(
        `Up to ${DAILY_LIMIT} videos a day — try again tomorrow`,
      );
    }

    // Fail fast with a useful message if the org lacks the data this template needs.
    await this.planScenes(organizationId, template, options);

    const [row] = await this.db
      .insert(marketingVideos)
      .values({ organizationId, template, aspect, options, createdBy: userId })
      .returning();
    await this.queue.add(
      'render',
      { videoId: row.id },
      {
        jobId: `video-${row.id}`,
        attempts: 1,
        removeOnComplete: 200,
        removeOnFail: 200,
      },
    );
    this.eventEmitter?.emit('social.video.updated', {
      organizationId,
      videoId: row.id,
      status: 'queued',
      template,
      aspect,
      action: 'queued',
    });
    return row;
  }

  async list(organizationId: string) {
    const rows = await this.db
      .select({
        id: marketingVideos.id,
        template: marketingVideos.template,
        aspect: marketingVideos.aspect,
        options: marketingVideos.options,
        status: marketingVideos.status,
        error: marketingVideos.error,
        durationSeconds: marketingVideos.durationSeconds,
        sceneCount: marketingVideos.sceneCount,
        materialId: marketingVideos.materialId,
        url: marketingMaterials.url,
        name: marketingMaterials.name,
        createdAt: marketingVideos.createdAt,
        finishedAt: marketingVideos.finishedAt,
      })
      .from(marketingVideos)
      .leftJoin(
        marketingMaterials,
        eq(marketingMaterials.id, marketingVideos.materialId),
      )
      .where(eq(marketingVideos.organizationId, organizationId))
      .orderBy(desc(marketingVideos.createdAt))
      .limit(50);
    return rows.map((r) => ({
      ...r,
      durationSeconds: r.durationSeconds ? Number(r.durationSeconds) : null,
      // HeyGen videos and their caption copies are "avatar" videos in the library.
      // Studio videos (recorded or faceless, cut by the AI + Human Video Studio) are their own kind.
      kind:
        r.template === STUDIO_TEMPLATE
          ? ('studio' as const)
          : r.template === 'heygen' || r.template === CAPTION_TEMPLATE
            ? ('avatar' as const)
            : ('product' as const),
      captions: r.template === CAPTION_TEMPLATE,
      sourceVideoId: r.options?.captions?.sourceVideoId ?? null,
    }));
  }

  /** Removes the job; a finished video stays in the marketing library. */
  async remove(organizationId: string, id: string) {
    // HeyGen rows are the record the monthly HeyGen limit is counted from (and the poller's
    // to-do list while rendering), so they stay; the video itself can be removed from the library.
    const [heygen] = await this.db
      .select({ id: marketingVideos.id })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.id, id),
          eq(marketingVideos.template, 'heygen'),
        ),
      )
      .limit(1);
    if (heygen) {
      throw new BadRequestException(
        'HeyGen videos stay on record for the monthly limit — remove the video from Marketing Materials instead',
      );
    }
    const [row] = await this.db
      .delete(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.id, id),
          // The worker is writing this one; stuck renders turn 'failed' and can go then.
          ne(marketingVideos.status, 'rendering'),
        ),
      )
      .returning({ id: marketingVideos.id });
    if (!row) {
      const [busy] = await this.db
        .select({ id: marketingVideos.id })
        .from(marketingVideos)
        .where(and(eq(marketingVideos.organizationId, organizationId), eq(marketingVideos.id, id)))
        .limit(1);
      if (busy) throw new BadRequestException('This video is still being made — delete it after it finishes or fails');
      throw new NotFoundException('Video not found');
    }
    return { success: true };
  }

  /**
   * "Make again": the same template, aspect and choices as a finished (or failed) template video,
   * rendered with today's settings (look, logo, music, CTA number). When the new one is done the
   * old file leaves the library's automatic picks (Status, posts); the old record is kept.
   */
  async regenerate(organizationId: string, userId: string | null, id: string) {
    const [old] = await this.db
      .select()
      .from(marketingVideos)
      .where(and(eq(marketingVideos.organizationId, organizationId), eq(marketingVideos.id, id)))
      .limit(1);
    if (!old) throw new NotFoundException('Video not found');
    if (old.template === 'heygen' || old.template === CAPTION_TEMPLATE) {
      throw new BadRequestException('Avatar videos are made on HeyGen; make a new one from the avatar video maker');
    }
    if (old.template === STUDIO_TEMPLATE) {
      throw new BadRequestException('Studio videos are made in the Video Studio; render the project again there');
    }
    if (old.status === 'queued' || old.status === 'rendering') throw new BadRequestException('This video is still being made');
    const prev = { ...((old.options ?? {}) as Record<string, unknown>) };
    // Same choices as before; a video that had no look gets one now (no more brand-colour videos).
    delete prev.regeneratedFrom;
    return this.create(
      organizationId,
      userId,
      { template: old.template as VideoTemplate, aspect: old.aspect as VideoAspect, options: prev as TemplateVideoOptions },
      { regeneratedFrom: old.id },
    );
  }

  /**
   * Makes again every finished template video made before `before` (default now) that is still
   * live in the library, oldest first, as far as today's video limit allows.
   */
  async regenerateAll(organizationId: string, userId: string | null, opts: { before?: Date; limit?: number } = {}) {
    const before = opts.before ?? new Date();
    const rows = await this.db
      .select({ id: marketingVideos.id })
      .from(marketingVideos)
      .innerJoin(marketingMaterials, eq(marketingMaterials.id, marketingVideos.materialId))
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.status, 'done'),
          ne(marketingVideos.template, 'heygen'),
          ne(marketingVideos.template, CAPTION_TEMPLATE),
          ne(marketingVideos.template, STUDIO_TEMPLATE),
          eq(marketingMaterials.isActive, true),
          sql`${marketingVideos.createdAt} < ${before.toISOString()}::timestamptz`,
          // Not a video that is itself the remake of one being remade.
          sql`not exists (select 1 from marketing_videos r where r.organization_id = ${organizationId}
                and r.options->>'regeneratedFrom' = ${marketingVideos.id}::text and r.status in ('queued', 'rendering'))`,
        ),
      )
      .orderBy(marketingVideos.createdAt);
    // Leave room in the day's limit for automatic videos (Status planner, new stock) and the team.
    const [{ n: madeToday }] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(marketingVideos)
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          gte(marketingVideos.createdAt, sql`now() - interval '24 hours'`),
          ne(marketingVideos.template, CAPTION_TEMPLATE),
        ),
      );
    const max = Math.max(0, Math.min(opts.limit ?? DAILY_LIMIT, DAILY_LIMIT - madeToday - REMAKE_RESERVE));
    if (!max) {
      return { found: rows.length, queued: 0, left: rows.length, note: `Today's video limit is nearly used; ${REMAKE_RESERVE} are kept for automatic videos — try again tomorrow` };
    }
    const queued: string[] = [];
    let stoppedBy: string | null = null;
    for (const r of rows) {
      if (queued.length >= max) break;
      try {
        const made = await this.regenerate(organizationId, userId, r.id);
        queued.push(made.id);
      } catch (err) {
        stoppedBy = (err as Error).message;
        // The daily limit stops the batch; other errors skip that one video.
        if (/videos a day/i.test(stoppedBy)) break;
      }
    }
    return { found: rows.length, queued: queued.length, left: rows.length - queued.length, note: stoppedBy };
  }

  async retry(organizationId: string, id: string) {
    const [row] = await this.db
      .update(marketingVideos)
      .set({ status: 'queued', error: null, updatedAt: new Date() })
      .where(
        and(
          eq(marketingVideos.organizationId, organizationId),
          eq(marketingVideos.id, id),
          eq(marketingVideos.status, 'failed'),
          // HeyGen videos are made on HeyGen; making one again spends credits, so it's a new request.
          ne(marketingVideos.template, 'heygen'),
          // Studio videos are rendered by the Video Studio queue, not this one.
          ne(marketingVideos.template, STUDIO_TEMPLATE),
        ),
      )
      .returning();
    if (!row)
      throw new BadRequestException(
        'Only failed template videos can be retried',
      );
    await this.queue.add(
      // Caption copies of HeyGen videos run the captions pipeline (free; no HeyGen credits).
      row.template === CAPTION_TEMPLATE ? 'captions' : 'render',
      { videoId: row.id },
      { jobId: `video-${row.id}-${Date.now()}`, attempts: 1 },
    );
    return row;
  }

  /** Worker: render one job. The queued→rendering flip is the lock against double work. */
  async process(videoId: string): Promise<void> {
    const [job] = await this.db
      .update(marketingVideos)
      .set({
        status: 'rendering',
        startedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(marketingVideos.id, videoId),
          eq(marketingVideos.status, 'queued'),
        ),
      )
      .returning();
    if (!job) return;

    this.eventEmitter?.emit('social.video.updated', {
      organizationId: job.organizationId,
      videoId: job.id,
      status: 'rendering',
      template: job.template,
      aspect: job.aspect,
      action: 'rendering',
    });

    const dir = await this.renderer.workDir();
    try {
      const template = job.template as VideoTemplate;
      const aspect = job.aspect as VideoAspect;
      const options = job.options as TemplateVideoOptions;
      const { brand, scenes: planned } = await this.planScenes(
        job.organizationId,
        template,
        options,
      );

      let lastTouch = Date.now();
      const touch = () => {
        if (Date.now() - lastTouch < PROGRESS_TOUCH_MS) return;
        lastTouch = Date.now();
        void this.db
          .update(marketingVideos)
          .set({ updatedAt: new Date() })
          .where(eq(marketingVideos.id, job.id))
          .catch(() => undefined);
      };

      // A HyperFrames failure fails this video with its message; it never falls back silently.
      const result =
        videoEngine() === 'hyperframes'
          ? await this.renderHyperframes(
              template,
              aspect,
              options,
              brand,
              planned,
              dir,
              touch,
            )
          : await this.renderFfmpeg(aspect, options, brand, planned, dir);
      // Video design → Music: a track for this look under the video (silent when none / off).
      const withMusic = this.music
        ? await this.music.mixInto(job.organizationId, result.file, dir, options.look ?? null)
        : { file: result.file, trackName: null };
      const buffer = await readFile(withMusic.file);
      const fileName = `${template.replace(/_/g, '-')}-${aspect.replace(':', 'x')}-${Date.now()}.mp4`;
      const key = this.storage.buildObjectKey(
        'products',
        job.organizationId,
        'marketing',
        this.storage.buildUniqueFileName(fileName, 'video/mp4'),
      );
      const uploaded = await this.storage.uploadBuffer(
        key,
        buffer,
        'video/mp4',
      );
      const url = uploaded.publicUrl || this.storage.getPublicUrl(key);
      const label = options.headline?.trim() || TEMPLATE_LABELS[template];

      const [material] = await this.db
        .insert(marketingMaterials)
        .values({
          organizationId: job.organizationId,
          name: (options.materialName || `${label} (${aspect})`).slice(0, 255),
          description:
            options.materialDescription ||
            `Auto-made ${TEMPLATE_LABELS[template].toLowerCase()} video, ${Math.round(result.seconds)}s.`,
          mediaType: 'video',
          url,
          storageKey: uploaded.key || key,
          fileName,
          mimeType: 'video/mp4',
          fileSize: buffer.length,
          tags: [...new Set(['auto-video', template, aspect, ...(options.extraTags ?? [])])],
          createdBy: job.createdBy,
        })
        .returning({ id: marketingMaterials.id });

      await this.db
        .update(marketingVideos)
        .set({
          status: 'done',
          materialId: material.id,
          durationSeconds: String(result.seconds),
          sceneCount: result.sceneCount,
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(marketingVideos.id, job.id));
      this.eventEmitter?.emit('social.video.updated', {
        organizationId: job.organizationId,
        videoId: job.id,
        status: 'done',
        materialId: material.id,
        url,
        action: 'done',
      });
      // A remake replaces the old file in automatic picks (Status, posts); the old record stays.
      const from = (job.options as Record<string, unknown> | null)?.regeneratedFrom;
      if (typeof from === 'string') {
        await this.db
          .update(marketingMaterials)
          .set({ isActive: false, updatedAt: new Date() })
          .where(
            and(
              eq(marketingMaterials.organizationId, job.organizationId),
              sql`${marketingMaterials.id} = (select material_id from marketing_videos where id = ${from})`,
            ),
          )
          .catch((e) => this.logger.warn(`Old video not hidden after remake: ${(e as Error).message}`));
      }
    } catch (err) {
      const message = (err as Error).message || 'Rendering failed';
      this.logger.warn(`Video ${job.id} failed: ${message}`);
      await this.db
        .update(marketingVideos)
        .set({
          status: 'failed',
          error: message.slice(0, 500),
          finishedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(marketingVideos.id, job.id));
      this.eventEmitter?.emit('social.video.updated', {
        organizationId: job.organizationId,
        videoId: job.id,
        status: 'failed',
        error: message.slice(0, 500),
        action: 'failed',
      });
    } finally {
      await this.renderer.cleanup(dir);
    }
  }

  /** Photos into the project folder, then the composition, then the producer. */
  private async renderHyperframes(
    template: VideoTemplate,
    aspect: VideoAspect,
    options: TemplateVideoOptions,
    brand: Brand,
    planned: PlannedScene[],
    dir: string,
    onProgress: () => void,
  ): Promise<{
    file: string;
    seconds: number;
    bytes: number;
    sceneCount: number;
  }> {
    const projectDir = join(dir, 'project');
    await mkdir(projectDir, { recursive: true });
    let n = 0;
    // Catalogue photos appear in the grid and again in their own scene: download each once.
    const cache = new Map<string, Promise<string | undefined>>();
    const local = (url: string | undefined): Promise<string | undefined> => {
      if (!url) return Promise.resolve(undefined);
      let file = cache.get(url);
      if (!file) {
        file = this.renderer
          .downloadImage(url, projectDir, `img-${n++}`)
          .then((f) => (f ? basename(f) : undefined));
        cache.set(url, file);
      }
      return file;
    };
    const scenes: CompositionScene[] = [];
    for (const s of fitScenes(planned)) {
      if (s.kind === 'compare') {
        const [before, after] = [
          await local(s.imageUrls?.[0]),
          await local(s.imageUrls?.[1]),
        ];
        // Half a pair can't slide; show the photo that did load.
        scenes.push(
          before && after
            ? { ...toComposition(s), images: [before, after] }
            : { ...toComposition(s), kind: 'photo', image: before || after },
        );
        continue;
      }
      const images: string[] = [];
      for (const url of s.imageUrls ?? []) {
        const file = await local(url);
        if (file) images.push(file);
      }
      scenes.push({
        ...toComposition(s),
        image: await local(s.imageUrl),
        ...(s.imageUrls ? { images } : {}),
      });
    }
    // Catalogue: each product zooms out of its own grid cell, so the grid must hold exactly
    // the products whose photo loaded, in order; a failed photo drops its product.
    const gi = scenes.findIndex((sc) => sc.kind === 'grid');
    if (gi >= 0) {
      const kept = scenes.filter((sc) => sc.kind !== 'cell' || sc.image);
      const cells = kept.filter((sc) => sc.kind === 'cell').map((sc) => sc.image as string);
      if (cells.length < 2) throw new Error('Catalogue photos could not be loaded');
      const g = kept.findIndex((sc) => sc.kind === 'grid');
      kept[g] = { ...kept[g], images: cells };
      scenes.splice(0, scenes.length, ...kept);
    }
    const logoSrc =
      options.showLogo !== false && brand.logoUrl
        ? await this.renderer.toDataUrl(brand.logoUrl)
        : undefined;
    const composition = buildComposition({
      ...this.compositionBase(template, aspect, options, brand),
      brand: { ...this.compositionBrand(brand), logoSrc },
      scenes,
      gsap: { src: GSAP_FILE },
    });
    await this.hyperframes.writeProject(projectDir, composition.html);
    const out = join(dir, 'video.mp4');
    const result = await this.hyperframes.render(projectDir, out, onProgress);
    return {
      file: result.file,
      bytes: result.bytes,
      seconds: composition.durationSeconds,
      sceneCount: composition.scenes.length,
    };
  }

  /** Fallback engine: overlay PNGs + ffmpeg crossfades (VIDEO_ENGINE=ffmpeg). */
  private async renderFfmpeg(
    aspect: VideoAspect,
    options: TemplateVideoOptions,
    brand: Brand,
    planned: PlannedScene[],
    dir: string,
  ): Promise<{
    file: string;
    seconds: number;
    bytes: number;
    sceneCount: number;
  }> {
    const scenes: Scene[] = [];
    for (const [i, s] of toFfmpegScenes(planned, options).entries()) {
      const backgroundFile = s.imageUrl
        ? await this.renderer.downloadImage(s.imageUrl, dir, `bg-${i}`)
        : null;
      scenes.push({
        backgroundFile: backgroundFile ?? undefined,
        backgroundColor: s.backgroundColor,
        overlay: s.overlay,
        seconds: s.seconds,
      });
    }
    const outro = scenes[scenes.length - 1];
    if (
      outro?.overlay.layout === 'outro' &&
      brand.logoUrl &&
      options.showLogo !== false
    ) {
      outro.overlay = {
        ...outro.overlay,
        logoUrl: await this.renderer.toDataUrl(brand.logoUrl),
      };
    }
    const result = await this.renderer.render(
      scenes,
      aspect,
      { primary: brand.primary, accent: brand.accent, logoCard: brand.logoCard ?? null },
      dir,
    );
    // The renderer trims the same way before encoding.
    return { ...result, sceneCount: fitScenes(scenes).length };
  }

  /** What the video is about, for "Match the content": headline, text and the products / photos. */
  private async lookContent(organizationId: string, template: VideoTemplate, options: TemplateVideoOptions) {
    const words: (string | null | undefined)[] = [options.headline, options.text, options.materialName];
    if (options.productIds?.length) {
      const rows = await this.db
        .select({ name: products.name, category: productCategories.name })
        .from(products)
        .leftJoin(productCategories, eq(productCategories.id, products.categoryId))
        .where(and(eq(products.organizationId, organizationId), inArray(products.id, options.productIds)));
      for (const r of rows) words.push(r.name, r.category);
    }
    if (options.materialIds?.length) {
      const rows = await this.db
        .select({ name: marketingMaterials.name })
        .from(marketingMaterials)
        .where(and(eq(marketingMaterials.organizationId, organizationId), inArray(marketingMaterials.id, options.materialIds)));
      for (const r of rows) words.push(r.name);
    }
    return { template, text: words.filter(Boolean).join(' ') };
  }

  /** The brand as the look paints it: the look's card colours and accent replace the brand's. */
  private async lookBrand(organizationId: string, brand: Brand, look: VideoLook | undefined): Promise<Brand> {
    const design = await this.design.get(organizationId);
    const withLogo = { ...brand, logoCard: logoCardCss(design.logoCard.color, design.logoCard.transparency) };
    if (!look) return withLogo;
    const custom = look === 'my_brand' ? design.brandColors : null;
    const spec = resolveLook(look, brand, custom);
    return { ...withLogo, primary: spec.bg1, accent: spec.accent, look: spec };
  }

  private compositionBase(
    template: VideoTemplate,
    aspect: VideoAspect,
    options: TemplateVideoOptions,
    brand?: Brand,
  ) {
    return {
      template,
      aspect,
      // A style / transition picked by hand wins over the look's own.
      style: options.style ?? brand?.look?.style,
      transition: options.transition ?? brand?.look?.transition,
      palette: brand?.look ? { bg2: brand.look.bg2, ink: brand.look.ink } : undefined,
      showPrice: options.showPrice,
      showLogo: options.showLogo,
      ctaText: options.ctaText,
      headline: options.headline,
      text: options.text,
    };
  }

  private compositionBrand(brand: Brand) {
    return { name: brand.name, primary: brand.primary, accent: brand.accent, logoCard: brand.logoCard ?? null };
  }

  // ---------------------------------------------------------------- preview + metadata

  /** What the video maker offers per template; labels come from the web i18n by id. */
  templates() {
    return {
      templates: VIDEO_TEMPLATE_INFO,
      aspects: VIDEO_ASPECTS,
      styles: VIDEO_STYLES,
      transitions: VIDEO_TRANSITIONS,
      looks: VIDEO_LOOKS,
      lookSpecs: LOOK_SPECS,
      engine: videoEngine(),
    };
  }

  /** Video design settings plus each look's colours ("My brand" resolved from the brand). */
  async designSettings(organizationId: string) {
    const [design, brand, nextLook] = await Promise.all([
      this.design.get(organizationId),
      this.brand(organizationId),
      this.design.peek(organizationId),
    ]);
    const swatches = Object.fromEntries(
      VIDEO_LOOKS.map((l) => [l, resolveLook(l, brand, l === 'my_brand' ? design.brandColors : null)]),
    );
    // nextLook: the look an "Automatic" video gets if made now (shown on the Automatic card).
    return { ...design, swatches, nextLook };
  }

  async updateDesignSettings(
    organizationId: string,
    actor: { userId: string | null; role: string },
    patch: Parameters<VideoDesignService['update']>[2],
  ) {
    await this.design.update(organizationId, actor, patch);
    return this.designSettings(organizationId);
  }

  /**
   * The composition as a page the browser plays in a loop (photos by their public links, GSAP
   * inline). Nothing is rendered or stored, so it costs nothing.
   */
  async preview(organizationId: string, input: CreateVideoInput) {
    const { template, aspect, options } = validInput(input);
    // Same look the video would get when made now (the rotation isn't moved by a preview).
    if (!options.look && !options.style) {
      options.look = await this.design.peek(organizationId, await this.lookContent(organizationId, template, options));
    }
    const { brand, scenes: planned } = await this.planScenes(
      organizationId,
      template,
      options,
    );
    const scenes: CompositionScene[] = fitScenes(planned).map((s) => ({
      ...toComposition(s),
      image: s.imageUrl,
      ...(s.imageUrls ? { images: s.imageUrls } : {}),
    }));
    const composition = buildComposition({
      ...this.compositionBase(template, aspect, options, brand),
      brand: {
        ...this.compositionBrand(brand),
        logoSrc: options.showLogo !== false ? brand.logoUrl : undefined,
      },
      scenes,
      gsap: { inline: await this.gsapInline() },
      preview: true,
    });
    return {
      html: composition.html,
      durationSeconds: composition.durationSeconds,
      width: composition.width,
      height: composition.height,
      scenes: composition.scenes,
    };
  }

  private gsapInline(): Promise<string> {
    this.gsapCode ??= readFile(gsapPath(), 'utf8').catch((err) => {
      this.gsapCode = undefined;
      throw err;
    });
    return this.gsapCode;
  }

  /** A render left 'rendering' this long means its worker died; mark it so it can be retried. */
  async failStaleRenders(): Promise<number> {
    const rows = await this.db
      .update(marketingVideos)
      .set({
        status: 'failed',
        error: 'Rendering was interrupted — retry it',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(marketingVideos.status, 'rendering'),
          // HeyGen renders take longer and are watched by the HeyGen poller.
          ne(marketingVideos.template, 'heygen'),
          ne(marketingVideos.template, STUDIO_TEMPLATE),
          lt(marketingVideos.updatedAt, new Date(Date.now() - STALE_RENDER_MS)),
        ),
      )
      .returning({ id: marketingVideos.id });
    return rows.length;
  }

  // ---------------------------------------------------------------- content

  /** Business name, brand colours, logo and contact line (also used by the captions job). */
  async brand(organizationId: string): Promise<Brand> {
    const [[site], [profile], [org], [wa], design] = await Promise.all([
      this.db
        .select({
          brand: sites.brand,
          contact: sites.contact,
          subdomain: sites.subdomain,
          status: sites.status,
        })
        .from(sites)
        .where(eq(sites.organizationId, organizationId)),
      this.db
        .select({
          companyName: businessProfiles.companyName,
          description: businessProfiles.description,
        })
        .from(businessProfiles)
        .where(eq(businessProfiles.organizationId, organizationId)),
      this.db
        .select({ slug: organizations.slug, settings: organizations.settings })
        .from(organizations)
        .where(eq(organizations.id, organizationId)),
      // Fallback after the Video design setting: the org owner's own connected number.
      this.db
        .select({ phone: whatsappInstances.phoneNumber })
        .from(whatsappInstances)
        .innerJoin(
          organizationMemberships,
          and(
            eq(organizationMemberships.userId, whatsappInstances.ownedByUserId),
            eq(organizationMemberships.organizationId, whatsappInstances.organizationId),
            eq(organizationMemberships.role, 'owner'),
          ),
        )
        .where(
          and(
            eq(whatsappInstances.organizationId, organizationId),
            eq(whatsappInstances.status, 'CONNECTED'),
            ne(whatsappInstances.purpose, 'status_only'),
          ),
        )
        .orderBy(desc(whatsappInstances.isDefault), desc(whatsappInstances.updatedAt))
        .limit(1),
      this.design.get(organizationId).catch(() => null),
    ]);
    const legacy = (org?.settings?.businessProfile || {}) as Record<
      string,
      string | undefined
    >;
    // Video design → "Video CTA WhatsApp number", else the owner's connected number, else the website's.
    const whatsapp = (design?.ctaWhatsappNumber || wa?.phone || site?.contact.whatsapp || '').replace(/\D/g, '');
    const root = process.env.SITES_ROOT_DOMAIN;
    const contactLine = whatsapp
      ? `WhatsApp ${formatPhone(whatsapp)}`
      : site?.contact.phone
        ? `Call ${site.contact.phone}`
        : site?.status === 'published' && root
          ? `${site.subdomain}.${root}`
          : undefined;
    return {
      name:
        profile?.companyName?.trim() || humanize(org?.slug) || 'Our business',
      primary: site?.brand.primaryColor || DEFAULT_PRIMARY,
      accent: site?.brand.accentColor || DEFAULT_ACCENT,
      logoUrl: site?.brand.logoUrl || legacy.logoUrl,
      contactLine,
      description: profile?.description ?? null,
    };
  }

  private async productRows(
    organizationId: string,
    ids: string[] | undefined,
    limit: number,
  ) {
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        description: products.description,
        basePrice: products.basePrice,
        currency: products.currency,
        unit: products.unit,
        pricingType: products.pricingType,
        images: products.images,
        category: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
          ids?.length ? inArray(products.id, ids) : undefined,
        ),
      )
      .orderBy(
        desc(sql`jsonb_array_length(${products.images}) > 0`),
        desc(products.updatedAt),
      )
      .limit(ids?.length ? ids.length : limit);
    return ids?.length
      ? ids
          .map((id) => rows.find((r) => r.id === id))
          .filter((r): r is (typeof rows)[number] => Boolean(r))
      : rows;
  }

  private async imageMaterials(
    organizationId: string,
    ids: string[] | undefined,
    limit: number,
  ) {
    const rows = await this.db
      .select({
        id: marketingMaterials.id,
        name: marketingMaterials.name,
        description: marketingMaterials.description,
        url: marketingMaterials.url,
      })
      .from(marketingMaterials)
      .where(
        and(
          eq(marketingMaterials.organizationId, organizationId),
          eq(marketingMaterials.isActive, true),
          eq(marketingMaterials.mediaType, 'image'),
          ids?.length ? inArray(marketingMaterials.id, ids) : undefined,
        ),
      )
      .orderBy(desc(marketingMaterials.createdAt))
      .limit(ids?.length ? ids.length : limit);
    return ids?.length
      ? ids
          .map((id) => rows.find((r) => r.id === id))
          .filter((r): r is (typeof rows)[number] => Boolean(r))
      : rows;
  }

  private mediaUrl(value: string): string {
    return /^(https?:|data:)/i.test(value)
      ? value
      : this.storage.getPublicUrl(value);
  }

  /**
   * Scenes for a template from the org's data. Throws a plain-language error when the org
   * doesn't have what the template needs, so the dashboard can say what to add.
   */
  async planScenes(
    organizationId: string,
    template: VideoTemplate,
    options: TemplateVideoOptions,
  ): Promise<{ brand: Brand; scenes: PlannedScene[] }> {
    const brand = await this.lookBrand(organizationId, await this.brand(organizationId), options.look);
    const { scenes, ...rest } = await this.templateScenes(
      organizationId,
      template,
      options,
      brand,
    );
    // The end card is the last scene; owners can switch it off.
    const kept =
      options.outro === false && scenes.length > 1
        ? scenes.filter((s) => s.overlay.layout !== 'outro')
        : scenes;
    return { ...rest, brand, scenes: kept };
  }

  private async templateScenes(
    organizationId: string,
    template: VideoTemplate,
    options: TemplateVideoOptions,
    brand: Brand,
  ): Promise<{ brand: Brand; scenes: PlannedScene[] }> {
    const sps = options.secondsPerScene ?? 3.5;
    const footer = brand.name;
    const card = (
      overlay: SceneOverlay,
      seconds = 3,
      color = brand.primary,
    ): PlannedScene => ({
      backgroundColor: color,
      overlay,
      seconds,
    });
    const outro = card(
      {
        layout: 'outro',
        title: brand.name,
        subtitle:
          options.ctaText?.trim() ||
          (brand.contactLine?.startsWith('WhatsApp')
            ? 'Chat with us on WhatsApp'
            : 'Message us today'),
        footer: brand.contactLine,
      },
      3.5,
    );
    const productScene = (
      p: Awaited<ReturnType<typeof this.productRows>>[number],
      seconds: number,
    ): PlannedScene => {
      const image = firstImage(p.images);
      const price =
        Number(p.basePrice) > 0
          ? formatPrice(Number(p.basePrice), p.currency, p.unit, p.pricingType)
          : undefined;
      return {
        imageUrl: image ? this.mediaUrl(image) : undefined,
        backgroundColor: '#111827',
        overlay: {
          layout: 'product',
          title: p.name,
          price,
          subtitle: (p.description || '').slice(0, 160) || undefined,
          badge: p.category || undefined,
          footer,
        },
        seconds,
      };
    };

    // Optional opening card for templates that don't have one of their own.
    const headlineCard = (): PlannedScene[] =>
      options.headline?.trim()
        ? [
            card({
              layout: 'intro',
              title: options.headline.trim(),
              subtitle: options.text?.trim() || undefined,
            }),
          ]
        : [];

    switch (template) {
      case 'product_spotlight': {
        const rows = await this.productRows(
          organizationId,
          options.productIds?.slice(0, 3),
          3,
        );
        if (!rows.length)
          throw new BadRequestException('Add products to your catalogue first');
        return {
          brand,
          scenes: [
            ...headlineCard(),
            ...rows.map((p) => productScene(p, sps)),
            outro,
          ],
        };
      }
      case 'new_arrivals': {
        const rows = await this.productRows(
          organizationId,
          options.productIds?.slice(0, 6),
          6,
        );
        if (!rows.length)
          throw new BadRequestException('Add products to your catalogue first');
        const intro = card({
          layout: 'intro',
          title: options.headline?.trim() || 'New arrivals',
          subtitle: `at ${brand.name}`,
          badge: 'Just in',
        });
        return {
          brand,
          scenes: [
            intro,
            ...rows.map((p) => productScene(p, Math.min(sps, 3))),
            outro,
          ],
        };
      }
      case 'testimonial': {
        const quotes = await this.db
          .select({ title: testimonials.title, content: testimonials.content })
          .from(testimonials)
          .where(
            and(
              eq(testimonials.organizationId, organizationId),
              eq(testimonials.approved, true),
            ),
          )
          .orderBy(desc(testimonials.createdAt))
          .limit(3);
        if (!quotes.length)
          throw new BadRequestException(
            'Add a customer testimonial first (AI Orchestration → Customer reviews)',
          );
        const photos = await this.imageMaterials(
          organizationId,
          options.materialIds,
          3,
        );
        const scenes = quotes.map((q, i): PlannedScene => ({
          imageUrl: photos[i] ? this.mediaUrl(photos[i].url) : undefined,
          backgroundColor: '#111827',
          overlay: {
            layout: 'quote',
            title: q.content.slice(0, 280),
            subtitle: q.title,
            footer,
          },
          seconds: Math.min(5, 3 + q.content.length / 80),
        }));
        return { brand, scenes: [...headlineCard(), ...scenes, outro] };
      }
      case 'offer': {
        const [profile] = await this.db
          .select({ strategy: socialContentProfiles.strategy })
          .from(socialContentProfiles)
          .where(eq(socialContentProfiles.organizationId, organizationId));
        const offerText =
          options.headline?.trim() ||
          (profile?.strategy.currentOffers || '').split('\n')[0].trim();
        if (!offerText)
          throw new BadRequestException(
            'Write the offer (or set a current offer in Social Media → AI planner)',
          );
        const photos = await this.imageMaterials(
          organizationId,
          options.materialIds,
          3,
        );
        const fallback = photos.length
          ? []
          : await this.productRows(organizationId, undefined, 3);
        const intro: PlannedScene = {
          imageUrl: photos[0] ? this.mediaUrl(photos[0].url) : undefined,
          backgroundColor: brand.primary,
          overlay: {
            layout: 'offer',
            title: offerText.slice(0, 120),
            subtitle: options.text?.trim() || undefined,
            badge: 'Offer',
            footer,
          },
          seconds: 4,
        };
        const extra: PlannedScene[] = photos.length
          ? photos.slice(1).map((m) => ({
              imageUrl: this.mediaUrl(m.url),
              backgroundColor: '#111827',
              overlay: { layout: 'caption', title: m.name, footer },
              seconds: sps,
            }))
          : fallback.map((p) => productScene(p, sps));
        return { brand, scenes: [intro, ...extra, outro] };
      }
      case 'showcase': {
        const photos = await this.imageMaterials(
          organizationId,
          options.materialIds,
          6,
        );
        if (!photos.length)
          throw new BadRequestException(
            'Add photos to Marketing Materials first',
          );
        const intro = card({
          layout: 'intro',
          title: options.headline?.trim() || brand.name,
          subtitle:
            options.text?.trim() ||
            firstSentence(brand.description) ||
            undefined,
        });
        const scenes = photos.map((m): PlannedScene => ({
          imageUrl: this.mediaUrl(m.url),
          backgroundColor: '#111827',
          overlay: {
            layout: 'caption',
            title: m.name,
            subtitle: m.description?.slice(0, 140) || undefined,
            footer,
          },
          seconds: sps,
        }));
        return { brand, scenes: [intro, ...scenes, outro] };
      }
      case 'catalogue': {
        // Every grid cell needs a photo, so only products that have one.
        const rows = (
          await this.productRows(
            organizationId,
            options.productIds?.slice(0, 6),
            6,
          )
        ).filter((p) => firstImage(p.images));
        if (rows.length < 2)
          throw new BadRequestException(
            'A catalogue video needs at least 2 products with photos',
          );
        const cells = rows.map((p): PlannedScene => ({
          ...productScene(p, sps),
          kind: 'cell',
        }));
        const grid: PlannedScene = {
          kind: 'grid',
          imageUrls: cells
            .map((c) => c.imageUrl)
            .filter((u): u is string => Boolean(u)),
          backgroundColor: brand.primary,
          overlay: {
            layout: 'intro',
            title: options.headline?.trim() || 'Our collection',
            subtitle: options.text?.trim() || undefined,
            footer,
          },
          seconds: 2.5,
        };
        return { brand, scenes: [grid, ...cells, outro] };
      }
      case 'before_after': {
        // Picked photos in order: 1st = before, 2nd = after (a second pair from the 3rd and 4th).
        const pairs: [string, string][] = [];
        if (options.materialIds?.length) {
          const photos = await this.imageMaterials(
            organizationId,
            options.materialIds.slice(0, 4),
            4,
          );
          for (let k = 0; k + 1 < photos.length; k += 2)
            pairs.push([photos[k].url, photos[k + 1].url]);
        }
        if (!pairs.length && options.productIds?.length) {
          const rows = await this.productRows(
            organizationId,
            options.productIds.slice(0, 2),
            2,
          );
          for (const p of rows) {
            const [a, b] = productImages(p.images, 2);
            if (a && b) pairs.push([a, b]);
          }
        }
        if (!pairs.length)
          throw new BadRequestException(
            'Pick two photos: the first is Before, the second is After',
          );
        const scenes = pairs.map(([before, after]): PlannedScene => ({
          kind: 'compare',
          imageUrls: [this.mediaUrl(before), this.mediaUrl(after)],
          backgroundColor: '#111827',
          overlay: {
            layout: 'caption',
            title: options.headline?.trim() || '',
            subtitle: options.text?.trim() || undefined,
            footer,
          },
          seconds: 5,
        }));
        return { brand, scenes: [...scenes, outro] };
      }
      default:
        throw new BadRequestException('Unknown video template');
    }
  }
}

function validInput(input: CreateVideoInput): {
  template: VideoTemplate;
  aspect: VideoAspect;
  options: TemplateVideoOptions;
} {
  const template = input.template as VideoTemplate;
  const aspect = input.aspect as VideoAspect;
  if (!VIDEO_TEMPLATES.includes(template))
    throw new BadRequestException('Unknown video template');
  if (!VIDEO_ASPECTS.includes(aspect))
    throw new BadRequestException(
      `Aspect must be one of: ${VIDEO_ASPECTS.join(', ')}`,
    );
  return { template, aspect, options: cleanOptions(input.options) };
}

function cleanOptions(
  raw: TemplateVideoOptions | undefined,
): TemplateVideoOptions {
  const uuids = (v: unknown) =>
    Array.isArray(v)
      ? [
          ...new Set(
            v.filter(
              (x): x is string =>
                typeof x === 'string' && /^[0-9a-f-]{36}$/i.test(x),
            ),
          ),
        ].slice(0, 10)
      : undefined;
  const text = (v: unknown, max: number) =>
    typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined;
  const sps = Number(raw?.secondsPerScene);
  const style = raw?.style;
  const transition = raw?.transition;
  const showPrice = raw?.showPrice;
  const showLogo = raw?.showLogo;
  const outro = raw?.outro;
  const extraTags = Array.isArray(raw?.extraTags)
    ? [
        ...new Set(
          raw.extraTags
            .map((t) => (typeof t === 'string' ? t.trim() : ''))
            .filter((t) => /^[\w:.-]{1,60}$/.test(t)),
        ),
      ].slice(0, 5)
    : [];
  return {
    productIds: uuids(raw?.productIds),
    materialIds: uuids(raw?.materialIds),
    headline: text(raw?.headline, 120),
    text: text(raw?.text, 200),
    ctaText: text(raw?.ctaText, 40),
    ...(Number.isFinite(sps) && sps > 0
      ? { secondsPerScene: Math.min(5, Math.max(2, sps)) }
      : {}),
    ...(typeof raw?.look === 'string' && (VIDEO_LOOKS as readonly string[]).includes(raw.look)
      ? { look: raw.look }
      : {}),
    ...(style && (VIDEO_STYLES as readonly string[]).includes(style)
      ? { style }
      : {}),
    ...(transition &&
    (VIDEO_TRANSITIONS as readonly string[]).includes(transition)
      ? { transition }
      : {}),
    ...(typeof showPrice === 'boolean' ? { showPrice } : {}),
    ...(typeof showLogo === 'boolean' ? { showLogo } : {}),
    ...(typeof outro === 'boolean' ? { outro } : {}),
    ...(extraTags.length ? { extraTags } : {}),
    ...(text(raw?.materialName, 255) ? { materialName: text(raw?.materialName, 255) } : {}),
    ...(text(raw?.materialDescription, 1000) ? { materialDescription: text(raw?.materialDescription, 1000) } : {}),
  };
}

/** Planned scene → composition scene (photos still as links; the caller swaps in files). */
function toComposition(s: PlannedScene): CompositionScene {
  return {
    ...(s.kind ? { kind: s.kind } : {}),
    backgroundColor: s.backgroundColor,
    overlay: s.overlay,
    seconds: s.seconds,
  };
}

/**
 * The ffmpeg engine has no grid or slider: a catalogue grid becomes an intro card and a
 * before/after pair two captioned photos. Prices are dropped when switched off.
 */
function toFfmpegScenes(
  planned: PlannedScene[],
  options: TemplateVideoOptions,
): PlannedScene[] {
  const out: PlannedScene[] = [];
  for (const s of planned) {
    const overlay =
      options.showPrice === false
        ? { ...s.overlay, price: undefined }
        : s.overlay;
    if (s.kind === 'grid') {
      out.push({
        backgroundColor: s.backgroundColor,
        overlay,
        seconds: s.seconds,
      });
    } else if (s.kind === 'compare') {
      const [before, after] = s.imageUrls ?? [];
      const seconds = Math.max(2, s.seconds / 2);
      out.push(
        {
          imageUrl: before,
          backgroundColor: s.backgroundColor,
          overlay: {
            ...overlay,
            title: overlay.title || 'Before',
            badge: 'Before',
          },
          seconds,
        },
        {
          imageUrl: after,
          backgroundColor: s.backgroundColor,
          overlay: {
            ...overlay,
            title: overlay.title || 'After',
            badge: 'After',
          },
          seconds,
        },
      );
    } else {
      out.push({ ...s, kind: undefined, overlay });
    }
  }
  return out;
}

/** A product's photos (not videos), as stored, up to max. */
function productImages(images: unknown, max: number): string[] {
  if (!Array.isArray(images)) return [];
  const out: string[] = [];
  for (const item of images) {
    const url =
      typeof item === 'string'
        ? item
        : item &&
            typeof item === 'object' &&
            typeof (item as { url?: unknown }).url === 'string'
          ? (item as { url: string }).url
          : '';
    if (url && !/\.(mp4|mov|webm)(\?|$)/i.test(url)) out.push(url);
    if (out.length >= max) break;
  }
  return out;
}

function humanize(slug: string | null | undefined): string {
  return (slug || '')
    .split(/[-_]+/)
    .filter((w) => w && !/^[0-9a-f]{6,}$/i.test(w))
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function firstSentence(text: string | null | undefined): string {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  const m = t.match(/^.{20,180}?[.!?](\s|$)/);
  return (m ? m[0] : t.slice(0, 180)).trim();
}

/** "919829012345" → "+91 98290 12345"; other countries just get a "+". */
export function formatPhone(digits: string): string {
  if (/^91\d{10}$/.test(digits))
    return `+91 ${digits.slice(2, 7)} ${digits.slice(7)}`;
  return `+${digits}`;
}
