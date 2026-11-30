import { createHash } from 'node:crypto';
import {
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { organizations } from '../../../../core/database/schema/organizations.js';
import { products } from '../../../../core/database/schema/products.js';
import { RedisService } from '../../../../core/redis/redis.service';
import { AiCoreService } from '../../../ai/services/ai-core.service.js';
import { photoReadModel } from '../../../ai/utils/ai-model-settings.util.js';
import { geminiCallCostUsd } from '../../../ai/utils/gemini-pricing.util.js';
import { EMBEDDING_FORMAT_VERSION } from '../../../ai/utils/multimodal-embedding.util.js';
import { CatalogKnowledgeLookupService } from '../../catalog-knowledge/catalog-knowledge-lookup.service.js';
import { liveVectorFilterSql } from '../../discovery/discovery-repair.util.js';
import { isProductVideoUrl } from '../../external-product-media.util.js';
import { ProductEmbeddingService } from '../../product-embedding.service.js';
import { defsForCategory } from '../../truth-card/truth-card-values.util.js';
import {
  buildVisionSchema,
  parseVisionReading,
  visionDefs,
} from '../../truth-card/truth-card-vision.util.js';
import { TruthCardService } from '../../truth-card/truth-card.service.js';
import type { AttrDef } from '../../truth-card/truth-card.types.js';
import {
  isDiscoveryV2On,
  MEDIA_PHOTO_KINDS,
  MEDIA_VERDICTS,
  type AnalyzeMediaInput,
  type MediaAnalysis,
  type MediaAttr,
  type MediaCandidate,
  type MediaPhotoKind,
  type MediaPhotoResult,
  type MediaRef,
  type MediaVerdict,
  type MediaVideoResult,
  type MediaVoiceResult,
  type PhotoKindClassifier,
  type PhotoKindResult,
  type PhotoTimingsV2,
  type StatedRequirement,
} from './contracts.js';
import {
  audioToMp3,
  evenSamplePoints,
  framesAt,
  mediaDurationSec,
} from './media-ffmpeg.util.js';
import {
  callDecision,
  embedParts,
  MAX_EMBED_AUDIO_SEC,
  type DecisionInputBlock,
  type DecisionQuestion,
  type InlineMedia,
} from './media-gemini.util.js';
import {
  kindDescriptionsFor,
  mergeDiscoveryMediaSettings,
  resolveDiscoveryMediaSettings,
  type DiscoveryMediaSettings,
} from './media-settings.util.js';
import {
  attributeQuestions,
  parseAttributeAnswers,
} from './media-attr-questions.util.js';
import {
  buildWording,
  compareAttributes,
  decideVerdict,
  NOT_PRODUCT_HINT,
  sortCandidates,
  verdictProbabilities,
  type LotFact,
  type ModelAnswer,
} from './media-verdict.util.js';
import {
  blocksSearch,
  DecisionKindClassifier,
  VisionKindClassifier,
} from './photo-kind.classifiers.js';
import {
  mergeMediaFragment,
  statedViolation,
} from './requirement-merge.util.js';
import {
  buildVocabulary,
  correctTranscript,
  type VocabEntry,
} from './transcript-correction.util.js';

export const READ_OPERATION = 'discovery_photo_read';
export const VERDICT_OPERATION = 'discovery_photo_verdict';
export const VIDEO_OPERATION = 'discovery_video_frames';
export const AUDIO_EMBED_OPERATION = 'discovery_voice_embedding';
const QVEC_CACHE_SECONDS = 7 * 86_400;
const LOT_PHOTO_CACHE_SECONDS = 86_400;
const VOCAB_CACHE_MS = 5 * 60_000;
/** Inline media cap for the vision model (Gemini inline request limit ≈ 20 MB). */
const MAX_INLINE_VIDEO_BYTES = 18 * 1024 * 1024;
/** A crop covering most of the photo adds nothing. */
const CROP_MAX_AREA = 0.85;
/** How long the search waits for the product box after the kind check (ms). */
const BOX_GRACE_MS = 600;

/** The photo could not be searched: the reply must not claim either way. */
export const SEARCH_FAILED_HINT =
  "The customer's photo could not be searched right now. Do not say we have it or that we do not have it; say the team will check the photo and reply.";

const VERDICT_CRITERIA: Record<MediaVerdict, string> = {
  same: 'The same item: same colour, pattern and markings (the photos could be of the same piece or lot).',
  very_similar:
    'Very similar: the same kind of item and look; only small differences a customer would not mind.',
  similar:
    'A similar look but visibly different (colour shade, pattern, veins, texture or markings differ).',
  different: 'A different item or look.',
};

export type MediaActor = {
  userId: string | null;
  role: string;
  via: 'web' | 'mcp' | 'system';
};

type Loaded = InlineMedia & { bytes: Buffer; id: string };

type Reading = {
  attrs: MediaAttr[];
  box: [number, number, number, number] | null;
  model: string;
  costUsd: number;
  ms: number;
};

type Lot = {
  id: string;
  name: string;
  images: string[];
  price: number | null;
  categoryId: string | null;
};

const ROLE_MANAGE = new Set(['owner', 'admin']);
const sha1 = (s: string | Buffer) => createHash('sha1').update(s).digest('hex');
const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

/**
 * Discovery engine v2, media part (package D4): photo kind first, read the photo with the
 * truth-card attribute lists, match by image vectors over several photos of each lot plus the
 * attributes, a verdict per lot with evidence and wording rules; voice-note transcripts corrected
 * against catalog names; customer videos through the frames that show the product. Runs only while
 * engine v2 and the media steps are on (`analyzeMessageMedia`); the test box (`testMedia`) also
 * runs while they are off, so the owner can try it first.
 */
@Injectable()
export class DiscoveryMediaService {
  private readonly logger = new Logger(DiscoveryMediaService.name);
  private readonly vocabCache = new Map<
    string,
    { at: number; entries: VocabEntry[] }
  >();
  /** Test hook: replaces media loading (never set in production paths). */
  mediaLoader: ((ref: MediaRef) => Promise<Loaded | null>) | null = null;
  /** Test hook: replaces the classifiers. */
  classifierOverride: PhotoKindClassifier | null = null;

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings: ProductEmbeddingService,
    @Optional() private readonly truthCards?: TruthCardService,
    @Optional() private readonly knowledge?: CatalogKnowledgeLookupService,
  ) {}

  // ── settings ─────────────────────────────────────────────────────────

  private async orgSettings(
    organizationId: string,
  ): Promise<Record<string, any>> {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return org?.settings || {};
  }

  async getSettings(organizationId: string) {
    const s = await this.orgSettings(organizationId);
    return {
      settings: resolveDiscoveryMediaSettings(s.discoveryMedia),
      engineV2On: isDiscoveryV2On(s),
    };
  }

  async updateSettings(
    organizationId: string,
    actor: MediaActor,
    patch: Record<string, unknown>,
  ) {
    if (!ROLE_MANAGE.has(String(actor.role).toLowerCase()))
      throw new ForbiddenException('Only an owner or admin can do this.');
    const s = await this.orgSettings(organizationId);
    const next = mergeDiscoveryMediaSettings(s.discoveryMedia, patch);
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ discoveryMedia: next })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return { settings: next, engineV2On: isDiscoveryV2On(s) };
  }

  // ── entry points ─────────────────────────────────────────────────────

  /**
   * For engine v2 (D3): the media of one customer message. Returns `used: false` without any call
   * while engine v2 or the media steps are off, so the caller keeps today's path unchanged.
   */
  async analyzeMessageMedia(input: AnalyzeMediaInput): Promise<MediaAnalysis> {
    const org = await this.orgSettings(input.organizationId);
    const settings = resolveDiscoveryMediaSettings(org.discoveryMedia);
    if (!isDiscoveryV2On(org) || !settings.enabled) {
      return {
        used: false,
        photo: null,
        voice: null,
        video: null,
        mergedRequirement: null,
        costUsd: 0,
        ms: 0,
      };
    }
    return this.run(input, settings);
  }

  /** The "test a photo / voice note / video" box (web + MCP): runs whatever the switches say. */
  async testMedia(input: AnalyzeMediaInput) {
    const { settings, engineV2On } = await this.getSettings(
      input.organizationId,
    );
    const result = await this.run({ ...input, source: 'test' }, settings);
    return { ...result, liveForCustomers: engineV2On && settings.enabled };
  }

  private async run(
    input: AnalyzeMediaInput,
    settings: DiscoveryMediaSettings,
  ): Promise<MediaAnalysis> {
    const t0 = Date.now();
    const org = input.organizationId;
    let photo: MediaPhotoResult | null = null;
    let voice: MediaVoiceResult | null = null;
    let video: MediaVideoResult | null = null;
    const [firstImage] = input.images ?? [];
    const jobs: Promise<void>[] = [];
    if (firstImage)
      jobs.push(
        this.analyzePhoto(org, firstImage, settings, input.stated ?? null).then(
          (r) => void (photo = r),
        ),
      );
    if (input.audio)
      jobs.push(
        this.analyzeVoice(org, input.audio, settings).then(
          (r) => void (voice = r),
        ),
      );
    if (input.video && settings.customerVideo)
      jobs.push(
        this.analyzeVideo(
          org,
          input.video,
          settings,
          input.stated ?? null,
        ).then((r) => void (video = r)),
      );
    await Promise.all(jobs);
    const p = photo as MediaPhotoResult | null;
    const vd = video as MediaVideoResult | null;
    const vo = voice as MediaVoiceResult | null;
    const fragment = p?.fragment.attrs.length
      ? p.fragment
      : (vd?.photo?.fragment ?? null);
    return {
      used: true,
      photo: p,
      voice: vo,
      video: vd,
      mergedRequirement: mergeMediaFragment(input.stated ?? null, fragment),
      costUsd: round(
        (p?.costUsd ?? 0) + (vo?.costUsd ?? 0) + (vd?.costUsd ?? 0),
      ),
      ms: Date.now() - t0,
    };
  }

  // ── loading ──────────────────────────────────────────────────────────

  private async loadMedia(ref: MediaRef): Promise<Loaded | null> {
    if (this.mediaLoader) return this.mediaLoader(ref);
    let bytes: Buffer | null = null;
    let mimeType = ref.mimeType || 'application/octet-stream';
    const data = /^data:([^;]+);base64,(.*)$/s.exec(ref.dataUrl || '');
    if (data) {
      mimeType = data[1];
      bytes = Buffer.from(data[2], 'base64');
    } else {
      const input = await this.embeddings
        .resolveVisionImageInput({
          url: ref.url,
          storageKey: ref.storageKey,
          mimeType: ref.mimeType,
        })
        .catch(() => null);
      const d = input ? /^data:([^;]+);base64,(.*)$/s.exec(input) : null;
      if (d) {
        mimeType = ref.mimeType || d[1];
        bytes = Buffer.from(d[2], 'base64');
      } else if (input && /^https?:\/\//i.test(input)) {
        const res = await fetch(input, { signal: AbortSignal.timeout(20000) });
        if (!res.ok) return null;
        mimeType = ref.mimeType || res.headers.get('content-type') || mimeType;
        bytes = Buffer.from(await res.arrayBuffer());
      }
    }
    if (!bytes?.length) return null;
    const id = sha1(
      ref.storageKey ||
        (ref.url && !ref.url.startsWith('data:') ? ref.url : '') ||
        bytes,
    );
    return {
      bytes,
      mimeType: mimeType.split(';')[0].trim(),
      base64: bytes.toString('base64'),
      id,
    };
  }

  /** A photo as a JPEG at most `max` px (smaller uploads, same detail for the model). */
  private async asJpeg(
    m: { bytes: Buffer },
    max = 1024,
  ): Promise<InlineMedia & { bytes: Buffer }> {
    const out = await sharp(m.bytes)
      .rotate()
      .resize({
        width: max,
        height: max,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .jpeg({ quality: 82 })
      .toBuffer();
    return {
      mimeType: 'image/jpeg',
      base64: out.toString('base64'),
      bytes: out,
    };
  }

  private async lotPhoto(url: string): Promise<InlineMedia | null> {
    const key = `dmedia:lotphoto:${sha1(url)}`;
    try {
      const hit = await this.redis.get(key);
      if (hit) return { mimeType: 'image/jpeg', base64: hit };
    } catch {
      // cache is best effort
    }
    const loaded = await this.loadMedia({ url }).catch(() => null);
    if (!loaded) return null;
    const jpeg = await this.asJpeg(loaded, 512).catch(() => null);
    if (!jpeg) return null;
    await this.redis
      .set(key, jpeg.base64, LOT_PHOTO_CACHE_SECONDS)
      .catch(() => {});
    return { mimeType: jpeg.mimeType, base64: jpeg.base64 };
  }

  // ── photo path ───────────────────────────────────────────────────────

  private classifier(
    settings: DiscoveryMediaSettings,
    which: 'decision' | 'vision',
  ): PhotoKindClassifier {
    if (this.classifierOverride) return this.classifierOverride;
    return which === 'decision'
      ? new DecisionKindClassifier(this.aiCore)
      : new VisionKindClassifier(
          this.aiCore,
          () => settings.visionModel || undefined,
        );
  }

  async classifyKind(
    organizationId: string,
    image: InlineMedia,
    settings: DiscoveryMediaSettings,
  ): Promise<PhotoKindResult & { costUsd: number }> {
    const words = kindDescriptionsFor(settings);
    const first = settings.kindClassifier;
    try {
      return await this.classifier(settings, first).classify(
        organizationId,
        image,
        words,
      );
    } catch (err: any) {
      this.logger.warn(
        `photo kind (${first}) failed, trying the other: ${err?.message || err}`,
      );
      const other = first === 'decision' ? 'vision' : 'decision';
      try {
        return await this.classifier(settings, other).classify(
          organizationId,
          image,
          words,
        );
      } catch (err2: any) {
        this.logger.warn(`photo kind failed: ${err2?.message || err2}`);
        // Unknown kind: search anyway (a lost sale costs more than a wasted search).
        return {
          kind: 'close_up',
          confidence: 0,
          by: 'none',
          ms: 0,
          costUsd: 0,
        };
      }
    }
  }

  private async attrDefs(organizationId: string): Promise<AttrDef[]> {
    if (!this.truthCards) return [];
    const all = await this.truthCards
      .listDefs(organizationId)
      .catch(() => [] as AttrDef[]);
    return visionDefs(defsForCategory(all, null));
  }

  /** One vision call: the product's box in the photo and its attributes from the org's lists. */
  async readPhoto(
    organizationId: string,
    image: InlineMedia,
    defs: AttrDef[],
    settings: DiscoveryMediaSettings,
  ): Promise<Reading> {
    const t0 = Date.now();
    const base = buildVisionSchema(defs, 1, []);
    const schema = {
      type: 'OBJECT',
      properties: {
        product_box: {
          type: 'ARRAY',
          nullable: true,
          description:
            'Box of the main product as [ymin, xmin, ymax, xmax], 0-1000; null when there is none.',
          items: { type: 'INTEGER' },
        },
        attributes: base.properties.attributes,
      },
      required: ['attributes'],
    };
    const lines = defs.map(
      (d) =>
        `- ${d.key} (${d.label}): ${d.allowedValues?.length ? `Allowed: ${d.allowedValues.join(', ')}.` : ''}${d.visionHint ? ` ${d.visionHint}` : ''}`,
    );
    const prompt = [
      'A customer sent this photo while looking for a product. Find the main product in it and give its box.',
      defs.length
        ? 'Then read these attributes of THAT product only (not the background, lighting or text), each with a confidence from 0 to 1 (0.9+ clearly visible, 0.7 some doubt, below 0.5 a guess). Use "unknown" or an empty list when the photo does not show it. Never use a value outside the allowed list.'
        : '',
      ...lines,
    ]
      .filter(Boolean)
      .join('\n');
    const model =
      settings.visionModel ||
      photoReadModel(await this.aiCore.getSettings(organizationId));
    const { data, model: used } = await this.aiCore.generateJsonFromMedia<any>(
      organizationId,
      READ_OPERATION,
      prompt,
      [image],
      schema,
      undefined,
      { model },
    );
    const parsed = parseVisionReading(defs, {
      attributes: data?.attributes ?? {},
      same_product_in_all_photos: true,
      photos: [],
    });
    const label = new Map(defs.map((d) => [d.key, d.label]));
    const attrs: MediaAttr[] = parsed.values
      .filter((v) => v.value !== null && v.confidence >= 0.4)
      .map((v) => ({
        key: v.key,
        label: label.get(v.key) || v.key,
        value: v.value as MediaAttr['value'],
        confidence: v.confidence,
        source: 'photo',
      }));
    const b =
      Array.isArray(data?.product_box) &&
      data.product_box.length === 4 &&
      data.product_box.every((n: unknown) => typeof n === 'number')
        ? (data.product_box as [number, number, number, number])
        : null;
    return {
      attrs,
      box: b,
      model: used,
      costUsd: geminiCallCostUsd(used, {
        promptTokens: 700 + 1100 + defs.length * 60,
        completionTokens: 400,
      }),
      ms: Date.now() - t0,
    };
  }

  private async imageVector(
    organizationId: string,
    img: Loaded | (InlineMedia & { id: string }),
  ): Promise<number[] | null> {
    const model = await this.embeddings.currentModel(organizationId);
    const key = `dmedia:qvec:${model}:${img.id}`;
    try {
      const hit = await this.redis.get(key);
      if (hit) return JSON.parse(hit);
    } catch {
      // best effort
    }
    const v = await this.embeddings.embedImage(
      organizationId,
      `data:${img.mimeType};base64,${img.base64}`,
    );
    if (!v?.length) return null;
    await this.redis
      .set(key, JSON.stringify(v), QVEC_CACHE_SECONDS)
      .catch(() => {});
    return v;
  }

  /**
   * Lots closest to the photo vectors over every photo vector of the lot: catalog photos (image,
   * image:N), labelled customer photos (label:*), product-video frames (vframe:*). One row per lot
   * with its closest vector. Org-scoped twice (vector and product).
   */
  async searchPhotoVectors(
    organizationId: string,
    vectors: number[][],
    limit: number,
  ): Promise<Array<{ productId: string; distance: number; kind: string }>> {
    const vs = vectors.filter((v) => v?.length);
    if (!vs.length) return [];
    const [model, cutover] = await Promise.all([
      this.embeddings.currentModel(organizationId),
      this.embeddings.textFormatCutover(organizationId).catch(() => false),
    ]);
    const live = liveVectorFilterSql({
      model,
      cutover,
      format: EMBEDDING_FORMAT_VERSION,
    });
    const parts = vs.map(
      (v) => sql`(pe.embedding <=> ${`[${v.join(',')}]`}::vector)`,
    );
    const dist =
      parts.length > 1 ? sql`least(${sql.join(parts, sql`, `)})` : parts[0];
    const rows = await this.database.db.execute(sql`
      SELECT DISTINCT ON (pe.product_id) pe.product_id, pe.kind, ${dist} AS distance
      FROM product_embeddings pe
      INNER JOIN products p ON p.id = pe.product_id
      WHERE pe.organization_id = ${organizationId}
        AND p.organization_id = ${organizationId}
        AND (pe.kind LIKE 'image%' OR pe.kind LIKE 'label:%' OR pe.kind LIKE 'vframe:%')
        AND ${live}
      ORDER BY pe.product_id, distance
    `);
    return (rows as any[])
      .map((r) => ({
        productId: String(r.product_id),
        kind: String(r.kind),
        distance: Number(r.distance),
      }))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, limit);
  }

  private async loadLots(
    organizationId: string,
    ids: string[],
  ): Promise<Map<string, Lot>> {
    if (!ids.length) return new Map();
    const rows = await this.database.db
      .select({
        id: products.id,
        name: products.name,
        images: products.images,
        basePrice: products.basePrice,
        categoryId: products.categoryId,
      })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, ids),
          isNull(products.deletedAt),
        ),
      );
    return new Map(
      rows.map((r: any) => [
        r.id,
        {
          id: r.id,
          name: r.name,
          images: (Array.isArray(r.images) ? r.images : []).filter(
            (u: unknown) => typeof u === 'string' && u && !isProductVideoUrl(u),
          ),
          price: Number(r.basePrice) > 0 ? Number(r.basePrice) : null,
          categoryId: r.categoryId ?? null,
        },
      ]),
    );
  }

  /** Usable truth-card facts of a lot (confirmed, feed, or a confident AI read). */
  private async lotFacts(
    organizationId: string,
    productId: string,
    filterKeys: Set<string>,
  ): Promise<LotFact[]> {
    if (!this.truthCards) return [];
    const card = await this.truthCards
      .getCard(organizationId, productId)
      .catch(() => null);
    if (!card) return [];
    return card.fields
      .filter(
        (f: any) =>
          f.value !== null &&
          f.standing &&
          (f.standing !== 'ai' || (f.confidence ?? 0) >= card.reviewBelow),
      )
      .map((f: any) => ({
        key: f.key,
        label: f.label,
        value: f.value,
        confidence: f.standing === 'ai' ? (f.confidence ?? 0) : 1,
        isFilter: filterKeys.has(f.key),
      }));
  }

  async analyzePhoto(
    organizationId: string,
    ref: MediaRef,
    settings: DiscoveryMediaSettings,
    stated: StatedRequirement | null,
    opts: { knownKind?: PhotoKindResult; preloaded?: Loaded } = {},
  ): Promise<MediaPhotoResult> {
    const t0 = Date.now();
    const timings: PhotoTimingsV2 = {
      loadMs: 0,
      kindMs: 0,
      readMs: 0,
      embedMs: 0,
      searchMs: 0,
      verdictMs: 0,
      totalMs: 0,
    };
    let cost = 0;
    const empty = (kind: PhotoKindResult, hint: string): MediaPhotoResult => ({
      kind,
      searched: false,
      cropped: false,
      fragment: { attrs: [] },
      candidates: [],
      excludedByStated: [],
      wording: { mayClaimHave: false, hint },
      timings: { ...timings, totalMs: Date.now() - t0 },
      costUsd: round(cost),
    });

    const raw = opts.preloaded ?? (await this.loadMedia(ref).catch(() => null));
    if (!raw)
      return empty(
        { kind: 'not_product', confidence: 0, by: 'none', ms: 0 },
        'The customer photo could not be opened. Ask them to send it again.',
      );
    const jpeg = await this.asJpeg(raw).catch(() => null);
    if (!jpeg)
      return empty(
        { kind: 'not_product', confidence: 0, by: 'none', ms: 0 },
        'The customer photo could not be opened. Ask them to send it again.',
      );
    const img: Loaded = { ...jpeg, id: raw.id };
    timings.loadMs = Date.now() - t0;

    const allDefs =
      settings.readAttributes || settings.cropToProduct
        ? await this.attrDefs(organizationId)
        : [];
    const defs = settings.readAttributes ? allDefs : [];
    const filterKeys = new Set(
      allDefs.filter((d) => d.useAsFilter).map((d) => d.key),
    );

    // Kind, photo vector and reading start together; nothing is SEARCHED before the kind is known.
    let t = Date.now();
    const kindP = opts.knownKind
      ? Promise.resolve({ ...opts.knownKind, costUsd: 0 })
      : this.classifyKind(
          organizationId,
          { mimeType: img.mimeType, base64: img.base64 },
          settings,
        ).then((k) => ((timings.kindMs = Date.now() - t), k));
    const vecP = this.imageVector(organizationId, img)
      .then((v) => ((timings.embedMs = Date.now() - t), v))
      .catch(
        (e: any) => (
          this.logger.warn(`photo vector failed: ${e?.message || e}`),
          null
        ),
      );
    // The vision reading runs for the crop box, and for the attributes only with the vision verdict
    // (with the Decisions API the attributes are questions of the verdict call: one call, no wait).
    const decisionMode = settings.verdictBy === 'decision';
    const readP: Promise<Reading | null> =
      (settings.readAttributes && !decisionMode) || settings.cropToProduct
        ? this.readPhoto(organizationId, img, defs, settings)
            .then((r) => ((timings.readMs = Date.now() - t), r))
            .catch(
              (e: any) => (
                this.logger.warn(`photo reading failed: ${e?.message || e}`),
                null
              ),
            )
        : Promise.resolve(null);

    const kind = await kindP;
    cost += kind.costUsd;
    const { costUsd: _k, ...kindView } = kind;
    if (blocksSearch(kindView, settings.notProductMinConfidence)) {
      // Analysis already started is let finish for the cost log; no search runs.
      const r = await readP;
      cost += r?.costUsd ?? 0;
      return empty(kindView, NOT_PRODUCT_HINT);
    }

    // The crop joins the search when the box arrives within a short grace after the kind check.
    const reading = await Promise.race([
      readP,
      new Promise<null>((res) => setTimeout(() => res(null), BOX_GRACE_MS)),
    ]);
    let cropVec: number[] | null = null;
    let cropImg: InlineMedia | null = null;
    if (settings.cropToProduct && reading?.box) {
      const [y0, x0, y1, x1] = reading.box.map((n) => n / 1000);
      const area = (y1 - y0) * (x1 - x0);
      if (area > 0.02 && area < CROP_MAX_AREA) {
        const crop = await this.embeddings
          .cropToDataUrl(img.bytes, {
            left: x0,
            top: y0,
            width: x1 - x0,
            height: y1 - y0,
          })
          .catch(() => null);
        const d = crop ? /^data:([^;]+);base64,(.*)$/s.exec(crop) : null;
        if (d) {
          cropImg = { mimeType: d[1], base64: d[2] };
          cropVec = await this.imageVector(organizationId, {
            ...cropImg,
            id: `${img.id}:crop`,
          }).catch(() => null);
        }
      }
    }
    const fullVec = await vecP;
    if (!fullVec && !cropVec) {
      // The search could not run (embedding down, spend cap): never let this read as "we do not have it".
      const r = await readP;
      cost += r?.costUsd ?? 0;
      return {
        ...empty(kindView, SEARCH_FAILED_HINT),
        fragment: { attrs: r?.attrs ?? [] },
      };
    }
    t = Date.now();
    const hits = await this.searchPhotoVectors(
      organizationId,
      [fullVec ?? [], cropVec ?? []],
      settings.candidates,
    ).catch((e: any) => {
      this.logger.warn(`photo vector search failed: ${e?.message || e}`);
      return [];
    });
    timings.searchMs = Date.now() - t;
    const lots = await this.loadLots(
      organizationId,
      hits.map((h) => h.productId),
    );
    const factsList = await Promise.all(
      hits.map((h) => this.lotFacts(organizationId, h.productId, filterKeys)),
    );
    const facts = new Map(hits.map((h, i) => [h.productId, factsList[i]]));

    const excludedByStated: MediaPhotoResult['excludedByStated'] = [];
    const kept = hits.filter((h) => {
      const lot = lots.get(h.productId);
      if (!lot) return false;
      const why = statedViolation(stated, {
        facts: facts.get(h.productId) ?? [],
        price: lot.price,
      });
      if (why)
        excludedByStated.push({
          productId: lot.id,
          name: lot.name,
          reason: why,
        });
      return !why;
    });

    t = Date.now();
    const top = kept.slice(0, settings.verdictCandidates);
    const noAnswers = {
      byId: new Map<string, ModelAnswer>(),
      costUsd: 0,
      photos: new Map<string, number>(),
      attrs: [] as MediaAttr[],
    };
    const askDefs = decisionMode ? defs : [];
    const verdictP =
      top.length || askDefs.length
        ? this.verdicts(
            organizationId,
            cropImg ?? img,
            top.map((h) => lots.get(h.productId)!),
            settings,
            askDefs,
          ).catch((e: any) => {
            this.logger.warn(
              `photo verdict failed, vector order only: ${e?.message || e}`,
            );
            return noAnswers;
          })
        : Promise.resolve(noAnswers);
    // Verdict and (vision mode) reading run side by side; decision mode never waits for the reading.
    const [answers, finalReading] = await Promise.all([
      verdictP,
      decisionMode
        ? Promise.resolve(reading)
        : reading
          ? Promise.resolve(reading)
          : readP,
    ]);
    timings.verdictMs = Date.now() - t;
    if (decisionMode && settings.readAttributes)
      timings.readMs = timings.verdictMs;
    cost += answers.costUsd + (finalReading?.costUsd ?? 0);
    const photoAttrs = decisionMode
      ? answers.attrs
      : (finalReading?.attrs ?? []);

    const candidates: MediaCandidate[] = kept.map((h) => {
      const lot = lots.get(h.productId)!;
      const cmp = compareAttributes(photoAttrs, facts.get(h.productId) ?? []);
      const model = answers.byId.get(h.productId) ?? null;
      const v = decideVerdict({
        model,
        attributes: cmp,
        vectorDistance: h.distance,
      });
      return {
        productId: lot.id,
        name: lot.name,
        verdict: v.verdict,
        confidence: v.confidence,
        differences: v.differences,
        evidence: {
          vectorDistance: round(h.distance),
          closestKind: h.kind,
          photosCompared: answers.photos.get(h.productId) ?? 0,
          attributeAgreement: cmp.agreement,
          modelVerdict: model?.verdict ?? null,
          modelProbabilities: model?.probabilities,
          verdictBy: model ? model.by : 'vector',
        },
      };
    });
    const sorted = sortCandidates(candidates);
    timings.totalMs = Date.now() - t0;
    return {
      kind: kindView,
      searched: true,
      cropped: !!cropVec,
      fragment: { attrs: photoAttrs },
      candidates: sorted,
      excludedByStated,
      wording: buildWording(sorted),
      timings,
      costUsd: round(cost),
    };
  }

  /** The verdict model over the customer photo and several photos of each lot, in ONE call. */
  private async verdicts(
    organizationId: string,
    photo: InlineMedia,
    lots: Lot[],
    settings: DiscoveryMediaSettings,
    attrDefs: AttrDef[] = [],
  ): Promise<{
    byId: Map<string, ModelAnswer>;
    costUsd: number;
    photos: Map<string, number>;
    attrs: MediaAttr[];
  }> {
    const photos = new Map<string, InlineMedia[]>();
    await Promise.all(
      lots.map(async (l) => {
        const list = (
          await Promise.all(
            l.images
              .slice(0, settings.photosPerCandidate)
              .map((u) => this.lotPhoto(u)),
          )
        ).filter(Boolean) as InlineMedia[];
        photos.set(l.id, list);
      }),
    );
    const usable = lots.filter((l) => (photos.get(l.id) ?? []).length);
    const counts = new Map(usable.map((l) => [l.id, photos.get(l.id)!.length]));
    const byId = new Map<string, ModelAnswer>();
    const attrQs =
      settings.verdictBy === 'decision' ? attributeQuestions(attrDefs) : {};
    if (!usable.length && !Object.keys(attrQs).length)
      return { byId, costUsd: 0, photos: counts, attrs: [] };

    if (settings.verdictBy === 'decision') {
      const key = await this.aiCore.geminiKeyForPaidCall(
        organizationId,
        VERDICT_OPERATION,
      );
      if (!key)
        throw new Error('Gemini API key required for the photo verdict');
      const input: DecisionInputBlock[] = [
        { type: 'text', text: "The customer's photo of the item they want:" },
        {
          type: 'image',
          data: photo.base64,
          mime_type: photo.mimeType,
          resolution: 'medium',
        },
      ];
      const questions: Record<string, DecisionQuestion> = { ...attrQs };
      usable.forEach((l, i) => {
        input.push({
          type: 'text',
          text: `Lot ${i + 1} (${l.name}), ${photos.get(l.id)!.length} photo(s):`,
        });
        for (const p of photos.get(l.id)!)
          input.push({
            type: 'image',
            data: p.base64,
            mime_type: p.mimeType,
            resolution: 'low',
          });
        questions[`lot_${i + 1}`] = {
          type: 'choice',
          instructions: `Compare lot ${i + 1} with the item in the customer's photo. Look at all photos of lot ${i + 1}. Ignore lighting, angle and background.`,
          criteria: VERDICT_CRITERIA,
        };
      });
      const r = await callDecision(key, input, questions, { timeoutMs: 25000 });
      await this.aiCore
        .logExternalMediaUsage(organizationId, {
          operationType: VERDICT_OPERATION,
          provider: 'gemini',
          model: 'gemini-decision-1',
          costUsd: r.costUsd,
          latencyMs: r.ms,
          meta: { inputTokens: r.inputTokens, lots: usable.length },
        })
        .catch(() => undefined);
      usable.forEach((l, i) => {
        const a = r.answers[`lot_${i + 1}`];
        const probs = verdictProbabilities(a?.probabilities);
        const top = MEDIA_VERDICTS.reduce<MediaVerdict | null>(
          (best, v) =>
            probs[v] !== undefined && (best === null || probs[v] > probs[best]!)
              ? v
              : best,
          null,
        );
        const verdict =
          top ??
          ((MEDIA_VERDICTS as readonly string[]).includes(String(a?.choice))
            ? (a.choice as MediaVerdict)
            : null);
        if (verdict)
          byId.set(l.id, { verdict, probabilities: probs, by: 'decision' });
      });
      return {
        byId,
        costUsd: r.costUsd,
        photos: counts,
        attrs: parseAttributeAnswers(attrDefs, r.answers),
      };
    }

    // Vision model: one JSON answer per lot, with the difference in a few words.
    const media: InlineMedia[] = [photo];
    const legend: string[] = [
      'Photo 1 is the customer photo of the item they want.',
    ];
    let n = 2;
    usable.forEach((l, i) => {
      const ps = photos.get(l.id)!;
      legend.push(
        `Lot ${i + 1} (${l.name}): photo${ps.length > 1 ? 's' : ''} ${ps.map((_, j) => n + j).join(', ')}.`,
      );
      n += ps.length;
      media.push(...ps);
    });
    const prompt = [
      ...legend,
      'For every lot, compare it with the item in the customer photo, looking at ALL its photos and ignoring lighting, angle and background:',
      ...MEDIA_VERDICTS.map((v) => `- ${v}: ${VERDICT_CRITERIA[v]}`),
      'For similar or very_similar, name the main visible difference in a few plain words (e.g. "darker base", "thicker veins").',
    ].join('\n');
    const model =
      settings.visionModel ||
      photoReadModel(await this.aiCore.getSettings(organizationId));
    const { data, model: used } = await this.aiCore.generateJsonFromMedia<any>(
      organizationId,
      VERDICT_OPERATION,
      prompt,
      media,
      {
        type: 'OBJECT',
        properties: {
          lots: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                lot: { type: 'INTEGER' },
                verdict: { type: 'STRING', enum: [...MEDIA_VERDICTS] },
                confidence: { type: 'NUMBER' },
                difference: { type: 'STRING' },
              },
              required: ['lot', 'verdict', 'confidence'],
            },
          },
        },
        required: ['lots'],
      },
      undefined,
      { model },
    );
    for (const row of Array.isArray(data?.lots) ? data.lots : []) {
      const l = usable[Number(row?.lot) - 1];
      if (!l || !(MEDIA_VERDICTS as readonly string[]).includes(row?.verdict))
        continue;
      const c =
        typeof row.confidence === 'number'
          ? Math.max(0, Math.min(1, row.confidence))
          : 0.7;
      byId.set(l.id, {
        verdict: row.verdict,
        probabilities: { [row.verdict]: c },
        difference: typeof row.difference === 'string' ? row.difference : null,
        by: 'vision',
      });
    }
    const costUsd = geminiCallCostUsd(used, {
      promptTokens: 600 + media.length * 1100,
      completionTokens: 300 + usable.length * 60,
    });
    return { byId, costUsd, photos: counts, attrs: [] };
  }

  // ── voice ────────────────────────────────────────────────────────────

  /** Catalog names (+ variety names) of active lots, cached 5 minutes per org. */
  private async catalogVocabulary(
    organizationId: string,
  ): Promise<VocabEntry[]> {
    const hit = this.vocabCache.get(organizationId);
    if (hit && Date.now() - hit.at < VOCAB_CACHE_MS) return hit.entries;
    const rows = await this.database.db
      .select({ name: products.name })
      .from(products)
      .where(
        and(
          eq(products.organizationId, organizationId),
          eq(products.isActive, true),
          isNull(products.deletedAt),
        ),
      );
    const names = [
      ...new Set(
        rows.map((r: any) => String(r.name || '').trim()).filter(Boolean),
      ),
    ];
    const entries: VocabEntry[] = names.map((name) => ({
      name,
      by: 'product' as const,
    }));
    this.vocabCache.set(organizationId, { at: Date.now(), entries });
    return entries;
  }

  /** Transcript → catalog spelling of product names (catalog names + approved aliases / not-stocked names). */
  async correctVoiceText(organizationId: string, transcript: string) {
    const entries = [...(await this.catalogVocabulary(organizationId))];
    if (this.knowledge) {
      const k = await this.knowledge
        .lookup(organizationId, transcript)
        .catch(() => null);
      for (const a of k?.aliases ?? []) {
        const target = a.means.products[0]?.name || a.means.label;
        if (target)
          entries.push({
            name: target,
            by: 'alias',
            // Only the approved spelling: the customer's own words go through our matcher and its
            // guards (a D2 sound-alike hit on a short ordinary word must not become a rewrite).
            spellings: [a.alias],
          });
      }
      for (const n of k?.notStocked ?? [])
        entries.push({
          name: n.name,
          by: 'not_stocked',
          spellings: n.alias ? [n.alias] : [],
        });
    }
    return correctTranscript(transcript, buildVocabulary(entries), {
      rewriteAliases: true,
    });
  }

  async analyzeVoice(
    organizationId: string,
    audio: MediaRef & { transcript?: string | null },
    settings: DiscoveryMediaSettings,
  ): Promise<MediaVoiceResult> {
    const t0 = Date.now();
    let cost = 0;
    let transcript = String(audio.transcript || '').trim();
    let loaded: Loaded | null = null;
    if (!transcript || settings.voiceAudioEmbedding)
      loaded = await this.loadMedia(audio).catch(() => null);
    if (!transcript && loaded) {
      const r = await this.aiCore
        .transcribeAudio(
          organizationId,
          loaded.bytes,
          'voice-note',
          loaded.mimeType,
        )
        .catch(() => null);
      transcript = r?.text?.trim() || '';
    }
    const corrected =
      settings.voiceCorrection && transcript
        ? await this.correctVoiceText(organizationId, transcript)
        : { text: transcript, changes: [] };
    let audioSignal: MediaVoiceResult['audioSignal'] = null;
    if (settings.voiceAudioEmbedding && loaded) {
      try {
        const mp3 = await audioToMp3(
          loaded.bytes,
          loaded.mimeType,
          MAX_EMBED_AUDIO_SEC,
        );
        const key = await this.aiCore.geminiKeyForPaidCall(
          organizationId,
          AUDIO_EMBED_OPERATION,
        );
        if (key) {
          const model = await this.embeddings.currentModel(organizationId);
          const e = await embedParts(key, model, {
            media: [{ mimeType: 'audio/mpeg', base64: mp3.toString('base64') }],
          });
          cost += e.costUsd;
          await this.aiCore
            .logExternalMediaUsage(organizationId, {
              operationType: AUDIO_EMBED_OPERATION,
              provider: 'gemini',
              model,
              costUsd: e.costUsd,
              latencyMs: e.ms,
              meta: { usage: e.usage },
            })
            .catch(() => undefined);
          audioSignal = await this.searchTextVectors(
            organizationId,
            e.vector,
            5,
          );
        }
      } catch (err: any) {
        this.logger.warn(
          `voice audio embedding failed: ${err?.message || err}`,
        );
      }
    }
    return {
      transcript,
      correctedText: corrected.text,
      changes: corrected.changes,
      audioSignal,
      costUsd: round(cost),
      ms: Date.now() - t0,
    };
  }

  /** Lots whose text vector is closest to a query vector (voice-note audio signal). */
  async searchTextVectors(
    organizationId: string,
    vector: number[],
    limit: number,
  ) {
    const [model, cutover] = await Promise.all([
      this.embeddings.currentModel(organizationId),
      this.embeddings.textFormatCutover(organizationId).catch(() => false),
    ]);
    const live = liveVectorFilterSql({
      model,
      cutover,
      format: EMBEDDING_FORMAT_VERSION,
    });
    const rows = await this.database.db.execute(sql`
      SELECT pe.product_id, p.name, (pe.embedding <=> ${`[${vector.join(',')}]`}::vector) AS distance
      FROM product_embeddings pe
      INNER JOIN products p ON p.id = pe.product_id
      WHERE pe.organization_id = ${organizationId} AND p.organization_id = ${organizationId}
        AND pe.kind = 'text' AND ${live}
      ORDER BY distance
      LIMIT ${limit}
    `);
    return (rows as any[]).map((r) => ({
      productId: String(r.product_id),
      name: String(r.name),
      distance: round(Number(r.distance)),
    }));
  }

  // ── customer video ───────────────────────────────────────────────────

  async analyzeVideo(
    organizationId: string,
    ref: MediaRef,
    settings: DiscoveryMediaSettings,
    stated: StatedRequirement | null,
  ): Promise<MediaVideoResult> {
    const t0 = Date.now();
    let cost = 0;
    const out: MediaVideoResult = {
      durationSec: null,
      framesSampled: 0,
      framesWithProduct: 0,
      photo: null,
      frames: [],
      costUsd: 0,
      ms: 0,
    };
    const loaded = await this.loadMedia(ref).catch(() => null);
    if (!loaded) return { ...out, ms: Date.now() - t0 };
    const duration = await mediaDurationSec(loaded.bytes, loaded.mimeType);
    out.durationSec = duration;
    const want = settings.customerVideoFrames;
    const words = kindDescriptionsFor(settings);

    // 1. The video model names the moments that show the product best (one call over the video).
    let points: Array<{
      atSec: number;
      kind: MediaPhotoKind;
      confidence: number;
    }> = [];
    if (loaded.bytes.length <= MAX_INLINE_VIDEO_BYTES) {
      try {
        const model =
          settings.visionModel ||
          photoReadModel(await this.aiCore.getSettings(organizationId));
        const { data, model: used } =
          await this.aiCore.generateJsonFromMedia<any>(
            organizationId,
            VIDEO_OPERATION,
            [
              'A customer sent this video while looking for a product.',
              `Pick up to ${want} moments (seconds from the start) where the product is seen most clearly and largest. For each, say what kind of view it is:`,
              ...MEDIA_PHOTO_KINDS.map((k) => `- ${k}: ${words[k]}`),
              'If no moment shows a product, return an empty list.',
            ].join('\n'),
            [
              {
                mimeType: loaded.mimeType.startsWith('video/')
                  ? loaded.mimeType
                  : 'video/mp4',
                base64: loaded.base64,
              },
            ],
            {
              type: 'OBJECT',
              properties: {
                moments: {
                  type: 'ARRAY',
                  items: {
                    type: 'OBJECT',
                    properties: {
                      seconds: { type: 'NUMBER' },
                      kind: { type: 'STRING', enum: [...MEDIA_PHOTO_KINDS] },
                      confidence: { type: 'NUMBER' },
                    },
                    required: ['seconds', 'kind', 'confidence'],
                  },
                },
              },
              required: ['moments'],
            },
            undefined,
            { model },
          );
        cost += geminiCallCostUsd(used, {
          promptTokens: 500 + Math.round((duration ?? 30) * 300),
          completionTokens: 200,
        });
        points = (Array.isArray(data?.moments) ? data.moments : [])
          .filter(
            (m: any) =>
              typeof m?.seconds === 'number' &&
              m.seconds >= 0 &&
              (duration === null || m.seconds <= duration),
          )
          .map((m: any) => ({
            atSec: Math.round(m.seconds * 10) / 10,
            kind: m.kind as MediaPhotoKind,
            confidence: Math.max(0, Math.min(1, Number(m.confidence) || 0)),
          }));
      } catch (err: any) {
        this.logger.warn(
          `video moments failed, sampling evenly: ${err?.message || err}`,
        );
      }
    }
    // 2. Fallback: frames spread evenly, each through the photo-kind check.
    const fromModel = points.length > 0;
    if (!fromModel)
      points = evenSamplePoints(duration ?? 10, want * 2).map((atSec) => ({
        atSec,
        kind: 'close_up',
        confidence: 0,
      }));
    const frames = await framesAt(
      loaded.bytes,
      loaded.mimeType,
      points.map((p) => p.atSec),
    ).catch(() => []);
    out.framesSampled = frames.length;
    const judged: Array<{
      atSec: number;
      kind: PhotoKindResult;
      jpeg: Buffer;
    }> = [];
    for (const f of frames) {
      const p = points.find((x) => x.atSec === f.atSec);
      let kind: PhotoKindResult;
      if (fromModel && p)
        kind = { kind: p.kind, confidence: p.confidence, by: 'vision', ms: 0 };
      else {
        const k = await this.classifyKind(
          organizationId,
          { mimeType: 'image/jpeg', base64: f.jpeg.toString('base64') },
          settings,
        );
        cost += k.costUsd;
        const { costUsd: _c, ...rest } = k;
        kind = rest;
      }
      judged.push({ atSec: f.atSec, kind, jpeg: f.jpeg });
    }
    out.frames = judged.map((j) => ({
      atSec: j.atSec,
      kind: j.kind.kind,
      confidence: j.kind.confidence,
    }));
    const order: Record<MediaPhotoKind, number> = {
      close_up: 0,
      in_use: 1,
      screenshot: 2,
      not_product: 3,
    };
    const good = judged
      .filter(
        (j) =>
          !blocksSearch(j.kind, settings.notProductMinConfidence) &&
          j.kind.kind !== 'not_product',
      )
      .sort(
        (a, b) =>
          order[a.kind.kind] - order[b.kind.kind] ||
          b.kind.confidence - a.kind.confidence,
      )
      .slice(0, want);
    out.framesWithProduct = good.length;
    if (good.length) {
      // 3. The best frames through the photo path (kind already known); candidates merged per lot.
      const results = await Promise.all(
        good.map((g) =>
          this.analyzePhoto(organizationId, {}, settings, stated, {
            knownKind: g.kind,
            preloaded: {
              bytes: g.jpeg,
              mimeType: 'image/jpeg',
              base64: g.jpeg.toString('base64'),
              id: `${loaded.id}:${g.atSec}`,
            },
          }),
        ),
      );
      cost += results.reduce((s, r) => s + r.costUsd, 0);
      out.photo = mergeFrameResults(results);
    }
    out.costUsd = round(cost);
    out.ms = Date.now() - t0;
    return out;
  }
}

/** Several frames of one video → one photo result: each lot keeps its strongest verdict. */
export function mergeFrameResults(
  results: MediaPhotoResult[],
): MediaPhotoResult {
  const best = results[0];
  const byLot = new Map<string, MediaCandidate>();
  const rank: Record<MediaVerdict, number> = {
    same: 0,
    very_similar: 1,
    similar: 2,
    different: 3,
  };
  for (const r of results)
    for (const c of r.candidates) {
      const have = byLot.get(c.productId);
      if (
        !have ||
        rank[c.verdict] < rank[have.verdict] ||
        (rank[c.verdict] === rank[have.verdict] &&
          c.confidence > have.confidence)
      )
        byLot.set(c.productId, c);
    }
  const candidates = sortCandidates([...byLot.values()]);
  const excluded = new Map(
    results.flatMap((r) => r.excludedByStated).map((e) => [e.productId, e]),
  );
  const fragment = results
    .map((r) => r.fragment)
    .sort((a, b) => b.attrs.length - a.attrs.length)[0] ?? { attrs: [] };
  return {
    ...best,
    searched: results.some((r) => r.searched),
    cropped: results.some((r) => r.cropped),
    fragment,
    candidates,
    excludedByStated: [...excluded.values()].filter(
      (e) => !byLot.has(e.productId),
    ),
    wording: buildWording(candidates),
    costUsd: round(results.reduce((s, r) => s + r.costUsd, 0)),
  };
}
