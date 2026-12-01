import { resolveUnitSettings } from '../units/length-units.util.js';
import { orgSettingsCached } from '../../../shared/utils/org-modules-gate.util.js';
import {
  BadRequestException,
  ForbiddenException,
  forwardRef,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { eq, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { organizations } from '../../../core/database/schema/organizations.js';
import type { ProductAttributeDefRow, ProductTruthValueRow } from '../../../core/database/schema/product_truth.js';
import { ProductEmbeddingService } from '../product-embedding.service.js';
import { TRUTH_CARD_PRESETS } from './truth-card-presets.js';
import { mergeTruthCardSettings, resolveTruthCardSettings } from './truth-card-settings.util.js';
import {
  applyIncoming,
  buildIndexLine,
  canConfirmTruth,
  defsForCategory,
  displayValue,
  normalizeValue,
  readFeedValue,
  searchFactLines,
  summarizeCard,
} from './truth-card-values.util.js';
import { isUuid, TruthCardRepository, type ProductLite, type TruthFilter } from './truth-card.repository.js';
import type {
  AttrDef,
  StoredFact,
  TruthActor,
  TruthCardSearchFacts,
  TruthCardSettings,
  TruthValue,
} from './truth-card.types.js';

const toDef = (r: ProductAttributeDefRow): AttrDef & { id: string; isActive: boolean; preset: string | null } => ({
  id: r.id,
  key: r.key,
  label: r.label,
  type: r.type,
  allowedValues: Array.isArray(r.allowedValues) ? r.allowedValues : [],
  synonyms: r.synonyms && typeof r.synonyms === 'object' ? r.synonyms : {},
  unit: r.unit,
  groupKey: r.groupKey,
  fill: r.fill,
  feedKey: r.feedKey,
  feedParse: r.feedParse,
  visionHint: r.visionHint,
  useAsFilter: r.useAsFilter,
  useInSearchText: r.useInSearchText,
  useInIndex: r.useInIndex,
  sortOrder: r.sortOrder,
  categoryId: r.categoryId,
  isActive: r.isActive,
  preset: r.preset,
});

export const toFact = (r: ProductTruthValueRow): StoredFact => ({
  attrKey: r.attrKey,
  value: (r.value ?? null) as TruthValue,
  standing: r.standing,
  confidence: r.confidence,
  sourceDetail: r.sourceDetail,
  aiValue: (r.aiValue ?? null) as TruthValue,
  aiConfidence: r.aiConfidence,
  suggestedValue: (r.suggestedValue ?? null) as TruthValue,
  suggestedById: r.suggestedById,
  suggestionNote: r.suggestionNote,
  reviewStatus: (r.reviewStatus as StoredFact['reviewStatus']) || 'none',
  reviewReason: r.reviewReason,
  setById: r.setById,
  confirmedById: r.confirmedById,
  confirmedAt: r.confirmedAt,
});

/** Plain words for a value's standing (MCP and logs; the web and app use their own i18n). */
export function standingText(
  f: Pick<StoredFact, 'standing' | 'confidence' | 'sourceDetail'>,
  who?: string | null,
  when?: Date | null,
): string {
  if (f.standing === 'confirmed')
    return `Confirmed by ${who || 'a person'}${when ? ` on ${when.toISOString().slice(0, 10)}` : ''}`;
  if (f.standing === 'feed') return `From the catalog feed (${f.sourceDetail || 'feed'})`;
  return `Read by AI from the photos, ${Math.round((f.confidence || 0) * 100)}% sure`;
}

export type TruthFieldView = {
  key: string;
  label: string;
  type: string;
  group: string;
  unit: string | null;
  fill: string;
  allowedValues: string[];
  editable: boolean;
  value: TruthValue;
  display: string;
  standing: string | null;
  standingText: string | null;
  confidence: number | null;
  aiValue: TruthValue;
  aiConfidence: number | null;
  suggestedValue: TruthValue;
  suggestedBy: string | null;
  suggestionNote: string | null;
  reviewStatus: string;
  reviewReason: string | null;
  setAt: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
};

/**
 * Product truth cards (D1): one structured, typed record per product with the standing of each
 * fact. Read API for other packages: getCard, compactLine, getIndex, filterProducts,
 * searchFactsFor. Edits follow the standing rules in truth-card-values.util.ts; owner / admin
 * confirm, anyone else suggests (review queue).
 */
@Injectable()
export class TruthCardService {
  private readonly logger = new Logger(TruthCardService.name);

  constructor(
    private readonly repo: TruthCardRepository,
    private readonly database: DatabaseService,
    @Optional()
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings?: ProductEmbeddingService,
  ) {}

  canConfirm(actor: TruthActor): boolean {
    return canConfirmTruth(actor.role);
  }

  private assertManage(actor: TruthActor) {
    if (!this.canConfirm(actor))
      throw new ForbiddenException('Only an owner or admin can do this.');
  }

  // ── settings ─────────────────────────────────────────────────────────

  async getSettings(organizationId: string): Promise<TruthCardSettings> {
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    return resolveTruthCardSettings((org?.settings as Record<string, unknown> | undefined)?.truthCards);
  }

  async updateSettings(
    organizationId: string,
    actor: TruthActor,
    patch: Partial<Record<keyof TruthCardSettings, unknown>>,
  ): Promise<TruthCardSettings> {
    this.assertManage(actor);
    const [org] = await this.database.db
      .select({ settings: organizations.settings })
      .from(organizations)
      .where(eq(organizations.id, organizationId))
      .limit(1);
    const saved = (org?.settings as Record<string, unknown> | undefined)?.truthCards;
    const next = mergeTruthCardSettings(saved, patch);
    await this.database.db
      .update(organizations)
      .set({
        settings: sql`COALESCE(${organizations.settings}, '{}'::jsonb) || ${JSON.stringify({ truthCards: next })}::jsonb`,
        updatedAt: new Date(),
      })
      .where(eq(organizations.id, organizationId));
    return next;
  }

  // ── attribute definitions ────────────────────────────────────────────

  async listDefs(organizationId: string, includeInactive = false) {
    return (await this.repo.listDefs(organizationId, { includeInactive })).map(toDef);
  }

  presets() {
    return Object.entries(TRUTH_CARD_PRESETS).map(([id, p]) => ({
      id,
      label: p.label,
      attributes: p.defs.map((d) => ({ key: d.key, label: d.label, type: d.type, fill: d.fill })),
    }));
  }

  /** Adds a preset's attributes the org does not have yet (kept as is when present). */
  async installPreset(organizationId: string, actor: TruthActor, presetId: string) {
    this.assertManage(actor);
    const preset = TRUTH_CARD_PRESETS[presetId];
    if (!preset) throw new BadRequestException('Unknown attribute preset');
    const categories = (await this.repo.categoryNames(organizationId)).map((n) => n.toLowerCase().trim()).filter(Boolean);
    const rows = preset.defs.map((d) => ({
      categoryId: null,
      key: d.key,
      label: d.label,
      type: d.type,
      // "Family" lists the org's own categories.
      allowedValues: d.key === 'family' && !d.allowedValues.length ? [...new Set(categories)] : d.allowedValues,
      synonyms: d.synonyms,
      unit: d.unit ?? null,
      groupKey: d.groupKey,
      fill: d.fill,
      feedKey: d.feedKey ?? null,
      feedParse: d.feedParse ?? null,
      visionHint: d.visionHint ?? null,
      useAsFilter: d.useAsFilter,
      useInSearchText: d.useInSearchText,
      useInIndex: d.useInIndex,
      sortOrder: d.sortOrder,
      isActive: true,
      preset: presetId,
    }));
    const added = await this.repo.insertDefsIfMissing(organizationId, rows);
    return { added, total: rows.length, attributes: await this.listDefs(organizationId) };
  }

  /** Change one attribute (label, allowed values, other spellings, switches, photo hint). */
  async updateDef(
    organizationId: string,
    actor: TruthActor,
    id: string,
    patch: {
      label?: string;
      allowedValues?: string[];
      synonyms?: Record<string, string>;
      unit?: string | null;
      visionHint?: string | null;
      useAsFilter?: boolean;
      useInSearchText?: boolean;
      useInIndex?: boolean;
      isActive?: boolean;
      sortOrder?: number;
    },
  ) {
    this.assertManage(actor);
    if (!isUuid(id)) throw new BadRequestException('Unknown attribute');
    const clean: Record<string, unknown> = {};
    if (typeof patch.label === 'string' && patch.label.trim()) clean.label = patch.label.trim().slice(0, 120);
    if (Array.isArray(patch.allowedValues))
      clean.allowedValues = [...new Set(patch.allowedValues.filter((v) => typeof v === 'string').map((v) => v.toLowerCase().replace(/\s+/g, ' ').trim()).filter(Boolean))].slice(0, 80);
    if (patch.synonyms && typeof patch.synonyms === 'object') {
      const syn: Record<string, string> = {};
      for (const [k, v] of Object.entries(patch.synonyms))
        if (typeof v === 'string' && k.trim() && v.trim()) syn[k.toLowerCase().trim()] = v.toLowerCase().trim();
      clean.synonyms = syn;
    }
    if (patch.unit !== undefined) clean.unit = patch.unit ? String(patch.unit).slice(0, 20) : null;
    if (patch.visionHint !== undefined) clean.visionHint = patch.visionHint ? String(patch.visionHint).slice(0, 600) : null;
    for (const k of ['useAsFilter', 'useInSearchText', 'useInIndex', 'isActive'] as const)
      if (typeof patch[k] === 'boolean') clean[k] = patch[k];
    if (typeof patch.sortOrder === 'number' && Number.isFinite(patch.sortOrder)) clean.sortOrder = Math.round(patch.sortOrder);
    const row = await this.repo.updateDef(organizationId, id, clean as any);
    if (!row) throw new NotFoundException('Unknown attribute');
    return toDef(row);
  }

  // ── reading a card ───────────────────────────────────────────────────

  private async context(organizationId: string, productIds: string[]) {
    const [defsAll, products, values, settings] = await Promise.all([
      this.listDefs(organizationId),
      this.repo.loadProducts(organizationId, { ids: productIds, activeOnly: false }),
      this.repo.getValues(organizationId, productIds),
      this.getSettings(organizationId),
    ]);
    const facts = new Map<string, Map<string, StoredFact>>();
    for (const v of values) {
      const m = facts.get(v.productId) ?? new Map<string, StoredFact>();
      m.set(v.attrKey, toFact(v));
      facts.set(v.productId, m);
    }
    return { defsAll, products, facts, settings, rawValues: values };
  }

  /** The full card of one product: every attribute, its value, standing and review state. */
  async getCard(organizationId: string, productId: string, actor?: TruthActor) {
    if (!isUuid(productId)) throw new NotFoundException('Product not found');
    const { defsAll, products, facts, settings, rawValues } = await this.context(organizationId, [productId]);
    const product = products[0];
    if (!product) throw new NotFoundException('Product not found');
    const defs = defsForCategory(defsAll, product.categoryId);
    const pf = facts.get(productId) ?? new Map<string, StoredFact>();
    const raw = new Map(rawValues.map((v) => [v.attrKey, v]));
    const names = await this.repo.userNames(
      organizationId,
      rawValues.flatMap((v) => [v.confirmedById, v.suggestedById, v.setById].filter(Boolean) as string[]),
    );
    const [card] = await this.repo.getCards(organizationId, [productId]);
    const fields: TruthFieldView[] = defs.map((def) => {
      const f = pf.get(def.key);
      const r = raw.get(def.key);
      const confirmedBy = f?.confirmedById ? names.get(f.confirmedById) ?? null : null;
      return {
        key: def.key,
        label: def.label,
        type: def.type,
        group: def.groupKey,
        unit: def.unit ?? null,
        fill: def.fill,
        allowedValues: def.allowedValues,
        // Feed facts are changed on the product (or in the feed), not on the card.
        editable: def.fill !== 'feed',
        value: f?.value ?? null,
        display: f ? displayValue(def, f.value) : '',
        standing: f && f.value !== null ? f.standing : null,
        standingText: f && f.value !== null ? standingText(f, confirmedBy, f.confirmedAt ?? null) : null,
        confidence: f && f.value !== null ? f.confidence : null,
        aiValue: f?.aiValue ?? null,
        aiConfidence: f?.aiConfidence ?? null,
        suggestedValue: f?.suggestedValue ?? null,
        suggestedBy: f?.suggestedById ? names.get(f.suggestedById) ?? null : null,
        suggestionNote: f?.suggestionNote ?? null,
        reviewStatus: f?.reviewStatus ?? 'none',
        reviewReason: f?.reviewReason ?? null,
        setAt: r?.setAt ? new Date(r.setAt).toISOString() : null,
        confirmedBy,
        confirmedAt: f?.confirmedAt ? new Date(f.confirmedAt).toISOString() : null,
      };
    });
    return {
      product: { id: product.id, name: product.name, categoryName: product.categoryName, images: product.images.slice(0, 12) },
      status: card?.status ?? 'empty',
      indexLine: card?.indexLine ?? null,
      photoKinds: card?.photoKinds ?? [],
      visionReadAt: card?.visionReadAt ?? null,
      visionModel: card?.visionModel ?? null,
      lastError: card?.lastError ?? null,
      hasDefinitions: defs.length > 0,
      fields,
      canConfirm: actor ? this.canConfirm(actor) : false,
      reviewBelow: settings.reviewBelow,
    };
  }

  /** One line for the catalog index (name, family, colour, pattern, price, stock); null = no card yet. */
  async compactLine(organizationId: string, productId: string): Promise<string | null> {
    const [card] = await this.repo.getCards(organizationId, [productId]);
    return card?.indexLine ?? null;
  }

  /** Index lines of every active lot with a card (D3 keeps this in the cached prompt). */
  async getIndex(organizationId: string) {
    const rows = await this.repo.indexLines(organizationId);
    return { count: rows.length, lines: rows.filter((r) => r.indexLine).map((r) => ({ productId: r.productId, line: r.indexLine as string, status: r.status })) };
  }

  /** Hard filters in SQL (stone type, colour family, budget, stock, thickness…). */
  filterProducts(organizationId: string, filter: TruthFilter) {
    return this.repo.filterProducts(organizationId, filter);
  }

  /**
   * Facts for the product's text vector (buildProductSearchText), or null when the org has truth
   * cards switched off for search, or the product has no usable facts. The embedding service
   * passes this as the 5th argument; null keeps the old text.
   */
  async searchFactsFor(organizationId: string, productId: string): Promise<TruthCardSearchFacts | null> {
    if (!isUuid(organizationId) || !isUuid(productId)) return null;
    const settings = await this.getSettings(organizationId);
    if (!settings.useInSearchText) return null;
    const { defsAll, products, facts } = await this.context(organizationId, [productId]);
    const product = products[0];
    const pf = facts.get(productId);
    if (!product || !pf?.size) return null;
    const lines = searchFactLines(defsForCategory(defsAll, product.categoryId), pf, settings.reviewBelow);
    return lines.length ? { lines } : null;
  }

  async overview(organizationId: string, actor: TruthActor) {
    const [settings, counts, defs, jobs] = await Promise.all([
      this.getSettings(organizationId),
      this.repo.cardCounts(organizationId),
      this.listDefs(organizationId, true),
      this.repo.listJobs(organizationId, 5),
    ]);
    return { settings, counts, attributes: defs, presets: this.presets(), jobs, canManage: this.canConfirm(actor) };
  }

  // ── writing ──────────────────────────────────────────────────────────

  /** Re-derive the card summary + index line after facts changed; re-embed the text when it changed. */
  async recompute(organizationId: string, product: ProductLite, facts?: Map<string, StoredFact>, extra: Record<string, unknown> = {}) {
    const settings = await this.getSettings(organizationId);
    const defs = defsForCategory(await this.listDefs(organizationId), product.categoryId);
    const pf = facts ?? (await this.context(organizationId, [product.id])).facts.get(product.id) ?? new Map();
    const summary = summarizeCard(defs, pf, settings.reviewBelow);
    const indexLine = buildIndexLine(product.name, defs, pf, summary, {
      reviewBelow: settings.reviewBelow,
      currency: product.currency ?? 'INR',
      unit: product.unit,
    });
    const [before] = await this.repo.getCards(organizationId, [product.id]);
    const searchBefore = before ? JSON.stringify(before.facets) + before.indexLine : '';
    await this.repo.upsertCard(organizationId, product.id, {
      status: summary.status,
      facets: summary.facets,
      measures: summary.measures,
      priceAmount: summary.priceAmount === null ? null : String(summary.priceAmount),
      priceOnRequest: summary.priceOnRequest,
      inStock: summary.inStock,
      stockQty: summary.stockQty === null ? null : String(summary.stockQty),
      indexLine,
      ...extra,
    });
    if (settings.useInSearchText && this.embeddings && searchBefore !== JSON.stringify(summary.facets) + indexLine) {
      // The text vector is built from the card now: ask for a rebuild (D0's queue).
      await this.embeddings.enqueueTextReembed(organizationId, product.id).catch((e) =>
        this.logger.warn(`truth card re-embed not queued for ${product.id}: ${(e as Error).message}`),
      );
    }
    return { summary, indexLine };
  }

  /** Map the product's feed fields (products.metadata) onto the card. Free; no AI. */
  async fillFromFeed(organizationId: string, productId: string) {
    const { defsAll, products, facts, settings } = await this.context(organizationId, [productId]);
    const product = products[0];
    if (!product) throw new NotFoundException('Product not found');
    return this.fillFromFeedLoaded(organizationId, product, defsAll, facts.get(productId) ?? new Map(), settings);
  }

  async fillFromFeedLoaded(
    organizationId: string,
    product: ProductLite,
    defsAll: AttrDef[],
    pf: Map<string, StoredFact>,
    settings: TruthCardSettings,
    opts: { save?: boolean } = {},
  ) {
    const defs = defsForCategory(defsAll, product.categoryId).filter((d) => d.fill === 'feed' || d.fill === 'feed_vision');
    const changed: StoredFact[] = [];
    let unreadable = 0;
    // F4: a bare "2" / "18" takes the unit the business set; none set → not read (no guess).
    const lengthRule = resolveUnitSettings(
      ((await orgSettingsCached(this.database.db, organizationId)) as Record<string, any> | null)?.productFields?.units,
    ).thickness;
    for (const def of defs) {
      const raw = def.feedKey ? product.metadata[def.feedKey] : undefined;
      const value = readFeedValue(def, product.metadata, { basePrice: product.basePrice }, lengthRule);
      if (value === null && raw !== null && raw !== undefined && raw !== '' && def.feedParse !== 'price_hidden') unreadable++;
      const next = applyIncoming(pf.get(def.key) ?? null, def.key, { kind: 'feed', value, sourceDetail: def.feedKey || 'feed' }, settings);
      if (next) {
        pf.set(def.key, next);
        changed.push(next);
      }
    }
    if (opts.save !== false) {
      await this.repo.saveFacts(organizationId, product.id, changed);
      await this.recompute(organizationId, product, pf, { feedFilledAt: new Date() });
    }
    return { changed: changed.length, changedFacts: changed, unreadable, facts: pf };
  }

  private async loadOne(organizationId: string, productId: string) {
    if (!isUuid(productId)) throw new NotFoundException('Product not found');
    const ctx = await this.context(organizationId, [productId]);
    const product = ctx.products[0];
    if (!product) throw new NotFoundException('Product not found');
    const defs = defsForCategory(ctx.defsAll, product.categoryId);
    return { ...ctx, product, defs, pf: ctx.facts.get(productId) ?? new Map<string, StoredFact>() };
  }

  /**
   * A person sets a value. Owner / admin: confirmed at once. Anyone else: a suggestion that waits
   * in the review queue (the card keeps its value).
   */
  async setValue(
    organizationId: string,
    actor: TruthActor,
    productId: string,
    key: string,
    rawValue: unknown,
    note?: string | null,
  ) {
    const { product, defs, pf, settings } = await this.loadOne(organizationId, productId);
    const def = defs.find((d) => d.key === key);
    if (!def) throw new BadRequestException('Unknown attribute');
    const value = rawValue === null || rawValue === '' ? null : normalizeValue(def, rawValue);
    if (value === null && rawValue !== null && rawValue !== '')
      throw new BadRequestException('That value is not in the allowed list for this attribute');
    const next = applyIncoming(
      pf.get(key) ?? null,
      key,
      { kind: 'person', value, userId: actor.userId, canConfirm: this.canConfirm(actor), note: note ? String(note).slice(0, 300) : null, via: actor.via },
      settings,
    );
    if (next) {
      pf.set(key, next);
      await this.repo.saveFacts(organizationId, productId, [next]);
      await this.recompute(organizationId, product, pf);
    }
    return { confirmed: this.canConfirm(actor), suggested: !this.canConfirm(actor), card: await this.getCard(organizationId, productId, actor) };
  }

  /**
   * Confirm values as they are (owner / admin). `useSuggestion` takes the pending suggestion
   * (staff or a conflicting feed / photo value) instead of the current value.
   */
  async confirm(
    organizationId: string,
    actor: TruthActor,
    items: Array<{ productId: string; key: string; useSuggestion?: boolean }>,
  ) {
    this.assertManage(actor);
    if (!Array.isArray(items) || !items.length) throw new BadRequestException('Nothing to confirm');
    if (items.length > 500) throw new BadRequestException('At most 500 values at a time');
    const byProduct = new Map<string, typeof items>();
    for (const it of items) {
      if (!isUuid(it?.productId) || typeof it?.key !== 'string') continue;
      byProduct.set(it.productId, [...(byProduct.get(it.productId) ?? []), it]);
    }
    let confirmed = 0;
    for (const [productId, list] of byProduct) {
      const { product, defs, pf, settings } = await this.loadOne(organizationId, productId).catch(() => ({}) as any);
      if (!product) continue;
      const changed: StoredFact[] = [];
      for (const it of list) {
        const def = defs.find((d: AttrDef) => d.key === it.key);
        const cur = pf.get(it.key);
        if (!def || !cur) continue;
        const value = it.useSuggestion && cur.suggestedValue !== null && cur.suggestedValue !== undefined ? cur.suggestedValue : cur.value;
        if (value === null || value === undefined) continue;
        const next = applyIncoming(cur, it.key, { kind: 'person', value, userId: actor.userId, canConfirm: true, via: actor.via }, settings);
        if (next) {
          pf.set(it.key, next);
          changed.push(next);
        }
      }
      if (changed.length) {
        await this.repo.saveFacts(organizationId, productId, changed);
        await this.recompute(organizationId, product, pf);
        confirmed += changed.length;
      }
    }
    return { confirmed };
  }

  /** Close a review without changing the value; the dismissed suggestion is not raised again. */
  async dismissReview(organizationId: string, actor: TruthActor, productId: string, key: string) {
    this.assertManage(actor);
    const { product, pf } = await this.loadOne(organizationId, productId);
    const cur = pf.get(key);
    if (!cur || cur.reviewStatus !== 'pending') return { dismissed: false };
    const next: StoredFact = { ...cur, reviewStatus: 'resolved' };
    // A low-confidence AI value the person did not confirm: keep it out of search and filters.
    if (cur.reviewReason === 'low_confidence' && cur.standing === 'ai') next.confidence = Math.min(cur.confidence, 0.3);
    pf.set(key, next);
    await this.repo.saveFacts(organizationId, productId, [next]);
    await this.recompute(organizationId, product, pf);
    return { dismissed: true };
  }

  /**
   * Bulk confirm from the review queue: every pending value (optionally of some products / keys)
   * whose AI confidence is at least `minConfidence`. Staff suggestions and conflicts are skipped:
   * those need a look one by one.
   */
  async bulkConfirm(
    organizationId: string,
    actor: TruthActor,
    opts: { productIds?: string[]; keys?: string[]; minConfidence?: number; limit?: number } = {},
  ) {
    this.assertManage(actor);
    const min = typeof opts.minConfidence === 'number' ? Math.max(0, Math.min(1, opts.minConfidence)) : 0;
    const { rows } = await this.repo.reviewQueue(organizationId, { limit: Math.min(500, opts.limit ?? 500), offset: 0 });
    const items = rows
      .filter((r) => r.reviewReason === 'low_confidence')
      .filter((r) => (opts.productIds?.length ? opts.productIds.includes(r.productId) : true))
      .filter((r) => (opts.keys?.length ? opts.keys.includes(r.attrKey) : true))
      .filter((r) => (r.confidence ?? 0) >= min)
      .map((r) => ({ productId: r.productId, key: r.attrKey }));
    if (!items.length) return { confirmed: 0 };
    return this.confirm(organizationId, actor, items);
  }

  async reviewQueue(
    organizationId: string,
    opts: { limit?: number; offset?: number; reason?: string; key?: string; productId?: string } = {},
  ) {
    const limit = Math.min(200, Math.max(1, opts.limit ?? 50));
    const offset = Math.max(0, opts.offset ?? 0);
    const reason = ['low_confidence', 'conflict', 'staff_suggestion'].includes(String(opts.reason)) ? opts.reason : undefined;
    const { total, rows } = await this.repo.reviewQueue(organizationId, {
      limit,
      offset,
      reason,
      attrKey: opts.key,
      productId: isUuid(opts.productId) ? opts.productId : undefined,
    });
    const defs = await this.listDefs(organizationId);
    const label = (k: string) => defs.find((d) => d.key === k)?.label ?? k;
    const def = (k: string) => defs.find((d) => d.key === k);
    return {
      total,
      limit,
      offset,
      items: rows.map((r) => {
        const d = def(r.attrKey);
        const fmt = (v: unknown) => (d ? displayValue(d, (v ?? null) as TruthValue) : (typeof v === 'string' ? v : JSON.stringify(v ?? '')));
        return {
          productId: r.productId,
          productName: r.productName,
          productImage: r.productImage,
          key: r.attrKey,
          label: label(r.attrKey),
          allowedValues: d?.allowedValues ?? [],
          type: d?.type ?? 'text',
          value: r.value,
          display: fmt(r.value),
          standing: r.standing,
          confidence: r.confidence,
          aiValue: r.aiValue,
          aiConfidence: r.aiConfidence,
          suggestedValue: r.suggestedValue,
          suggestedDisplay: r.suggestedValue === null || r.suggestedValue === undefined ? null : fmt(r.suggestedValue),
          suggestedBy: r.suggestedByName,
          suggestionNote: r.suggestionNote,
          reason: r.reviewReason,
          updatedAt: r.updatedAt,
        };
      }),
    };
  }
}
