import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { AiCoreService } from '../../ai/services/ai-core.service.js';
import { providerApiKey } from '../../ai/utils/ai-service-routing.util.js';
import { BuyerMindService } from '../../memory/customer-file/buyer-mind.service.js';
import {
  CatalogKnowledgeLookupService,
  type CatalogKnowledgeLookupResult,
} from '../catalog-knowledge/catalog-knowledge-lookup.service.js';
import { resolveProductDiscoverySettings } from '../discovery/product-discovery-settings.util.js';
import { ProductEmbeddingService } from '../product-embedding.service.js';
import { ProductsService } from '../products.service.js';
import type { AttrDef } from '../truth-card/truth-card.types.js';
import type { DiscoveryV2Engine } from './discovery-v2.port.js';
import {
  mergeDiscoveryV2Settings,
  resolveDiscoveryV2Settings,
  type DiscoveryV2Settings,
} from './discovery-v2-settings.util.js';
import {
  DiscoveryV2Repository,
  isUuid,
  type LotFilterOptions,
} from './discovery-v2.repository.js';
import type {
  AnswerType,
  Candidate,
  DiscoveryV2Input,
  DiscoveryV2Result,
  LotRow,
  LotVerdict,
  PhotoDiscoveryInput,
  Relaxation,
  Requirement,
  Reranker,
  RerankerId,
  ResultLot,
} from './discovery-v2.types.js';
import {
  candidateScore,
  chooseRelaxations,
  decideAnswer,
  evaluateLot,
  honestOrder,
  nameHasTerm,
  pickLots,
  relaxationQuestion,
} from './lot-match.util.js';
import {
  buildRequirement,
  type RequirementCatalog,
} from './requirement.util.js';
import {
  ClaudeReranker,
  GEMINI_DECISION_MODEL,
  GeminiDecisionReranker,
  lotLine,
  RulesReranker,
} from './rerankers.js';

const NAME_LEVEL: Record<string, number> = {
  exact: 1,
  normalised: 0.9,
  sound: 0.75,
};
const RERANK_OP = 'discovery_v2_rerank';

const toDef = (r: any): AttrDef => ({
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
  useAsFilter: !!r.useAsFilter,
  useInSearchText: !!r.useInSearchText,
  useInIndex: !!r.useInIndex,
  sortOrder: r.sortOrder ?? 0,
  categoryId: r.categoryId ?? null,
});

/**
 * Discovery engine v2 (chat brain v3, package D3) for text requests. Behind a per-org setting; the
 * old engine stays the default and the fallback.
 *
 *  1. Requirement from the search arguments, the chat and the buyer-mind state.
 *  2. Stock check first: catalog knowledge (D2) — a known not-stocked name returns "not stocked" with
 *     the owner's honest sentence parts and any approved substitute, never a silent closest list.
 *  3. Hard filters in SQL on the truth-card columns. Nothing passes → which must-have blocks and the
 *     two cheapest relaxations as a question. Never relaxed silently.
 *  4. Candidates inside the filtered set: names / aliases (sound-alike), meaning search, photo
 *     similarity from D4.
 *  5. Rerank ≤ 20 with a verdict per lot (Gemini decision, Claude or rules); low confidence across
 *     the board = nothing fits.
 *  6. Result contract for the reply model: answer type, a handful of lots with full attributes,
 *     price, stock and their own photos.
 */
import { DiscoveryMediaService } from './media/discovery-media.service.js';
import { toPhotoDiscoveryInput } from './media/contracts.js';

@Injectable()
export class DiscoveryV2Service implements DiscoveryV2Engine {
  private readonly logger = new Logger(DiscoveryV2Service.name);

  constructor(
    private readonly repo: DiscoveryV2Repository,
    private readonly knowledge: CatalogKnowledgeLookupService,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Tests and the eval runner: replace a reranker (e.g. with a recorded or fake one). */
  private overrides: { reranker?: Partial<Record<RerankerId, Reranker>> } = {};
  setRerankerOverride(id: RerankerId, r: Reranker | null) {
    const next = { ...(this.overrides.reranker || {}) };
    if (r) next[id] = r;
    else delete next[id];
    this.overrides = { reranker: next };
  }

  private lazy<T>(cls: abstract new (...args: any[]) => T): T | null {
    try {
      return this.moduleRef.get(cls as any, { strict: false });
    } catch {
      return null;
    }
  }

  // ── settings ─────────────────────────────────────────────────────────

  async getSettings(organizationId: string): Promise<DiscoveryV2Settings> {
    return resolveDiscoveryV2Settings(
      (await this.repo.orgSettings(organizationId)).discoveryV2,
    );
  }

  async updateSettings(
    organizationId: string,
    patch: Partial<Record<keyof DiscoveryV2Settings, unknown>>,
  ) {
    const saved = (await this.repo.orgSettings(organizationId)).discoveryV2;
    const next = mergeDiscoveryV2Settings(saved, patch);
    await this.repo.saveSettings(organizationId, next);
    return next;
  }

  async isEnabled(organizationId: string): Promise<boolean> {
    if (!isUuid(organizationId)) return false;
    return (await this.getSettings(organizationId)).enabled;
  }

  /**
   * D4's photo / voice / video steps are on for this org (engine v2 on and
   * settings.discoveryMedia.enabled): photos are read by D4, so the search tool may send a photo
   * with no words to engine v2 as well.
   */
  async photosByMedia(organizationId: string): Promise<boolean> {
    if (!isUuid(organizationId)) return false;
    const media = this.lazy(DiscoveryMediaService);
    if (!media) return false;
    const s = await media.getSettings(organizationId).catch(() => null);
    return !!s && s.engineV2On && s.settings.enabled;
  }

  /** The D4 photo result for this turn's first customer photo, or null when D4 is off / not loaded. */
  async photoFromMedia(
    input: DiscoveryV2Input,
  ): Promise<PhotoDiscoveryInput | null> {
    const media = this.lazy(DiscoveryMediaService);
    const image = input.customerImages?.[0];
    if (!media || !image) return null;
    try {
      const r = await media.analyzeMessageMedia({
        organizationId: input.organizationId,
        images: [{ url: image.url, storageKey: image.storageKey, mimeType: image.mimeType }],
        source: input.source,
      });
      return r.used && r.photo ? toPhotoDiscoveryInput(r.photo) : null;
    } catch {
      return null;
    }
  }

  async routing(organizationId: string) {
    if (!isUuid(organizationId)) return { useV2: false, fallBack: true };
    const s = await this.getSettings(organizationId);
    return { useV2: s.enabled, fallBack: s.fallBackToOldEngine };
  }

  // ── rerankers ────────────────────────────────────────────────────────

  reranker(id: RerankerId, settings: DiscoveryV2Settings): Reranker {
    const o = this.overrides.reranker?.[id];
    if (o) return o;
    const ai = this.lazy(AiCoreService);
    if (id === 'gemini_decision' && ai)
      return new GeminiDecisionReranker({
        apiKey: async (org) => {
          const s = await ai.getSettings(org);
          // The Gemini key the org's calls use (own key, or the platform key merged into its settings).
          const any = s as any;
          return (
            providerApiKey(any, 'gemini') ||
            (String(any?.provider || '').toLowerCase() === 'gemini'
              ? any?.apiKey || null
              : null)
          );
        },
        logUsage: async (org, u) => {
          await ai.logMediaUsage(org, {
            operationType: RERANK_OP,
            vendor: 'gemini',
            model: GEMINI_DECISION_MODEL,
            costUsd: u.costUsd,
            latencyMs: u.latencyMs,
            metadata: { inputTokens: u.inputTokens },
          });
        },
      });
    if (id === 'claude' && ai)
      return new ClaudeReranker({
        model: settings.claudeModel,
        call: async (org, body) => {
          const r = await ai.callClaudeMessages(org, RERANK_OP, body, {
            timeoutMs: 30_000,
          });
          return { data: r.data, usage: r.usage };
        },
      });
    return new RulesReranker();
  }

  // ── the search ───────────────────────────────────────────────────────

  private async catalog(organizationId: string): Promise<RequirementCatalog> {
    const [defRows, names] = await Promise.all([
      this.repo.attributeDefs(organizationId),
      this.repo.catalogNames(organizationId),
    ]);
    return {
      defs: (defRows as any[]).map(toDef),
      categories: names.categories,
      varieties: names.varieties,
    };
  }

  private async chat(input: DiscoveryV2Input) {
    if (input.conversation)
      return { lines: input.conversation, leadId: null as string | null };
    if (!input.conversationId)
      return { lines: [], leadId: null as string | null };
    return this.repo.chatLines(input.organizationId, input.conversationId);
  }

  private async guesses(
    organizationId: string,
    leadId: string | null,
    memoryHints: string[],
  ) {
    const out: Array<{
      text: string;
      standing?: 'stated' | 'inferred' | 'confirmed';
    }> = memoryHints
      .filter(Boolean)
      .map((t) => ({ text: t, standing: 'inferred' }));
    if (!leadId) return out;
    const bm = this.lazy(BuyerMindService);
    if (!bm) return out;
    try {
      const row = await bm.get(organizationId, leadId);
      for (const f of ['need', 'taste', 'budgetSignal'] as const) {
        const v = row.state.fields[f];
        if (v?.value) out.push({ text: v.value, standing: v.standing });
      }
    } catch (e: any) {
      this.logger.warn(`buyer mind read failed: ${e?.message || e}`);
    }
    return out;
  }

  async search(input: DiscoveryV2Input): Promise<DiscoveryV2Result> {
    const t0 = Date.now();
    const timings: Record<string, number> = {};
    const lap = (k: string, from: number) => (timings[k] = Date.now() - from);
    const org = input.organizationId;
    if (!isUuid(org)) throw new Error('organizationId must be a uuid');
    const [settings, orgSettings, cat, chat] = await Promise.all([
      this.getSettings(org),
      this.repo.orgSettings(org),
      this.catalog(org),
      this.chat(input),
    ]);
    const oldSettings = resolveProductDiscoverySettings(
      orgSettings.productDiscovery,
    );
    lap('load', t0);

    // Split the chat: customer lines after the last business line are the current request.
    const lines = chat.lines;
    const lastBiz = lines.map((l) => l.who).lastIndexOf('business');
    const latest = lines
      .slice(lastBiz + 1)
      .filter((l) => l.who === 'customer')
      .map((l) => l.text)
      .slice(-4);
    const earlier = lines
      .slice(0, lastBiz + 1)
      .filter((l) => l.who === 'customer')
      .map((l) => l.text)
      .slice(-10);

    // 2. Stock check first (D2), on the request's own words.
    const tK = Date.now();
    const phrase = [input.query, ...latest].filter(Boolean).join(' . ');
    let knowledge: CatalogKnowledgeLookupResult = {
      phrase,
      kind: 'none',
      notStocked: [],
      aliases: [],
      preview: null,
      includesDrafts: false,
    };
    try {
      knowledge = await this.knowledge.lookup(org, phrase);
    } catch (e: any) {
      this.logger.warn(`catalog knowledge lookup failed: ${e?.message || e}`);
    }
    lap('stockCheck', tK);

    const guesses = await this.guesses(
      org,
      chat.leadId,
      input.memoryHints || [],
    );
    const tP = Date.now();
    const photo =
      input.photo ??
      (input.customerImages?.length
        ? ((await this.photoFromMedia(input)) ??
          (await this.photoFromOldMatcher(input)))
        : null);
    if (input.customerImages?.length) lap('photo', tP);
    const photoUsable = photo && photo.kind !== 'not_product' ? photo : null;
    const requirement = buildRequirement(cat, {
      args: {
        query: input.query,
        category: input.category,
        color: input.color,
        price: input.price,
        exclude: input.exclude,
      },
      latest,
      earlier,
      guesses,
      photoAttributes: photoUsable?.attributes ?? null,
      aliasNames: knowledge.aliases.map((a) => ({
        text: a.matchedText,
        productIds: a.means.productIds.length
          ? a.means.productIds
          : cat.varieties.find((v) => v.key === a.means.varietyKey)
              ?.productIds || [],
        varietyKey: a.means.varietyKey,
        categoryId: a.means.categoryId,
        label: a.means.label,
      })),
    });
    // A name constraint covers every lot of the named varieties.
    for (const c of requirement.constraints)
      if (c.kind === 'name')
        c.productIds = [
          ...new Set([
            ...c.productIds,
            ...cat.varieties
              .filter((v) => c.varietyKeys.includes(v.key))
              .flatMap((v) => v.productIds),
          ]),
        ];

    const trace: DiscoveryV2Result['trace'] = {
      requirement,
      stockCheck: {
        kind: knowledge.kind,
        names: [
          ...knowledge.notStocked.map((n) => n.name),
          ...knowledge.aliases.map((a) => a.alias),
        ],
      },
      filters: [],
      filteredCount: 0,
      candidates: [],
      verdicts: [],
      reranker: null,
      timingsMs: timings,
      costUsd: 0,
    };
    const named = requirement.constraints.some((c) => c.kind === 'name');

    // Not stocked: honest answer, never a closest list — unless the same words also name a product we have.
    // A photo that is not a product, with no words of its own: nothing to search.
    if (
      photo?.kind === 'not_product' &&
      !String(input.query || '').trim() &&
      !named
    ) {
      trace.timingsMs.total = Date.now() - t0;
      return this.result('nothing_fits', requirement, [], trace, {
        blockedBy: ['The customer photo does not show a product'],
      });
    }
    // A matched photo with no search words: the photo is the request, not names in older chat lines.
    const photoIsRequest =
      !!photoUsable?.productScores.length && !String(input.query || '').trim();
    if (knowledge.kind === 'not_stocked' && !named && !photoIsRequest) {
      const substituteIds = [
        ...new Set(
          knowledge.notStocked.flatMap(
            (n) => n.parts.substitute?.products.map((p) => p.id) || [],
          ),
        ),
      ];
      const lots = await this.resultLots(
        org,
        substituteIds.map((id) => ({
          productId: id,
          verdict: 'substitute' as const,
          difference:
            knowledge.notStocked.find((n) =>
              n.parts.substitute?.products.some((p) => p.id === id),
            )?.parts.substitute?.difference ?? null,
          confidence: 1,
          promoted: false,
        })),
        cat,
        settings,
      );
      trace.timingsMs.total = Date.now() - t0;
      return this.result('not_stocked', requirement, lots, trace, {
        notStocked: knowledge.notStocked.map((n) => ({
          name: n.name,
          parts: n.parts,
        })),
      });
    }

    // 3. Hard filters in SQL.
    const tF = Date.now();
    const musts = requirement.constraints.filter((c) => c.level === 'must');
    const budget = musts.some(
      (c) => c.kind === 'price' && (c.max !== undefined || c.min !== undefined),
    );
    const hidden = new Set(
      oldSettings.hiddenCategories.map((n) => n.toLowerCase()),
    );
    const hideRules = oldSettings.pinRules.filter(
      (r) =>
        r.action === 'hide' &&
        (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()) &&
        nameHasTerm(requirement.askedFor, r.term),
    );
    const opts: LotFilterOptions = {
      inStockOnly: settings.inStockOnly,
      priceOnRequestWithBudget: settings.priceOnRequestWithBudget,
      allowUnknown: settings.unrecordedAttributes === 'show_as_unrecorded',
      hiddenCategoryIds: cat.categories
        .filter((c) => hidden.has(c.name.toLowerCase()))
        .map((c) => c.id),
    };
    trace.filters = [
      ...requirement.summary.filter(
        (_s, i) => requirement.constraints[i].level === 'must',
      ),
      settings.inStockOnly ? 'In stock (or no stock information)' : '',
      budget && !settings.priceOnRequestWithBudget
        ? 'Price on request left out (a budget was stated)'
        : '',
      opts.allowUnknown
        ? 'Lots without a value for a must-have kept as "not recorded"'
        : 'Lots without a value for a must-have left out',
      ...(opts.hiddenCategoryIds.length ? ['Hidden categories left out'] : []),
    ].filter(Boolean);
    let lots: LotRow[] = await this.repo.loadLots(org, musts, opts);
    const hiddenIds = new Set(hideRules.map((r) => r.productId));
    lots = lots.filter((l) => !hiddenIds.has(l.productId));
    // A photo request: only the lots the photo matched are candidates (unless a product was named).
    const photoOnly =
      !!photo &&
      !named &&
      requirement.constraints.every((c) => c.level === 'nice');
    if (photoUsable?.productScores.length && !named) {
      const seen = new Set(photoUsable.productScores.map((p) => p.productId));
      lots = lots.filter((l) => seen.has(l.productId));
    } else if (photoOnly) lots = [];
    trace.filteredCount = lots.length;
    if (photo)
      trace.filters.push(
        `Customer photo: ${photo.kind === 'not_product' ? 'not a product photo' : `${photo.productScores.length} lot(s) matched`}`,
      );
    lap('filter', tF);

    if (!lots.length) {
      const relaxations = await this.relaxations(org, requirement, opts);
      trace.timingsMs.total = Date.now() - t0;
      return this.result('nothing_fits', requirement, [], trace, {
        blockedBy: musts
          .filter((c) => c.kind !== 'exclude')
          .map((c) => requirement.summary[requirement.constraints.indexOf(c)]),
        relaxations,
      });
    }

    // 4. Candidates inside the filtered set.
    const tC = Date.now();
    const meaning = new Map<string, number>();
    if (requirement.searchText && !named) {
      const emb = this.lazy(ProductEmbeddingService);
      try {
        const hits = emb
          ? await emb.searchSimilarByText(org, requirement.searchText, 80)
          : [];
        for (const h of hits)
          meaning.set(
            h.productId,
            Math.max(
              meaning.get(h.productId) ?? 0,
              Math.max(0, 1 - h.distance),
            ),
          );
      } catch (e: any) {
        this.logger.warn(`meaning search failed: ${e?.message || e}`);
      }
    }
    const image = new Map(
      (photoUsable?.productScores || []).map((s) => [
        s.productId,
        Math.max(0, Math.min(1, s.similarity)),
      ]),
    );
    const nameC = requirement.constraints.find((c) => c.kind === 'name');
    const termC = requirement.constraints.find((c) => c.kind === 'term');
    const pins = oldSettings.pinRules.filter(
      (r) =>
        r.action === 'pin' &&
        (!r.expiresAt || Date.parse(r.expiresAt) > Date.now()) &&
        nameHasTerm(requirement.askedFor, r.term),
    );
    const pinned = new Set([
      ...pins.map((r) => r.productId),
      ...(input.preferredProductIds || []),
    ]);
    const promotedCats = new Set(
      oldSettings.promotedCategories.map((n) => n.toLowerCase()),
    );
    const cheapest = requirement.constraints.some(
      (c) => c.kind === 'price' && c.cheapest,
    );
    const priced = lots
      .filter((l) => l.priceAmount !== null)
      .sort((a, b) => (a.priceAmount as number) - (b.priceAmount as number));
    let candidates: Candidate[] = lots.map((l) => {
      const e = evaluateLot(l, requirement);
      const nameSignal =
        nameC &&
        (nameC.productIds.includes(l.productId) ||
          nameC.varietyKeys.includes(l.varietyKey))
          ? NAME_LEVEL.exact
          : termC && nameHasTerm(l.name, termC.term)
            ? NAME_LEVEL.sound
            : 0;
      const signals = {
        name: nameSignal,
        meaning: meaning.has(l.productId)
          ? meaning.get(l.productId)!
          : meaning.size
            ? 0
            : null,
        image: image.size ? (image.get(l.productId) ?? 0) : null,
        nice: e.niceTotal ? e.niceMet / e.niceTotal : null,
        promoted:
          pinned.has(l.productId) ||
          (!!l.categoryName && promotedCats.has(l.categoryName.toLowerCase())),
      };
      let score = candidateScore(
        signals,
        l.unknownKeys.length + (l.hasCard ? 0 : 1),
      );
      if (cheapest && l.priceAmount !== null)
        score += 0.6 * (1 - priced.indexOf(l) / Math.max(1, priced.length));
      return { ...l, signals, score };
    });
    candidates.sort(
      (a, b) => b.score - a.score || a.name.localeCompare(b.name),
    );
    candidates = candidates.slice(0, settings.rerankCandidates);
    lap('candidates', tC);

    // 5. Rerank.
    const tR = Date.now();
    const rerankerId = input.reranker ?? settings.reranker;
    const r = this.reranker(rerankerId, settings);
    const rr = await r.rerank({
      organizationId: org,
      requirement,
      candidates,
      lotLines: candidates.map((c) => lotLine(c, cat.defs)),
    });
    const verdicts = new Map<string, LotVerdict>(
      rr.verdicts.map((v) => [v.productId, v]),
    );
    // A photo match (D4) only counts as "the same" for same / very similar evidence.
    // A customer photo (D4's result, or the old matcher through the bridge): "we have this" only for
    // the same stone; a very similar or similar look is a stated difference; a different look does not fit.
    if (photoUsable?.productScores.length && !named)
      for (const c of candidates) {
        const v = verdicts.get(c.productId);
        if (!v || v.verdict === 'no_fit') continue;
        const ev = photoUsable.evidence?.[c.productId] ?? 'similar';
        if (ev === 'different')
          verdicts.set(c.productId, {
            ...v,
            verdict: 'no_fit',
            difference: 'looks different from the photo',
          });
        else if (ev === 'very_similar')
          verdicts.set(c.productId, {
            ...v,
            verdict: 'fits_except',
            difference:
              v.difference ??
              'very similar look to the photo; not confirmed as the same product',
            confidence: Math.min(v.confidence, 0.85),
          });
        else if (ev === 'similar')
          verdicts.set(c.productId, {
            ...v,
            verdict: 'fits_except',
            difference:
              v.difference ?? 'similar look to the photo, not the same',
            confidence: Math.min(v.confidence, 0.7),
          });
        else
          verdicts.set(c.productId, {
            ...v,
            confidence: Math.max(v.confidence, 0.9),
          });
      }
    trace.reranker = {
      id: r.id,
      model: rr.model,
      costUsd: rr.costUsd,
      latencyMs: rr.latencyMs,
      ...(rr.fellBack ? { fellBack: rr.fellBack } : {}),
    };
    trace.costUsd += rr.costUsd;
    lap('rerank', tR);

    const ordered = honestOrder(candidates, verdicts);
    trace.candidates = ordered.map((c) => ({
      productId: c.productId,
      name: c.name,
      score: Number(c.score.toFixed(3)),
      signals: c.signals,
      unknownKeys: c.unknownKeys,
    }));
    trace.verdicts = ordered
      .map((c) => verdicts.get(c.productId))
      .filter((v): v is LotVerdict => !!v);

    const decision = decideAnswer(ordered, verdicts, settings.minConfidence);
    const chosen = pickLots(decision.chosen, settings.maxLots, named);
    const resultLots = await this.resultLots(
      org,
      chosen.map((c) => {
        const v = verdicts.get(c.productId)!;
        return {
          productId: c.productId,
          verdict: v.verdict,
          difference:
            v.verdict === 'fits_except' ? (v.difference ?? null) : null,
          confidence: v.confidence,
          promoted: c.signals.promoted,
          row: c,
        };
      }),
      cat,
      settings,
    );
    let extra: Partial<DiscoveryV2Result> = {};
    if (decision.answerType === 'nothing_fits') {
      const misses = trace.verdicts
        .map((v) => v.unmetConstraintId)
        .filter((x): x is string => !!x);
      const top = [...new Set(misses)].sort(
        (a, b) =>
          misses.filter((m) => m === b).length -
          misses.filter((m) => m === a).length,
      );
      extra = {
        blockedBy: top
          .slice(0, 2)
          .map(
            (id) =>
              requirement.summary[
                requirement.constraints.findIndex((c) => c.id === id)
              ],
          )
          .filter(Boolean),
        relaxations: await this.relaxations(org, requirement, opts),
      };
    }
    trace.timingsMs.total = Date.now() - t0;
    return this.result(
      decision.answerType,
      requirement,
      resultLots,
      trace,
      extra,
    );
  }

  /**
   * Bridge until D4 (photo / voice / video) hands over its own result: the old engine's photo
   * matcher (vector match + AI look check) read through D4's PhotoDiscoveryInput. Only the photo part
   * is used; the text side stays engine v2's. "not a product photo" adds nothing.
   */
  async photoFromOldMatcher(
    input: DiscoveryV2Input,
  ): Promise<PhotoDiscoveryInput | null> {
    const products = this.lazy(ProductsService);
    if (!products || !input.customerImages?.length) return null;
    try {
      const r = await products.aiLookup(
        input.organizationId,
        input.conversationId || '',
        '',
        '',
        '',
        [],
        [],
        input.customerImages,
        {
          limit: 12,
          source: input.source === 'test' ? 'test' : 'ai_chat',
        },
      );
      const outcome = String(r.explain?.outcome || '');
      if (outcome === 'photo_not_product')
        return { kind: 'not_product', productScores: [] };
      if (outcome !== 'photo_match')
        return { kind: 'unknown', productScores: [] };
      const productScores: PhotoDiscoveryInput['productScores'] = [];
      const evidence: NonNullable<PhotoDiscoveryInput['evidence']> = {};
      for (const p of r.items || []) {
        const id = String(p.id);
        const vs = typeof p.visualScore === 'number' ? p.visualScore : null;
        const similarity =
          vs !== null
            ? vs / 10
            : typeof p.matchDistance === 'number'
              ? Math.max(0, 1 - p.matchDistance)
              : 0.5;
        productScores.push({ productId: id, similarity });
        if (vs !== null)
          evidence[id] =
            vs >= 10
              ? 'same'
              : vs >= 8
                ? 'very_similar'
                : vs >= 5
                  ? 'similar'
                  : 'different';
      }
      return { kind: 'product_closeup', productScores, evidence };
    } catch (e: any) {
      this.logger.warn(`photo match failed: ${e?.message || e}`);
      return null;
    }
  }

  private async relaxations(
    org: string,
    requirement: Requirement,
    opts: LotFilterOptions,
  ): Promise<Relaxation[]> {
    const musts = requirement.constraints.filter(
      (c) =>
        c.level === 'must' &&
        c.kind !== 'exclude' &&
        c.kind !== 'name' &&
        c.kind !== 'term',
    );
    if (!musts.length) return [];
    const counts = await Promise.all(
      musts.map(async (c) => ({
        constraintId: c.id,
        ...(await this.repo.countWithout(
          org,
          requirement.constraints.filter((x) => x.level === 'must'),
          c.id,
          opts,
        )),
      })),
    );
    return chooseRelaxations(requirement, counts);
  }

  private async resultLots(
    org: string,
    picks: Array<{
      productId: string;
      verdict: ResultLot['verdict'];
      difference: string | null;
      confidence: number;
      promoted: boolean;
      row?: LotRow;
    }>,
    cat: RequirementCatalog,
    settings: DiscoveryV2Settings,
  ): Promise<ResultLot[]> {
    if (!picks.length) return [];
    const products = this.lazy(ProductsService);
    const full: any[] = products
      ? await products.findManyByIds(
          org,
          picks.map((p) => p.productId),
        )
      : [];
    const sharing = products
      ? await products.getProductSharingSettings(org).catch(() => null)
      : null;
    const maxPhotos = sharing?.maxPhotosPerProduct ?? 3;
    const maxVideos = sharing?.sendVideos ? sharing.maxVideosPerProduct : 0;
    const byId = new Map(full.map((p) => [String(p.id), p]));
    const rows = new Map(
      picks.filter((p) => p.row).map((p) => [p.productId, p.row!]),
    );
    const missingRows = picks.filter((p) => !p.row).map((p) => p.productId);
    if (missingRows.length) {
      const extra = await this.repo.loadLots(
        org,
        [
          {
            id: 'x',
            kind: 'name',
            productIds: missingRows,
            varietyKeys: [],
            label: '',
            level: 'must',
            standing: 'said',
            source: 'alias',
            text: '',
          },
        ],
        {
          inStockOnly: false,
          priceOnRequestWithBudget: true,
          allowUnknown: true,
          hiddenCategoryIds: [],
        },
      );
      for (const l of extra) rows.set(l.productId, l);
    }
    const label = (k: string) =>
      cat.defs.find((d) => d.key === k)?.label || k.replace(/_/g, ' ');
    const unit = (k: string) => cat.defs.find((d) => d.key === k)?.unit || '';
    const lotsOf = (key: string) =>
      cat.varieties.find((v) => v.key === key)?.productIds.length ?? 1;
    const urls = (list: unknown): string[] =>
      Array.isArray(list)
        ? list
            .map((u: any) => (typeof u === 'string' ? u : String(u?.url || '')))
            .filter(Boolean)
        : [];
    const out: ResultLot[] = [];
    for (const p of picks) {
      const prod = byId.get(p.productId);
      const row = rows.get(p.productId);
      if (!prod || !row) continue;
      const attributes: Record<string, string> = {};
      for (const [k, v] of Object.entries(row.facets || {})) {
        if (typeof v === 'boolean' || k === 'price_on_request') continue;
        attributes[label(k)] = Array.isArray(v) ? v.join(', ') : String(v);
      }
      for (const [k, v] of Object.entries(row.measures || {}))
        if (k !== 'price')
          attributes[label(k)] = `${v}${unit(k) ? ` ${unit(k)}` : ''}`;
      const name = String(prod.name);
      const basePrice = Number(prod.basePrice);
      const amount =
        row.priceAmount ??
        (Number.isFinite(basePrice) && basePrice > 0 ? basePrice : null);
      const photo = (u: string) => ({
        url: u,
        productId: p.productId,
        productName: name,
      });
      out.push({
        productId: p.productId,
        name,
        categoryName: row.categoryName,
        attributes,
        price: {
          amount,
          currency: prod.currency ?? null,
          unit: prod.unit ?? null,
          onRequest: row.priceOnRequest || amount === null,
        },
        stock: {
          inStock: row.inStock,
          quantity: row.stockQty,
          lotsOfVariety: lotsOf(row.varietyKey),
        },
        verdict: p.verdict,
        difference: p.difference,
        confidence: Number(p.confidence.toFixed(2)),
        photos: urls(prod.images)
          .filter((u) => !/\.(mp4|mov|webm)(\?|$)/i.test(u))
          .slice(0, maxPhotos)
          .map(photo),
        videos: [
          ...urls(prod.videos),
          ...urls(prod.images).filter((u) => /\.(mp4|mov|webm)(\?|$)/i.test(u)),
        ]
          .slice(0, maxVideos)
          .map(photo),
        description: prod.description
          ? String(prod.description).slice(0, 400)
          : null,
        promoted: p.promoted,
      });
    }
    return out;
  }

  private result(
    answerType: AnswerType,
    requirement: Requirement,
    lots: ResultLot[],
    trace: DiscoveryV2Result['trace'],
    extra: Partial<DiscoveryV2Result>,
  ): DiscoveryV2Result {
    const relaxations = extra.relaxations ?? [];
    const question =
      answerType === 'nothing_fits'
        ? relaxationQuestion(requirement, relaxations)
        : null;
    const notStocked = extra.notStocked ?? [];
    return {
      engine: 'v2',
      answerType,
      askedFor: requirement.askedFor,
      requirement: requirement.summary,
      lots,
      notStocked,
      blockedBy: extra.blockedBy ?? [],
      relaxations,
      question,
      guidance: guidanceFor(
        answerType,
        requirement,
        lots,
        notStocked,
        question,
      ),
      trace,
    };
  }
}

/** Instructions for the reply model, per answer type (English; the reply model writes the customer's language). */
export function guidanceFor(
  answerType: AnswerType,
  req: Requirement,
  lots: ResultLot[],
  notStocked: DiscoveryV2Result['notStocked'],
  question: string | null,
): string {
  const photos =
    'Attach only the photos listed under a lot, and name that lot in the message before or with its photos. Never attach a photo of a lot you do not name.';
  switch (answerType) {
    case 'exact_match':
      return `EXACT MATCH: we have what the customer asked for (${lots.length} lot${lots.length === 1 ? '' : 's'}, best first). Present them in order with their facts (attributes, price, stock). Do not call them alternatives. ${photos}`;
    case 'fits_with_difference':
      return `CLOSE, NOT EXACT: no lot meets every requirement. Each lot below meets all but one; its "difference" says which. Say that difference plainly for each lot (for example "this one is 20 mm, not 18 mm"). Never present a lot as exactly what was asked. ${photos}`;
    case 'nothing_fits':
      return `NOTHING FITS: we have nothing that meets: ${req.summary.filter((_s, i) => req.constraints[i].level === 'must').join('; ') || 'the request'}. Say so plainly. Do not show other products as if they fit, and attach no photos. Then ask the customer: ${question || 'one short question about what matters most'}`;
    case 'not_stocked': {
      const parts = notStocked
        .map((n) =>
          [
            n.parts.statement,
            n.parts.whatItIs,
            n.parts.substitute?.sentence,
            n.parts.sourcing?.sentence,
          ]
            .filter(Boolean)
            .join(' '),
        )
        .join(' ');
      const rules = [...new Set(notStocked.flatMap((n) => n.parts.rules))].join(
        ' ',
      );
      return `NOT STOCKED: ${parts} Rules: ${rules} ${lots.length ? `The lots below are the approved substitutes only, each with its difference; present them as a different product. ${photos}` : 'Attach no product photos.'}`;
    }
  }
}
