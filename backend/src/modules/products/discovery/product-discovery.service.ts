import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { and, desc, eq, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service';
import {
  productCategories,
  products,
  productSearchLogs,
  productVarietyProfiles,
} from '../../../core/database/schema/products.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import {
  ProductEmbeddingService,
  type PhotoVectorOpts,
} from '../product-embedding.service.js';
import type { InboundCustomerImageRef } from '../customer-inbound-media.util.js';
import {
  excludeRejectedProducts,
  productPrice,
  type PriceFilter,
} from '../product-search-filter.util.js';
import type { AiProductMatchMode } from '../similar-product-query.util.js';
import {
  buildLexicon,
  type CatalogLexicon,
  type SearchIntent,
} from './discovery-intent.util.js';
import {
  describeOutcome,
  type DiscoveryCandidate,
  type DiscoveryOutcome,
  type RankResult,
  type ScoredCandidate,
  type WhyCode,
} from './discovery-rank.util.js';
import {
  applyAiVerdict,
  distinctVarietiesFirst,
  photoCandidates,
  runTextSearch,
  type PhotoHit,
  type PhotoMatch,
} from './discovery-pipeline.util.js';
import type { FieldFilter } from './discovery-controls.util.js';
import {
  PHOTO_MAX_DISTANCE,
  resolveProductDiscoverySettings,
  type ProductDiscoverySettings,
} from './product-discovery-settings.util.js';

const CATALOG_CACHE_MS = 60_000;
const MAX_CATALOG_ROWS = 5000;
const PHOTO_CHECK_CACHE_SECONDS = 7 * 86_400;
const PHOTO_CHECK_TIMEOUT_MS = 20_000;
const SPELLING_CACHE_SECONDS = 30 * 86_400;
const SPELLING_TIMEOUT_MS = 6_000;
const SPELLING_MAX_NAMES = 600;
const LOG_RETENTION_DAYS = 30;
const VECTOR_CACHE_SECONDS = 7 * 86_400;
const CROP_CACHE_SECONDS = 7 * 86_400;
/** Vector hits fetched once at the loosest strictness, so a replay can try every strictness. */
export const PHOTO_FETCH_COUNT = 40;
/** A crop covering most of the photo adds nothing: the whole photo is searched alone. */
const CROP_MAX_AREA = 0.85;
/** Scalar metadata kept per item for searchable fields (short values only). */
const FIELD_VALUE_MAX = 60;

type CachedCatalog = {
  at: number;
  rows: DiscoveryCandidate[];
  lexicon: CatalogLexicon;
};

export type DiscoverySearchInput = {
  organizationId: string;
  conversationId: string;
  query: string;
  category: string;
  color: string;
  preferredProductIds: string[];
  memoryHints: string[];
  customerImages: InboundCustomerImageRef[];
  limit?: number;
  price?: PriceFilter | null;
  exclude?: string[];
  source?: 'ai_chat' | 'test';
  loadByIds: (organizationId: string, ids: string[]) => Promise<any[]>;
  filterLiveImages: (items: any[]) => Promise<any[]>;
};

export type PhotoTimings = {
  readMs: number;
  embedMs: number;
  cropMs: number;
  vectorMs: number;
  aiCheckMs: number;
};

export type DiscoverySearchResult = {
  items: any[];
  total: number;
  page: number;
  limit: number;
  matchMode: AiProductMatchMode;
  resolvedQuery: string;
  namedMatch: boolean;
  /** What the sales AI should say about this result. */
  discoveryHint: string;
  explain: {
    outcome: DiscoveryOutcome | 'photo_match' | 'photo_not_product';
    intent: SearchIntent;
    stages: RankResult['stages'];
    photo: {
      used: boolean;
      candidates: number;
      aiChecked: boolean;
      cropped?: boolean;
      timings?: PhotoTimings;
    };
    fieldFilters?: FieldFilter[];
    pinned?: string[];
    nearestPrice?: number;
    tookMs: number;
  };
  /** Every product the engine weighed, best first (for the search log). */
  candidateIds?: string[];
};

type Ordered = ScoredCandidate & { distance?: number; visualScore?: number };

/** What the photo step found for one customer photo. */
export type PhotoOutcome = {
  matches: PhotoMatch[];
  candidates: number;
  aiChecked: boolean;
  notProduct: boolean;
  cropped: boolean;
  timings: PhotoTimings;
};

@Injectable()
export class ProductDiscoveryService {
  private readonly logger = new Logger(ProductDiscoveryService.name);
  private readonly catalogCache = new Map<string, CachedCatalog>();

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings: ProductEmbeddingService,
    @Inject(forwardRef(() => AiCoreService))
    private readonly aiCore: AiCoreService,
  ) {}

  async getSettings(organizationId: string): Promise<ProductDiscoverySettings> {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveProductDiscoverySettings(
      (org?.settings as Record<string, unknown> | undefined)?.productDiscovery,
    );
  }

  /** Categories of this catalog, for the Promote / Hide pickers. */
  async listCategoryNames(organizationId: string): Promise<string[]> {
    const { lexicon } = await this.loadCatalog(organizationId);
    return lexicon.categories.map((c) => c.name);
  }

  /** Metadata keys the catalog uses, with how many items carry each (for "searchable fields"). */
  async listFieldKeys(
    organizationId: string,
  ): Promise<Array<{ key: string; items: number; examples: string[] }>> {
    const { rows } = await this.loadCatalog(organizationId);
    const count = new Map<string, { items: number; examples: Set<string> }>();
    for (const r of rows) {
      for (const [k, v] of Object.entries(r.fields || {})) {
        const e = count.get(k) || { items: 0, examples: new Set<string>() };
        e.items++;
        if (e.examples.size < 4) e.examples.add(v);
        count.set(k, e);
      }
    }
    return [...count.entries()]
      .filter(([, e]) => e.items >= 2)
      .map(([key, e]) => ({ key, items: e.items, examples: [...e.examples] }))
      .sort((a, b) => b.items - a.items)
      .slice(0, 40);
  }

  async search(input: DiscoverySearchInput): Promise<DiscoverySearchResult> {
    const started = Date.now();
    const settingsAll = await this.getSettings(input.organizationId);
    const { rows, lexicon } = await this.loadCatalog(input.organizationId);
    const limit = Math.min(30, Math.max(1, input.limit ?? 3));
    const price = await this.priceWithUnit(rows, input.price || null);
    const images = (input.customerImages || []).slice(0, 2);

    const searchInput = {
      query: input.query,
      category: input.category,
      color: input.color,
      memoryHints: input.memoryHints,
      preferredProductIds: input.preferredProductIds,
      price,
      exclude: input.exclude || [],
      hasImages: images.length > 0,
    };
    // Meaning only depends on the words, so it runs alongside the first read.
    const first = runTextSearch({
      search: searchInput,
      rows,
      lexicon,
      settings: settingsAll,
      meaningById: new Map(),
    });
    const meaningById =
      first.intent.textWords.length && first.settings.meaningWeight > 0
        ? await this.embeddings
            .meaningScores(
              input.organizationId,
              first.intent.textWords.join(' '),
            )
            .catch(() => new Map<string, number>())
        : new Map<string, number>();
    let text = runTextSearch({
      search: searchInput,
      rows,
      lexicon,
      settings: settingsAll,
      meaningById,
    });

    // A word the catalog does not know ("tarwtino", "safed sangmarmar"): a small AI call reads it against
    // the catalog's own item names. Cached, so each new word costs one call.
    if (text.spellingWords.length > 0) {
      const names = await this.readSpelling(
        input.organizationId,
        text.spellingWords,
        lexicon,
        text.settings,
      );
      if (names.length > 0) {
        text = runTextSearch({
          search: searchInput,
          rows,
          lexicon,
          settings: settingsAll,
          meaningById,
          spelledNames: names,
        });
      }
    }
    const { ranked, settings } = text;
    let intent = text.intent;

    const photo =
      images.length > 0 && !text.namedText
        ? await this.matchPhotos(input, images, rows, intent, settings)
        : null;

    const usePhoto =
      !!photo &&
      (photo.notProduct || photo.matches.length > 0 || text.askedNothing);
    // A photo that matched nothing must not be answered with "we have it".
    const photoMissed = images.length > 0 && !text.namedText && !usePhoto;
    let outcome: DiscoverySearchResult['explain']['outcome'] = ranked.outcome;
    let pool: Ordered[];
    if (usePhoto) {
      outcome = photo.notProduct
        ? 'photo_not_product'
        : photo.matches.length
          ? 'photo_match'
          : 'no_match';
      const byId = new Map(rows.map((r) => [r.id, r]));
      const ordered: Ordered[] = photo.matches.flatMap((m) => {
        const row = byId.get(m.id);
        if (!row) return [];
        return [
          {
            ...row,
            score:
              m.visualScore !== undefined
                ? m.visualScore * 10
                : Math.round((1 - m.distance) * 100),
            keyword: 0,
            meaning: 0,
            why: [] as WhyCode[],
            distance: m.distance,
            visualScore: m.visualScore,
          },
        ];
      });
      pool = excludeRejectedProducts(ordered, input.exclude);
    } else {
      pool = text.pool;
    }

    const head = pool.slice(0, limit + 8);
    const loaded = head.length
      ? await input.loadByIds(
          input.organizationId,
          head.map((c) => c.id),
        )
      : [];
    const meta = new Map(head.map((c, i) => [c.id, { c, rank: i + 1 }]));
    // Ranked order, whatever order the loader returns.
    let items = loaded
      .filter((p: any) => meta.has(String(p.id)))
      .sort(
        (a: any, b: any) =>
          meta.get(String(a.id))!.rank - meta.get(String(b.id))!.rank,
      )
      .map((p: any) => {
        const m = meta.get(String(p.id))!;
        return {
          ...p,
          matchRank: m.rank,
          matchScore: Math.round(m.c.score),
          ...(m.c.distance !== undefined
            ? { matchDistance: m.c.distance }
            : {}),
          ...(m.c.visualScore !== undefined
            ? { visualScore: m.c.visualScore }
            : {}),
          ...(m.c.overBudget ? { overBudget: true } : {}),
          isPreferred: input.preferredProductIds.includes(String(p.id)),
          whyMatched: m.c.why,
        };
      });
    // Items without a photo (services) are offered as text when the owner allows; the rest must have a
    // photo that still loads.
    const hasPhoto = (p: any) =>
      Array.isArray(p.images) &&
      p.images.some((u: unknown) => typeof u === 'string' && !!u.trim());
    const textOnlyOk = (p: any) =>
      settings.itemsWithoutPhotos === 'all' ||
      (settings.itemsWithoutPhotos === 'services' &&
        String(p.type || '').toLowerCase() === 'service');
    try {
      const live = new Set(
        (await input.filterLiveImages(items.filter(hasPhoto))).map(
          (p: any) => p.id,
        ),
      );
      const kept = items.filter(
        (p) => live.has(p.id) || (!hasPhoto(p) && textOnlyOk(p)),
      );
      if (kept.length > 0) items = kept;
    } catch (err: any) {
      this.logger.warn(`live image check failed: ${err?.message || err}`);
    }
    const shown = items.slice(0, limit);

    const baseMode = this.matchMode(outcome);
    const matchMode =
      photoMissed && baseMode === 'exact' ? 'similar' : baseMode;
    const unit = shown[0]?.unit ?? null;
    const photoNote = photoMissed
      ? "Nothing in stock looks like the customer's photo: say so in one line, do not call these a match. "
      : '';
    const discoveryHint = usePhoto
      ? this.photoHint(outcome, shown.length)
      : describeOutcome({
          outcome: ranked.outcome,
          intent,
          count: shown.length,
          nearestPrice: ranked.nearestPrice,
          unit,
          noMatchAction: settings.noMatchAction,
        });
    const spellNote = text.spelledAs
      ? `The customer wrote "${text.spelledAs.asked}": that is our ${text.spelledAs.names.join(' / ')}. `
      : '';
    const fieldNote = text.fieldFilters.length
      ? `Only items with ${text.fieldFilters.map((f) => `${f.field.replace(/_/g, ' ')} ${f.label}`).join(', ')}. `
      : '';
    const unpriced = shown
      .filter((p: any) => productPrice(p) === null)
      .map((p: any) => p.name);
    const priceNote =
      settings.unpricedItems === 'price_on_request' && unpriced.length
        ? `No price is listed for ${unpriced.join(', ')}: say "price on request" and offer to get the price; never invent one. `
        : '';
    const fullHint =
      `${photoNote}${spellNote}${fieldNote}${discoveryHint}${priceNote ? ` ${priceNote}` : ''}`.trim();
    if (text.spelledAs) intent = text.intent;
    const resolvedQuery =
      intent.varietyName ||
      [intent.colors.join(' '), intent.categories.join(' / ')]
        .filter(Boolean)
        .join(' ') ||
      intent.textWords.join(' ') ||
      input.query ||
      '';
    const tookMs = Date.now() - started;

    const result: DiscoverySearchResult = {
      items: shown,
      total: pool.length,
      page: 1,
      limit,
      matchMode,
      resolvedQuery,
      namedMatch:
        !usePhoto &&
        ['exact_name', 'exact_code', 'choice_met'].includes(ranked.outcome),
      discoveryHint: fullHint,
      explain: {
        outcome,
        intent,
        stages: ranked.stages,
        photo: {
          used: usePhoto,
          candidates: photo?.candidates ?? 0,
          aiChecked: photo?.aiChecked ?? false,
          ...(photo ? { cropped: photo.cropped, timings: photo.timings } : {}),
        },
        ...(text.fieldFilters.length
          ? { fieldFilters: text.fieldFilters }
          : {}),
        ...(text.pinned.length ? { pinned: text.pinned } : {}),
        ...(ranked.nearestPrice !== undefined
          ? { nearestPrice: ranked.nearestPrice }
          : {}),
        tookMs,
      },
      candidateIds: [
        ...new Set([
          ...shown.map((p: any) => String(p.id)),
          ...pool.slice(0, 30).map((c) => c.id),
        ]),
      ],
    };
    this.logger.log(
      `[discovery] q="${input.query}" cat="${input.category}" outcome=${outcome} shown=${shown.length} ${shown
        .slice(0, 3)
        .map((p) => p.name)
        .join(
          ' > ',
        )} ${tookMs}ms${photo ? ` photo=${JSON.stringify(photo.timings)}` : ''}`,
    );
    if (settings.logSearches) {
      void this.writeLog(input, result, images[0]).catch((err) =>
        this.logger.warn(`search log failed: ${err?.message || err}`),
      );
    }
    return result;
  }

  async recentSearches(organizationId: string, limit = 30) {
    return this.database.db
      .select()
      .from(productSearchLogs)
      .where(eq(productSearchLogs.organizationId, organizationId))
      .orderBy(desc(productSearchLogs.createdAt))
      .limit(Math.min(100, Math.max(1, limit)));
  }

  private spellingCacheKey(
    organizationId: string,
    asked: string,
    names: string[],
  ): string {
    return `discovery:spell:${organizationId}:${createHash('sha1')
      .update(`${asked}|${names.length}|${names.join('|')}`)
      .digest('hex')}`;
  }

  /** Spelling help already paid for (replay never makes a new AI call). */
  async cachedSpelling(
    organizationId: string,
    words: string[],
    lexicon: CatalogLexicon,
  ): Promise<string[] | null> {
    const names = lexicon.varieties
      .map((v) => v.name)
      .slice(0, SPELLING_MAX_NAMES);
    if (!names.length || !words.length) return null;
    try {
      const hit = await this.redis.get(
        this.spellingCacheKey(
          organizationId,
          words.join(' ').slice(0, 120),
          names,
        ),
      );
      return hit ? (JSON.parse(hit) as string[]) : null;
    } catch {
      return null;
    }
  }

  /**
   * Item names the customer meant by words the catalog does not contain, read by a small AI call
   * against the catalog's own names. Only names from the list are accepted.
   */
  private async readSpelling(
    organizationId: string,
    words: string[],
    lexicon: CatalogLexicon,
    settings: ProductDiscoverySettings,
  ): Promise<string[]> {
    const names = lexicon.varieties
      .map((v) => v.name)
      .slice(0, SPELLING_MAX_NAMES);
    if (names.length === 0) return [];
    const asked = words.join(' ').slice(0, 120);
    const cacheKey = this.spellingCacheKey(organizationId, asked, names);
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) return JSON.parse(cached);
    } catch {
      // cache is best effort
    }
    const prompt = [
      `A customer asked a business for: "${asked}". They may misspell, shorten or write in Hindi / Hinglish.`,
      `The business sells items with these names: ${names.join('; ')}.`,
      'Which of these names did the customer mean? Pick a name only when you are confident it is the same item',
      '(a spelling variant, a transliteration or a common other name). Never pick a merely similar item.',
      'Reply with JSON only: {"names": ["<name exactly as in the list>"]}, or {"names": []} when none.',
    ].join('\n');
    try {
      const text = await this.askSmallModel(
        organizationId,
        prompt,
        settings.spellingModel,
        SPELLING_TIMEOUT_MS,
      );
      const parsed = JSON.parse(
        text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
      ) as { names?: unknown };
      const known = new Map(names.map((n) => [n.toLowerCase(), n]));
      const picked = (Array.isArray(parsed.names) ? parsed.names : [])
        .map((n) => known.get(String(n).toLowerCase().trim()))
        .filter((n): n is string => !!n)
        .slice(0, 3);
      await this.redis
        .set(cacheKey, JSON.stringify(picked), SPELLING_CACHE_SECONDS)
        .catch(() => {});
      return picked;
    } catch (err: any) {
      this.logger.warn(`spelling help failed: ${err?.message || err}`);
      return [];
    }
  }

  /**
   * One small JSON call: the chosen Gemini model when the owner picked one (Product Discovery →
   * spelling model), else the org's normal AI route for product_search_spelling.
   */
  async askSmallModel(
    organizationId: string,
    prompt: string,
    model: string,
    timeoutMs: number,
  ): Promise<string> {
    const call = /^gemini-/i.test(model || '')
      ? this.aiCore
          .generateTextWithGeminiModel(
            organizationId,
            'product_search_spelling',
            model,
            [{ role: 'user', content: prompt, raw: true }],
          )
          .then((r: any) => String(r?.text || ''))
      : this.aiCore
          .generateForService(
            organizationId,
            'product_search_spelling',
            prompt,
            undefined,
            {
              forceJson: true,
              timeoutMs,
            },
          )
          .then((r) => String(r?.text || ''));
    const res = await Promise.race([
      call,
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('timeout')), timeoutMs),
      ),
    ]);
    return res.replace(/^```(?:json)?|```$/g, '').trim();
  }

  /** Searches of the last 7 days by result, for the health line on the settings screen. */
  async searchHealth(
    organizationId: string,
  ): Promise<{ outcome: string; count: number }[]> {
    const rows = await this.database.db
      .select({
        outcome: productSearchLogs.outcome,
        count: sql<number>`count(*)::int`,
      })
      .from(productSearchLogs)
      .where(
        and(
          eq(productSearchLogs.organizationId, organizationId),
          sql`${productSearchLogs.createdAt} > now() - interval '7 days'`,
          eq(productSearchLogs.source, 'ai_chat'),
        ),
      )
      .groupBy(productSearchLogs.outcome);
    return rows.map((r) => ({ outcome: r.outcome, count: Number(r.count) }));
  }

  private matchMode(
    outcome: DiscoverySearchResult['explain']['outcome'],
  ): AiProductMatchMode {
    if (['exact_name', 'exact_code', 'choice_met'].includes(outcome))
      return 'exact';
    if (['no_match', 'budget_none', 'photo_not_product'].includes(outcome))
      return 'empty';
    return 'similar';
  }

  private photoHint(
    outcome: DiscoverySearchResult['explain']['outcome'],
    count: number,
  ): string {
    if (outcome === 'photo_not_product') {
      return 'The customer photo does not show a product. Do not attach product photos. Ask what they are looking for.';
    }
    if (outcome === 'no_match') {
      return 'Nothing in the catalog looks like the customer photo. Do not attach unrelated photos. Say the team will check this item, or ask for its name.';
    }
    return `These ${count} look closest to the customer's photo, best first. Say they are the closest matches from our stock; do not claim it is the same product unless the customer confirms.`;
  }

  private async priceWithUnit(
    rows: DiscoveryCandidate[],
    price: PriceFilter | null,
  ): Promise<PriceFilter | null> {
    if (!price || price.unit) return price;
    const counts = new Map<string, number>();
    for (const r of rows) {
      if (Number(r.basePrice) > 0) {
        const unit = (r.unit || 'pcs').toLowerCase();
        counts.set(unit, (counts.get(unit) || 0) + 1);
      }
    }
    const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    return main ? { ...price, unit: main } : price;
  }

  /** Stable cache id of a customer photo (storage key, url, or the bytes of a data URL). */
  imageId(image: InboundCustomerImageRef, visionInput?: string | null): string {
    const ref =
      image.storageKey ||
      (image.url && !image.url.startsWith('data:') ? image.url : '') ||
      visionInput ||
      image.url ||
      '';
    return createHash('sha1').update(ref).digest('hex');
  }

  /** The customer photo as a vector, cached a week per photo and model (replays and repeats are free). */
  async customerImageVector(
    organizationId: string,
    image: InboundCustomerImageRef,
    visionInput?: string | null,
  ): Promise<{
    vector: number[];
    model: string;
    visionInput: string | null;
  } | null> {
    const model = await this.embeddings.currentModel(organizationId);
    const key = `discovery:qvec:${model}:${this.imageId(image, visionInput)}`;
    try {
      const hit = await this.redis.get(key);
      if (hit)
        return {
          vector: JSON.parse(hit),
          model,
          visionInput: visionInput ?? null,
        };
    } catch {
      // cache is best effort
    }
    const input =
      visionInput ?? (await this.embeddings.resolveVisionImageInput(image));
    if (!input) return null;
    const vector = await this.embeddings.embedImage(organizationId, input);
    if (!vector?.length) return null;
    await this.redis
      .set(key, JSON.stringify(vector), VECTOR_CACHE_SECONDS)
      .catch(() => {});
    return { vector, model, visionInput: input };
  }

  /**
   * Query-side crop: one AI call finds the product in the customer photo (and says when there is
   * none); the crop is embedded and cached like the photo. Null when the crop would add nothing.
   */
  async customerCropVector(
    organizationId: string,
    image: InboundCustomerImageRef,
    visionInput: string,
    settings: ProductDiscoverySettings,
  ): Promise<{ vector: number[] | null; notProduct: boolean } | null> {
    const model = await this.embeddings.currentModel(organizationId);
    const key = `discovery:crop:${model}:${this.imageId(image, visionInput)}`;
    try {
      const hit = await this.redis.get(key);
      if (hit) return JSON.parse(hit);
    } catch {
      // cache is best effort
    }
    const located = await this.aiCore.locateProductInPhoto(
      organizationId,
      visionInput,
      { model: settings.photoCheckModel || undefined },
    );
    let out: { vector: number[] | null; notProduct: boolean } = {
      vector: null,
      notProduct: !located.isProductPhoto,
    };
    if (located.isProductPhoto && located.box) {
      const [y0, x0, y1, x1] = located.box.map((n) => n / 1000);
      const area = (y1 - y0) * (x1 - x0);
      if (area > 0.02 && area < CROP_MAX_AREA) {
        const bytes = await this.bytesOf(visionInput);
        const crop = bytes
          ? await this.embeddings.cropToDataUrl(bytes, {
              left: x0,
              top: y0,
              width: x1 - x0,
              height: y1 - y0,
            })
          : null;
        if (crop)
          out = {
            vector: await this.embeddings.embedImage(organizationId, crop),
            notProduct: false,
          };
      }
    }
    await this.redis
      .set(key, JSON.stringify(out), CROP_CACHE_SECONDS)
      .catch(() => {});
    return out;
  }

  private async bytesOf(visionInput: string): Promise<Buffer | null> {
    const data = /^data:[^;]+;base64,(.*)$/s.exec(visionInput);
    if (data) return Buffer.from(data[1], 'base64');
    if (!/^https?:\/\//i.test(visionInput)) return null;
    const res = await fetch(visionInput, { signal: AbortSignal.timeout(8000) });
    return res.ok ? Buffer.from(await res.arrayBuffer()) : null;
  }

  /** Vector hits for a customer photo at the loosest strictness (filtered later by settings). */
  async photoHits(
    organizationId: string,
    vectors: number[][],
    settings: ProductDiscoverySettings,
    opts: PhotoVectorOpts = {},
  ): Promise<PhotoHit[]> {
    return this.embeddings.searchByPhotoVectors(
      organizationId,
      vectors,
      Math.max(PHOTO_FETCH_COUNT, settings.photoAiCandidates * 3),
      PHOTO_MAX_DISTANCE.loose,
      { includePatches: settings.patchEmbeddings, ...opts },
    );
  }

  private async matchPhotos(
    input: DiscoverySearchInput,
    images: InboundCustomerImageRef[],
    rows: DiscoveryCandidate[],
    intent: SearchIntent,
    settings: ProductDiscoverySettings,
  ): Promise<PhotoOutcome> {
    const timings: PhotoTimings = {
      readMs: 0,
      embedMs: 0,
      cropMs: 0,
      vectorMs: 0,
      aiCheckMs: 0,
    };
    let last: PhotoOutcome = {
      matches: [],
      candidates: 0,
      aiChecked: false,
      notProduct: false,
      cropped: false,
      timings,
    };
    for (const image of images) {
      let t = Date.now();
      const visionInput = await this.embeddings
        .resolveVisionImageInput(image)
        .catch(() => null);
      timings.readMs += Date.now() - t;
      if (!visionInput) continue;
      t = Date.now();
      // The photo vector and the crop run side by side; the crop is optional and may fail alone.
      const [full, crop] = await Promise.all([
        this.customerImageVector(
          input.organizationId,
          image,
          visionInput,
        ).catch((err: any) => {
          this.logger.warn(`photo vector failed: ${err?.message || err}`);
          return null;
        }),
        settings.photoCrop
          ? this.customerCropVector(
              input.organizationId,
              image,
              visionInput,
              settings,
            )
              .then((r) => ((timings.cropMs += Date.now() - t), r))
              .catch((err: any) => {
                this.logger.warn(`photo crop failed: ${err?.message || err}`);
                return null;
              })
          : Promise.resolve(null),
      ]);
      timings.embedMs += Date.now() - t;
      if (crop?.notProduct && !settings.photoAiCheck) {
        return { ...last, notProduct: true, timings };
      }
      if (!full) continue;
      t = Date.now();
      let hits: PhotoHit[] = [];
      try {
        hits = await this.photoHits(
          input.organizationId,
          [full.vector, ...(crop?.vector ? [crop.vector] : [])],
          settings,
        );
      } catch (err: any) {
        this.logger.warn(`photo vector search failed: ${err?.message || err}`);
        continue;
      }
      timings.vectorMs += Date.now() - t;
      const matches = photoCandidates({
        hits,
        rows,
        categories: intent.categories,
        settings,
      });
      const cropped = !!crop?.vector;
      if (matches.length === 0) {
        last = { ...last, cropped, notProduct: !!crop?.notProduct };
        continue;
      }
      if (!settings.photoAiCheck) {
        return {
          matches,
          candidates: matches.length,
          aiChecked: false,
          notProduct: false,
          cropped,
          timings,
        };
      }
      t = Date.now();
      const checked = await this.checkPhotosWithAi(
        input.organizationId,
        image,
        visionInput,
        matches,
        settings,
        rows,
        input.loadByIds,
      );
      timings.aiCheckMs += Date.now() - t;
      if (!checked) {
        return {
          matches,
          candidates: matches.length,
          aiChecked: false,
          notProduct: false,
          cropped,
          timings,
        };
      }
      return {
        ...checked,
        candidates: matches.length,
        aiChecked: true,
        cropped,
        timings,
      };
    }
    return { ...last, timings };
  }

  /** Null when the check could not run: the caller keeps the vector order. */
  async checkPhotosWithAi(
    organizationId: string,
    image: InboundCustomerImageRef,
    visionInput: string,
    matches: PhotoMatch[],
    settings: ProductDiscoverySettings,
    rows: DiscoveryCandidate[],
    loadByIds: (organizationId: string, ids: string[]) => Promise<any[]>,
  ): Promise<{ matches: PhotoMatch[]; notProduct: boolean } | null> {
    const top = distinctVarietiesFirst(
      matches,
      settings.photoAiCandidates,
      new Map(rows.map((r) => [r.id, r.name])),
    );
    const ids = top.map((m) => m.id);
    const cacheKey = `discovery:photo2:${createHash('sha1')
      .update(
        `${this.imageId(image, visionInput)}|${ids.join(',')}|${settings.photoCheckModel}`,
      )
      .digest('hex')}`;
    let verdict: {
      notProduct: boolean;
      scores: Array<[string, number]>;
    } | null = null;
    try {
      const cached = await this.redis.get(cacheKey);
      if (cached) verdict = JSON.parse(cached);
    } catch {
      // cache is best effort
    }
    if (!verdict) {
      try {
        const products_ = await loadByIds(organizationId, ids);
        const candidates = products_
          .map((p: any) => ({
            id: String(p.id),
            image: this.thumb(p.images?.[0]),
          }))
          .filter((c: { image: string }) => c.image);
        if (candidates.length === 0) return null;
        // The model favours what it sees first, so the order must not follow the vector ranking.
        const shuffled = [...candidates].sort((a, b) =>
          createHash('sha1')
            .update(a.id + cacheKey)
            .digest('hex')
            .localeCompare(
              createHash('sha1')
                .update(b.id + cacheKey)
                .digest('hex'),
            ),
        );
        const res = await Promise.race([
          this.aiCore.compareProductPhotos(
            organizationId,
            visionInput,
            shuffled,
            {
              model: settings.photoCheckModel || undefined,
            },
          ),
          new Promise<never>((_, reject) =>
            setTimeout(
              () => reject(new Error('photo check timed out')),
              PHOTO_CHECK_TIMEOUT_MS,
            ),
          ),
        ]);
        verdict = {
          notProduct: !res.isProductPhoto,
          scores: [...res.scores.entries()],
        };
        // The verdict is cached without the minimum score, so changing it needs no new AI call.
        await this.redis
          .set(cacheKey, JSON.stringify(verdict), PHOTO_CHECK_CACHE_SECONDS)
          .catch(() => {});
        await this.rememberPhotoScores(
          image,
          visionInput,
          settings,
          verdict,
          ids,
        );
      } catch (err: any) {
        this.logger.warn(
          `AI photo check failed, using vector order: ${err?.message || err}`,
        );
        return null;
      }
    }
    return {
      notProduct: verdict.notProduct,
      matches: verdict.notProduct
        ? []
        : applyAiVerdict(
            top,
            new Map(verdict.scores),
            settings.photoAiMinScore,
          ),
    };
  }

  private photoScoresKey(
    image: InboundCustomerImageRef,
    visionInput: string | null,
    settings: ProductDiscoverySettings,
  ) {
    return `discovery:photoscores:${settings.photoCheckModel}:${this.imageId(image, visionInput)}`;
  }

  /**
   * Every AI score a photo ever got, per product (a product the AI saw but did not rank scores 0).
   * Lets a replay with other settings reuse the AI's judgement when it already saw every candidate.
   */
  private async rememberPhotoScores(
    image: InboundCustomerImageRef,
    visionInput: string,
    settings: ProductDiscoverySettings,
    verdict: { notProduct: boolean; scores: Array<[string, number]> },
    ids: string[],
  ): Promise<void> {
    const key = this.photoScoresKey(image, visionInput, settings);
    try {
      const old = JSON.parse(
        (await this.redis.get(key)) || '{"notProduct":false,"scores":{}}',
      ) as {
        notProduct: boolean;
        scores: Record<string, number>;
      };
      const given = new Map(verdict.scores);
      for (const id of ids) old.scores[id] = given.get(id) ?? 0;
      old.notProduct = verdict.notProduct;
      await this.redis.set(key, JSON.stringify(old), PHOTO_CHECK_CACHE_SECONDS);
    } catch {
      // cache is best effort
    }
  }

  /**
   * The AI verdict for a photo and candidate list without making a call (replay): the exact
   * earlier check, else the scores of earlier checks when they cover every candidate.
   */
  async cachedPhotoVerdict(
    image: InboundCustomerImageRef,
    ids: string[],
    settings: ProductDiscoverySettings,
  ): Promise<{ notProduct: boolean; scores: Map<string, number> } | null> {
    const cacheKey = `discovery:photo2:${createHash('sha1')
      .update(
        `${this.imageId(image, null)}|${ids.join(',')}|${settings.photoCheckModel}`,
      )
      .digest('hex')}`;
    try {
      const hit = await this.redis.get(cacheKey);
      if (hit) {
        const v = JSON.parse(hit) as {
          notProduct: boolean;
          scores: Array<[string, number]>;
        };
        return { notProduct: v.notProduct, scores: new Map(v.scores) };
      }
      const all = await this.redis.get(
        this.photoScoresKey(image, null, settings),
      );
      if (!all) return null;
      const v = JSON.parse(all) as {
        notProduct: boolean;
        scores: Record<string, number>;
      };
      if (v.notProduct) return { notProduct: true, scores: new Map() };
      if (!ids.every((id) => id in v.scores)) return null;
      return {
        notProduct: false,
        scores: new Map(ids.map((id) => [id, v.scores[id]])),
      };
    } catch {
      return null;
    }
  }

  private thumb(image: unknown): string {
    const url =
      typeof image === 'string' ? image : String((image as any)?.url || '');
    if (!url) return '';
    return /[?&]w=\d+/.test(url)
      ? url
      : `${url}${url.includes('?') ? '&' : '?'}w=512`;
  }

  private async writeLog(
    input: DiscoverySearchInput,
    result: DiscoverySearchResult,
    image?: InboundCustomerImageRef,
  ): Promise<void> {
    const uuid = /^[0-9a-f-]{36}$/i;
    // A photo is kept by reference only (storage key or link); a pasted test photo (data URL) is not stored.
    const imageRef =
      image &&
      (image.storageKey || (image.url && !image.url.startsWith('data:')))
        ? {
            ...(image.storageKey ? { storageKey: image.storageKey } : {}),
            ...(image.url && !image.url.startsWith('data:')
              ? { url: image.url }
              : {}),
            ...(image.mimeType ? { mimeType: image.mimeType } : {}),
          }
        : null;
    await this.database.db.insert(productSearchLogs).values({
      organizationId: input.organizationId,
      conversationId: uuid.test(input.conversationId || '')
        ? input.conversationId
        : null,
      source: input.source || 'ai_chat',
      query: (input.query || '').slice(0, 300),
      args: {
        category: input.category || undefined,
        color: input.color || undefined,
        price: input.price || undefined,
        exclude: input.exclude?.length ? input.exclude : undefined,
        memoryHints: input.memoryHints?.length
          ? input.memoryHints.slice(0, 10)
          : undefined,
        preferred: input.preferredProductIds?.length
          ? input.preferredProductIds.slice(0, 10)
          : undefined,
      },
      intent: {
        categories: result.explain.intent.categories,
        colors: result.explain.intent.colors,
        variety: result.explain.intent.varietyName,
        words: result.explain.intent.textWords,
      },
      outcome: result.explain.outcome,
      matchMode: result.matchMode,
      resultCount: result.items.length,
      results: result.items.slice(0, 10).map((p) => ({
        id: p.id,
        name: p.name,
        price: p.basePrice,
        score: p.matchScore,
        visual: p.visualScore,
      })),
      hadPhoto: result.explain.photo.used || !!image,
      tookMs: result.explain.tookMs,
      imageRef,
      candidateIds: (result.candidateIds || []).slice(0, 40),
    });
    if (Math.random() < 0.02) {
      // Labelled searches keep their own copy (product_search_labels), so old logs can go.
      await this.database.db
        .delete(productSearchLogs)
        .where(
          and(
            eq(productSearchLogs.organizationId, input.organizationId),
            lt(
              productSearchLogs.createdAt,
              new Date(Date.now() - LOG_RETENTION_DAYS * 86_400_000),
            ),
          ),
        );
    }
  }

  async loadCatalog(organizationId: string): Promise<CachedCatalog> {
    const cached = this.catalogCache.get(organizationId);
    if (cached && Date.now() - cached.at < CATALOG_CACHE_MS) return cached;

    const [rawRows, categoryRows] = await Promise.all([
      this.database.db
        .select({
          id: products.id,
          name: products.name,
          description: products.description,
          basePrice: products.basePrice,
          unit: products.unit,
          color: sql<string | null>`${products.metadata}->>'color'`,
          categoryName: sql<
            string | null
          >`coalesce(${productCategories.name}, ${products.metadata}->>'category_name')`,
          profileText: productVarietyProfiles.description,
          tags: productVarietyProfiles.tags,
          photoCount: sql<number>`jsonb_array_length(${products.images})`,
          // Short scalar details only (searchable fields, stock): never long texts or nested data.
          fields: sql<Record<string, unknown> | null>`(
            SELECT jsonb_object_agg(k, v) FROM jsonb_each(coalesce(${products.metadata}, '{}'::jsonb)) AS m(k, v)
            WHERE jsonb_typeof(v) IN ('string', 'number', 'boolean') AND length(v::text) <= ${FIELD_VALUE_MAX + 2}
          )`,
        })
        .from(products)
        .leftJoin(
          productCategories,
          eq(productCategories.id, products.categoryId),
        )
        .leftJoin(
          productVarietyProfiles,
          and(
            eq(productVarietyProfiles.organizationId, products.organizationId),
            sql`${productVarietyProfiles.varietyKey} = ${products}.variety_key`,
          ),
        )
        .where(
          and(
            eq(products.organizationId, organizationId),
            eq(products.isActive, true),
            isNull(products.deletedAt),
          ),
        )
        .orderBy(desc(products.updatedAt))
        .limit(MAX_CATALOG_ROWS),
      this.database.db
        .select({
          name: productCategories.name,
          aliases: productCategories.aliases,
        })
        .from(productCategories)
        .where(
          and(
            eq(productCategories.organizationId, organizationId),
            isNull(productCategories.deletedAt),
          ),
        ),
    ]);

    const rows: DiscoveryCandidate[] = rawRows.map((r) => {
      const raw = r.fields || {};
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(raw)) {
        const key = k.trim().toLowerCase();
        if (
          key &&
          v !== null &&
          v !== '' &&
          !['color', 'category_name', 'description'].includes(key)
        ) {
          fields[key] = String(v as string | number | boolean).slice(0, FIELD_VALUE_MAX);
        }
      }
      return {
        id: String(r.id),
        name: r.name,
        categoryName: r.categoryName,
        basePrice: r.basePrice,
        unit: r.unit,
        color: r.color,
        description: r.description,
        profileText: r.profileText || '',
        tags: Array.isArray(r.tags) ? r.tags : [],
        hasPhoto: Number(r.photoCount) > 0,
        stockStatus: raw.stock_status ?? raw.stockStatus ?? null,
        fields,
      };
    });

    const entry: CachedCatalog = {
      at: Date.now(),
      rows,
      lexicon: buildLexicon(
        rows,
        categoryRows.map((c) => ({
          name: c.name.trim(),
          aliases: Array.isArray(c.aliases) ? c.aliases : [],
        })),
      ),
    };
    this.catalogCache.set(organizationId, entry);
    return entry;
  }

  /** Forget the cached catalog (after a fix from the health card). */
  dropCatalogCache(organizationId: string): void {
    this.catalogCache.delete(organizationId);
  }
}
