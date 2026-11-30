import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  forwardRef,
} from '@nestjs/common';
import {
  and,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  sql,
} from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { RedisService } from '../../../core/redis/redis.service';
import {
  productCategories,
  productDiscoveryVersions,
  products,
  productSearchLabels,
  productSearchLogs,
} from '../../../core/database/schema/products.js';
import { StorageService } from '../../../infrastructure/storage/storage.service.js';
import { conversations, messages } from '../../../core/database/schema/conversations.js';
import { leads } from '../../../core/database/schema/leads.js';
import { users } from '../../../core/database/schema/users.js';
import { organizationMemberships } from '../../../core/database/schema/organization_memberships.js';
import { resolveTeamDataScope, sqlAssignedToTeam } from '../../../core/auth/rbac/scope.util.js';
import { OrganizationsService } from '../../organizations/organizations.service.js';
import { ProductEmbeddingService } from '../product-embedding.service.js';
import { varietyKey } from '../product-share.util.js';
import type { PriceFilter } from '../product-search-filter.util.js';
import {
  catalogHealth,
  renameSpelling,
  type CatalogHealth,
  type HealthRow,
} from './catalog-health.util.js';
import type { CatalogLexicon } from './discovery-intent.util.js';
import {
  accuracyFromLabels,
  accuracyOf,
  compareRuns,
  detectDrops,
  expectedAnswer,
  gridScore,
  LABEL_VERDICTS,
  patchChanges,
  patchDiff,
  rankOf,
  settingsGrid,
  type Accuracy,
  type AccuracyChange,
  type LabelKind,
  type LabelledCase,
  type LabelVerdict,
  type SettingsPatch,
} from './discovery-label.util.js';
import { productSearchWeeklyTrend } from './discovery-monitor.js';
import {
  applyAiVerdict,
  distinctVarietiesFirst,
  photoCandidates,
  runTextSearch,
} from './discovery-pipeline.util.js';
import type { DiscoveryCandidate } from './discovery-rank.util.js';
import { ProductDiscoveryService } from './product-discovery.service.js';
import {
  resolveProductDiscoverySettings,
  TUNABLE_KEYS,
  type ProductDiscoverySettings,
} from './product-discovery-settings.util.js';

/** Who sees the whole queue, accuracy and replay, and reviews other people's checks. */
export const LABEL_ROLES = new Set([
  'owner',
  'admin',
  'manager',
  'super_admin',
]);
export const REVIEW_ROLES = LABEL_ROLES;
/** Who may check photos from their own chats (Photo Gallery): every member role. */
const OWN_LABEL_ROLES = new Set([...LABEL_ROLES, 'agent']);
const SETTINGS_ROLES = new Set(['owner', 'admin', 'super_admin']);
export type DiscoveryActor = { userId: string | null; role: string };

const WINDOW_DAYS = 30;
/** Newest checked searches a replay uses (keeps a save under a few seconds on a big catalog). */
const REPLAY_LIMIT = 300;
const SHOWN_PER_SEARCH = 3;
/** Rough cost of one AI photo check (8 thumbnails + the customer photo, Gemini Flash). */
export const AI_CHECK_COST_USD = 0.002;
/** Rough cost of one crop call plus one crop vector. */
export const CROP_COST_USD = 0.0008;
const MEANING_CACHE_SECONDS = 86_400;
const SYNONYM_TIMEOUT_MS = 20_000;
const WEAK_OUTCOMES = ['closest', 'no_match', 'choice_relaxed'];

type LabelRow = typeof productSearchLabels.$inferSelect;

type ReplayCase = LabelledCase & { row: LabelRow };

/** Evidence a replay reuses across settings: fetched once per labelled search. */
type Evidence = {
  /** The first read of a photo search's words: named product (decides alone) and categories. */
  photoRead?: { namedIds: string[] | null; categories: string[] };
  meaning?: Map<string, number>;
  spelled?: string[] | null;
  hits?: Map<string, Array<{ productId: string; distance: number }>>;
};

export type ReplayOutput = {
  change: AccuracyChange;
  cases: Array<{
    labelId: string;
    kind: LabelKind;
    query: string;
    before: string[];
    after: string[];
    expected: string | null;
  }>;
  /** Photo labels whose AI check was not replayed (no cached verdict, AI replay not asked). */
  aiCheckSkipped: number;
  aiCheckCostUsd: number;
  labelled: number;
};

function canLabel(actor: DiscoveryActor) {
  if (!LABEL_ROLES.has(actor.role))
    throw new ForbiddenException(
      'Only an owner, admin or manager can check AI matches',
    );
}

function canLabelOwn(actor: DiscoveryActor) {
  if (!OWN_LABEL_ROLES.has(actor.role))
    throw new ForbiddenException('You cannot check AI matches');
}

function canReview(actor: DiscoveryActor) {
  if (!REVIEW_ROLES.has(actor.role))
    throw new ForbiddenException(
      'Only an owner, admin or manager can review checks',
    );
}

function canChangeSettings(actor: DiscoveryActor) {
  if (!SETTINGS_ROLES.has(actor.role))
    throw new ForbiddenException(
      'Only an owner or admin can change Product Discovery',
    );
}

/**
 * Product Discovery, the learning half: "Check AI matches" (labels + undo), accuracy from labels,
 * learning (a labelled photo becomes a vector of the right product), replay of every labelled
 * search with any settings, "Suggest better settings", versioned saves with undo, catalog health,
 * AI-suggested synonyms, the weekly trend and the self-retrieval photo measurement.
 */
@Injectable()
export class ProductDiscoveryLabelsService {
  private readonly logger = new Logger(ProductDiscoveryLabelsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly redis: RedisService,
    private readonly storage: StorageService,
    @Inject(forwardRef(() => ProductDiscoveryService))
    private readonly discovery: ProductDiscoveryService,
    @Inject(forwardRef(() => ProductEmbeddingService))
    private readonly embeddings: ProductEmbeddingService,
    @Inject(forwardRef(() => OrganizationsService))
    private readonly organizations: OrganizationsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  private imageUrlOf(
    ref: { storageKey?: string; url?: string } | null | undefined,
  ): string | null {
    if (!ref) return null;
    if (ref.url && /^https?:\/\//i.test(ref.url)) return ref.url;
    if (ref.storageKey) {
      try {
        return this.storage.getPublicUrl(ref.storageKey);
      } catch {
        return null;
      }
    }
    return null;
  }

  private async productCards(organizationId: string, ids: string[]) {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length)
      return new Map<
        string,
        {
          id: string;
          name: string;
          image: string | null;
          categoryName: string | null;
        }
      >();
    const rows = await this.db
      .select({
        id: products.id,
        name: products.name,
        images: products.images,
        categoryName: productCategories.name,
      })
      .from(products)
      .leftJoin(
        productCategories,
        eq(productCategories.id, products.categoryId),
      )
      .where(
        and(
          eq(products.organizationId, organizationId),
          inArray(products.id, unique),
        ),
      );
    return new Map(
      rows.map((r) => [
        String(r.id),
        {
          id: String(r.id),
          name: r.name,
          image:
            (Array.isArray(r.images)
              ? r.images.find((u) => typeof u === 'string' && u)
              : null) || null,
          categoryName: r.categoryName ?? null,
        },
      ]),
    );
  }

  // ─── Check AI matches: queue, label, undo ──────────────────────────────────────────────────────

  /** Searches waiting for a verdict: photo searches first, newest first, last 30 days, AI chats only. */
  async queue(
    organizationId: string,
    actor: DiscoveryActor,
    opts: {
      kind?: 'photo' | 'text' | 'all';
      limit?: number;
      offset?: number;
    } = {},
  ) {
    canLabel(actor);
    const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
    const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000);
    const kind = opts.kind || 'all';
    const where = and(
      eq(productSearchLogs.organizationId, organizationId),
      eq(productSearchLogs.source, 'ai_chat'),
      isNull(productSearchLogs.labelledAt),
      gte(productSearchLogs.createdAt, since),
      kind === 'photo'
        ? eq(productSearchLogs.hadPhoto, true)
        : kind === 'text'
          ? eq(productSearchLogs.hadPhoto, false)
          : undefined,
    );
    const [rows, [{ count }]] = await Promise.all([
      this.db
        .select()
        .from(productSearchLogs)
        .where(where)
        .orderBy(
          // "All": newest first, photo and text mixed, so text searches are not buried under
          // photos. "Photo": the ones with a stored photo first (they teach the AI the most).
          ...(kind === 'photo'
            ? [sql`(${productSearchLogs.imageRef} IS NOT NULL) DESC`, desc(productSearchLogs.createdAt)]
            : [desc(productSearchLogs.createdAt)]),
        )
        .limit(limit)
        .offset(Math.max(0, opts.offset ?? 0)),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(productSearchLogs)
        .where(where),
    ]);
    const shownIds = rows.flatMap((r) =>
      ((r.results as any[]) || []).map((x) => String(x?.id || '')),
    );
    const cards = await this.productCards(organizationId, shownIds);
    return {
      waiting: Number(count),
      items: rows.map((r) => ({
        id: r.id,
        createdAt: r.createdAt,
        kind: r.hadPhoto ? 'photo' : 'text',
        query: r.query,
        outcome: r.outcome,
        intent: r.intent,
        customerImage: this.imageUrlOf(r.imageRef),
        // The app and web load private storage photos through their media resolver with these.
        customerImageKey: r.imageRef?.storageKey ?? null,
        customerImageSrc: r.imageRef?.url ?? null,
        canLearn: !!r.imageRef,
        shown: ((r.results as any[]) || []).map((x) => {
          const id = String(x?.id || '');
          return {
            id,
            name: cards.get(id)?.name || x?.name || '',
            image: cards.get(id)?.image || null,
            visual: x?.visual ?? null,
          };
        }),
      })),
    };
  }

  /**
   * Can this person see that chat? Owners and admins see all; a manager their team; an agent only
   * chats assigned to them (lead or conversation owner), like the Photo Gallery and the inbox.
   */
  private async assertCanSeeConversation(organizationId: string, actor: DiscoveryActor, conversationId: string | null) {
    if (REVIEW_ROLES.has(actor.role) && actor.role !== 'manager') return;
    if (!actor.userId) throw new ForbiddenException('Sign in to check AI matches');
    if (!conversationId) {
      if (actor.role === 'agent') throw new ForbiddenException('This search is not from one of your chats');
      return;
    }
    const team = await resolveTeamDataScope(this.db, organizationId, { userId: actor.userId, role: actor.role });
    const assigned = sqlAssignedToTeam(team, sql`COALESCE(${leads.assignedUserId}, ${conversations.assignedUserId})`);
    const [hit] = await this.db
      .select({ id: conversations.id })
      .from(conversations)
      .leftJoin(leads, and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)))
      .where(and(eq(conversations.id, conversationId), eq(conversations.organizationId, organizationId), assigned))
      .limit(1);
    if (!hit) throw new ForbiddenException('This chat is not yours');
  }

  private async productInCatalog(organizationId: string, productId: string | null | undefined): Promise<string> {
    if (!productId) throw new BadRequestException('Pick the correct product');
    const [p] = await this.db
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.id, productId), eq(products.organizationId, organizationId), isNull(products.deletedAt)))
      .limit(1);
    if (!p) throw new BadRequestException('That product is not in this catalog');
    return String(p.id);
  }

  /**
   * Writes one label and teaches the engine at once: a photo labelled with its product becomes one
   * more photo of that product (vector kind label:<labelId>). Reviewers can change it later.
   */
  private async writeLabel(
    organizationId: string,
    actor: DiscoveryActor,
    v: {
      logId: string | null;
      messageId: string | null;
      conversationId: string | null;
      kind: LabelKind;
      verdict: LabelVerdict;
      correct: string | null;
      query: string;
      args: Record<string, unknown>;
      imageRef: { storageKey?: string; url?: string; mimeType?: string } | null;
      shownIds: string[];
      candidateIds: string[];
      source: 'discovery' | 'gallery' | 'review';
      vector?: { vector: number[]; model: string } | null;
      reviewed?: boolean;
    },
  ) {
    let vector = v.vector ?? null;
    if (!vector && v.kind === 'photo' && v.imageRef) {
      // The customer photo vector (cached by the search, so normally free).
      const got = await this.discovery.customerImageVector(organizationId, v.imageRef).catch((err: any) => {
        this.logger.warn(`label photo vector failed: ${err?.message || err}`);
        return null;
      });
      vector = got ? { vector: got.vector, model: got.model } : null;
    }
    const [row] = await this.db
      .insert(productSearchLabels)
      .values({
        organizationId,
        logId: v.logId,
        messageId: v.messageId,
        conversationId: v.conversationId,
        kind: v.kind,
        verdict: v.verdict,
        correctProductId: v.correct,
        query: v.query,
        args: v.args,
        imageRef: v.imageRef,
        shownIds: v.shownIds,
        candidateIds: v.candidateIds,
        rankShown: v.correct ? rankOf(v.shownIds, v.correct) || null : null,
        queryEmbedding: vector?.vector ?? null,
        embeddingModel: vector?.model ?? null,
        labelledBy: actor.userId,
        labelledRole: actor.role.slice(0, 16),
        source: v.source,
        // An owner or admin's own label needs no second look.
        ...(v.reviewed || (REVIEW_ROLES.has(actor.role) && actor.role !== 'manager')
          ? { reviewedAt: new Date(), reviewedBy: actor.userId }
          : {}),
      })
      .returning();
    if (v.logId) {
      await this.db.update(productSearchLogs).set({ labelledAt: new Date() }).where(eq(productSearchLogs.id, v.logId));
    }
    let learned = false;
    if (vector && v.correct && (v.verdict === 'right' || v.verdict === 'wrong_product')) {
      await this.embeddings
        .upsertLabelVector(organizationId, v.correct, row.id, vector.vector, vector.model)
        .then(() => (learned = true))
        .catch((err: any) => this.logger.warn(`label vector failed: ${err?.message || err}`));
    }
    return { row, learned };
  }

  /**
   * One verdict for one search. An agent may label searches from their own chats; owners, admins
   * and managers any search they can see.
   */
  async label(
    organizationId: string,
    actor: DiscoveryActor,
    input: {
      logId: string;
      verdict: string;
      correctProductId?: string | null;
      source?: 'discovery' | 'gallery';
      /** Gallery: the photo and its chat, already checked as visible to this person. */
      photo?: { messageId: string; conversationId: string | null };
    },
  ) {
    canLabelOwn(actor);
    const verdict = input.verdict as LabelVerdict;
    if (!LABEL_VERDICTS.includes(verdict)) throw new BadRequestException(`verdict must be one of ${LABEL_VERDICTS.join(', ')}`);
    const [log] = await this.db
      .select()
      .from(productSearchLogs)
      .where(and(eq(productSearchLogs.id, input.logId), eq(productSearchLogs.organizationId, organizationId)))
      .limit(1);
    if (!log) throw new NotFoundException('Search not found (searches are kept 30 days)');
    const conversationId = input.photo ? input.photo.conversationId : log.conversationId;
    if (!input.photo) await this.assertCanSeeConversation(organizationId, actor, log.conversationId);
    if (log.labelledAt) throw new BadRequestException('This search is already checked. Undo that check first.');
    const shownIds = ((log.results as any[]) || []).map((x) => String(x?.id || '')).filter(Boolean);
    let correct: string | null = null;
    if (verdict === 'wrong_product') correct = await this.productInCatalog(organizationId, input.correctProductId);
    else if (verdict === 'right') {
      if (!shownIds.length)
        throw new BadRequestException('Nothing was shown for this search: pick "We don\'t have it" or the correct product');
      correct = shownIds[0];
    }
    const { row, learned } = await this.writeLabel(organizationId, actor, {
      logId: log.id,
      messageId: input.photo?.messageId ?? null,
      conversationId,
      kind: log.hadPhoto ? 'photo' : 'text',
      verdict,
      correct,
      query: log.query,
      args: log.args || {},
      imageRef: log.imageRef ?? null,
      shownIds,
      candidateIds: log.candidateIds || [],
      source: input.source || 'discovery',
    });
    return { label: this.publicLabel(row), learned };
  }

  /**
   * Photo Gallery: a customer photo's check. With an AI search of that photo (found by its storage
   * key) the verdict judges the AI's answer; without one, "this is product X" still teaches the AI
   * (it does not count in accuracy, there was no AI answer to judge).
   */
  async labelPhoto(
    organizationId: string,
    actor: DiscoveryActor,
    input: { messageId: string; verdict: string; correctProductId?: string | null },
  ) {
    canLabelOwn(actor);
    const photo = await this.galleryPhoto(organizationId, input.messageId);
    await this.assertCanSeeConversation(organizationId, actor, photo.conversationId);
    const existing = await this.liveLabelForMessage(organizationId, photo);
    if (existing) throw new BadRequestException('This photo is already checked. Change or undo that check.');
    const log = await this.searchForPhoto(organizationId, photo);
    if (log && !log.labelledAt) {
      return this.label(organizationId, actor, { logId: log.id, verdict: input.verdict, correctProductId: input.correctProductId, source: 'gallery', photo: { messageId: photo.messageId, conversationId: photo.conversationId } });
    }
    if (input.verdict !== 'wrong_product') {
      throw new BadRequestException('The AI did not search this photo: pick the product it shows');
    }
    const correct = await this.productInCatalog(organizationId, input.correctProductId);
    const { row, learned } = await this.writeLabel(organizationId, actor, {
      logId: null,
      messageId: photo.messageId,
      conversationId: photo.conversationId,
      kind: 'photo',
      verdict: 'wrong_product',
      correct,
      query: '',
      args: {},
      imageRef: photo.imageRef,
      shownIds: [],
      candidateIds: [],
      source: 'gallery',
    });
    return { label: this.publicLabel(row), learned };
  }

  private async galleryPhoto(organizationId: string, messageId: string) {
    const [m] = await this.db
      .select({ id: messages.id, conversationId: messages.conversationId, metadata: messages.metadata, senderType: messages.senderType })
      .from(messages)
      .where(and(eq(messages.id, messageId), eq(messages.organizationId, organizationId), isNull(messages.deletedAt)))
      .limit(1);
    if (!m) throw new NotFoundException('Photo not found');
    const meta = (m.metadata || {}) as Record<string, unknown>;
    const storageKey = typeof meta.storageKey === 'string' ? meta.storageKey.trim() : '';
    const url = typeof meta.mediaUrl === 'string' ? meta.mediaUrl.trim() : '';
    if (m.senderType !== 'customer' || (!storageKey && !url)) throw new BadRequestException('This message has no customer photo');
    const mimeType = typeof meta.mimeType === 'string' ? meta.mimeType : undefined;
    return {
      messageId: String(m.id),
      conversationId: m.conversationId ? String(m.conversationId) : null,
      imageRef: { ...(storageKey ? { storageKey } : {}), ...(url ? { url } : {}), ...(mimeType ? { mimeType } : {}) },
      storageKey,
      url,
    };
  }

  /** The newest AI search of this photo (same storage key or link), last 30 days. */
  private async searchForPhoto(organizationId: string, photo: { storageKey: string; url: string }) {
    const keyMatch = photo.storageKey
      ? sql`${productSearchLogs.imageRef}->>'storageKey' = ${photo.storageKey}`
      : sql`${productSearchLogs.imageRef}->>'url' = ${photo.url}`;
    const [log] = await this.db
      .select()
      .from(productSearchLogs)
      .where(and(eq(productSearchLogs.organizationId, organizationId), sql`${productSearchLogs.imageRef} IS NOT NULL`, keyMatch))
      .orderBy(desc(productSearchLogs.createdAt))
      .limit(1);
    return log ?? null;
  }

  private async liveLabelForMessage(organizationId: string, photo: { messageId: string; storageKey: string; url: string }) {
    const log = await this.searchForPhoto(organizationId, photo);
    const [row] = await this.db
      .select()
      .from(productSearchLabels)
      .where(
        and(
          eq(productSearchLabels.organizationId, organizationId),
          isNull(productSearchLabels.undoneAt),
          log
            ? sql`(${productSearchLabels.messageId} = ${photo.messageId} OR ${productSearchLabels.logId} = ${log.id})`
            : eq(productSearchLabels.messageId, photo.messageId),
        ),
      )
      .orderBy(desc(productSearchLabels.createdAt))
      .limit(1);
    return row ?? null;
  }

  /**
   * Photo Gallery: for each photo, what the AI showed for it (when it searched it) and its check,
   * with who made it. Photos the person cannot see are left out.
   */
  async photoChecks(organizationId: string, actor: DiscoveryActor, messageIds: string[]) {
    canLabelOwn(actor);
    const ids = [...new Set(messageIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)))].slice(0, 100);
    if (!ids.length) return {};
    const team = await resolveTeamDataScope(this.db, organizationId, actor.userId ? { userId: actor.userId, role: actor.role } : undefined);
    const assigned = sqlAssignedToTeam(team, sql`COALESCE(${leads.assignedUserId}, ${conversations.assignedUserId})`);
    const photos = await this.db
      .select({ id: messages.id, conversationId: messages.conversationId, metadata: messages.metadata })
      .from(messages)
      .innerJoin(conversations, eq(conversations.id, messages.conversationId))
      .leftJoin(leads, and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)))
      .where(and(eq(messages.organizationId, organizationId), inArray(messages.id, ids), assigned));
    const keyOf = new Map<string, string>();
    for (const p of photos) {
      const meta = (p.metadata || {}) as Record<string, unknown>;
      const k = (typeof meta.storageKey === 'string' && meta.storageKey.trim()) || (typeof meta.mediaUrl === 'string' && meta.mediaUrl.trim()) || '';
      if (k) keyOf.set(String(p.id), k);
    }
    const keys = [...new Set(keyOf.values())];
    const logs = keys.length
      ? await this.db
          .select()
          .from(productSearchLogs)
          .where(
            and(
              eq(productSearchLogs.organizationId, organizationId),
              sql`${productSearchLogs.imageRef} IS NOT NULL`,
              sql`coalesce(${productSearchLogs.imageRef}->>'storageKey', ${productSearchLogs.imageRef}->>'url') IN (${sql.join(keys.map((k) => sql`${k}`), sql`, `)})`,
            ),
          )
          .orderBy(desc(productSearchLogs.createdAt))
      : [];
    const logByKey = new Map<string, (typeof logs)[number]>();
    for (const l of logs) {
      const ref = (l.imageRef || {}) as { storageKey?: string; url?: string };
      const k = ref.storageKey || ref.url || '';
      if (k && !logByKey.has(k)) logByKey.set(k, l);
    }
    const logIds = [...logByKey.values()].map((l) => l.id);
    const labels = await this.db
      .select()
      .from(productSearchLabels)
      .where(
        and(
          eq(productSearchLabels.organizationId, organizationId),
          isNull(productSearchLabels.undoneAt),
          logIds.length
            ? sql`(${inArray(productSearchLabels.messageId, ids)} OR ${inArray(productSearchLabels.logId, logIds)})`
            : inArray(productSearchLabels.messageId, ids),
        ),
      )
      .orderBy(desc(productSearchLabels.createdAt));
    const people = await this.peopleNames(organizationId, labels.flatMap((l) => [l.labelledBy || '', l.reviewedBy || '']));
    const cards = await this.productCards(
      organizationId,
      [...logs.flatMap((l) => ((l.results as any[]) || []).slice(0, 3).map((x) => String(x?.id || ''))), ...labels.map((l) => l.correctProductId || '')],
    );
    const out: Record<string, unknown> = {};
    for (const id of ids) {
      const key = keyOf.get(id);
      if (!key) continue;
      const log = logByKey.get(key) ?? null;
      const label = labels.find((l) => l.messageId === id || (log && l.logId === log.id)) ?? null;
      out[id] = {
        searched: !!log,
        logId: log?.id ?? null,
        outcome: log?.outcome ?? null,
        shown: log
          ? ((log.results as any[]) || []).slice(0, 3).map((x) => {
              const pid = String(x?.id || '');
              return { id: pid, name: cards.get(pid)?.name || x?.name || '', image: cards.get(pid)?.image || null };
            })
          : [],
        label: label ? this.labelView(label, cards, people) : null,
      };
    }
    return out;
  }

  private labelView(
    r: LabelRow,
    cards: Map<string, { id: string; name: string; image: string | null; categoryName: string | null }>,
    people: Map<string, string>,
  ) {
    return {
      ...this.publicLabel(r),
      correct: r.correctProductId ? (cards.get(r.correctProductId) ?? null) : null,
      labelledByName: r.labelledBy ? (people.get(r.labelledBy) ?? null) : null,
      reviewedByName: r.reviewedBy ? (people.get(r.reviewedBy) ?? null) : null,
    };
  }

  private async peopleNames(organizationId: string, ids: string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) return new Map();
    const rows = await this.db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .innerJoin(organizationMemberships, and(eq(organizationMemberships.userId, users.id), eq(organizationMemberships.organizationId, organizationId)))
      .where(inArray(users.id, unique));
    return new Map(rows.map((r) => [String(r.id), r.name || r.email || '']));
  }

  /**
   * Takes a verdict back: it stops counting, its learned vector goes, the search is back in the
   * queue. An agent may undo only their own; owners, admins and managers any (managers: their team).
   */
  async undo(organizationId: string, actor: DiscoveryActor, labelId: string) {
    canLabelOwn(actor);
    const row = await this.loadLabel(organizationId, labelId);
    await this.assertCanChangeLabel(organizationId, actor, row);
    if (row.undoneAt) return { undone: true, already: true };
    await this.db.update(productSearchLabels).set({ undoneAt: new Date() }).where(eq(productSearchLabels.id, row.id));
    await this.embeddings.deleteLabelVector(organizationId, row.id);
    if (row.logId) {
      await this.db.update(productSearchLogs).set({ labelledAt: null }).where(eq(productSearchLogs.id, row.logId));
    }
    return { undone: true };
  }

  private async loadLabel(organizationId: string, labelId: string): Promise<LabelRow> {
    const [row] = await this.db
      .select()
      .from(productSearchLabels)
      .where(and(eq(productSearchLabels.id, labelId), eq(productSearchLabels.organizationId, organizationId)))
      .limit(1);
    if (!row) throw new NotFoundException('Check not found');
    return row;
  }

  private async assertCanChangeLabel(organizationId: string, actor: DiscoveryActor, row: LabelRow) {
    if (REVIEW_ROLES.has(actor.role)) {
      await this.assertCanSeeConversation(organizationId, actor, row.conversationId);
      return;
    }
    if (!actor.userId || row.labelledBy !== actor.userId) throw new ForbiddenException('Only your own checks can be changed');
  }

  /**
   * A reviewer (owner, admin, manager) changes a check: the old one is taken back with its learned
   * photo, and a new one with the right verdict teaches the AI instead. Marked as reviewed.
   */
  async changeLabel(
    organizationId: string,
    actor: DiscoveryActor,
    labelId: string,
    input: { verdict: string; correctProductId?: string | null },
  ) {
    canReview(actor);
    const old = await this.loadLabel(organizationId, labelId);
    await this.assertCanSeeConversation(organizationId, actor, old.conversationId);
    if (old.undoneAt) throw new BadRequestException('This check was already taken back');
    const verdict = input.verdict as LabelVerdict;
    if (!LABEL_VERDICTS.includes(verdict)) throw new BadRequestException(`verdict must be one of ${LABEL_VERDICTS.join(', ')}`);
    const shownIds = old.shownIds || [];
    let correct: string | null = null;
    if (verdict === 'wrong_product') correct = await this.productInCatalog(organizationId, input.correctProductId);
    else if (verdict === 'right') {
      if (!shownIds.length) throw new BadRequestException('Nothing was shown for this search: pick the product it shows');
      correct = shownIds[0];
    }
    if (!old.logId && verdict !== 'wrong_product') {
      throw new BadRequestException('The AI did not search this photo: pick the product it shows');
    }
    await this.db.update(productSearchLabels).set({ undoneAt: new Date() }).where(eq(productSearchLabels.id, old.id));
    await this.embeddings.deleteLabelVector(organizationId, old.id);
    const vector =
      old.queryEmbedding && old.embeddingModel ? { vector: old.queryEmbedding as number[], model: old.embeddingModel } : null;
    const { row, learned } = await this.writeLabel(organizationId, actor, {
      logId: old.logId,
      messageId: old.messageId,
      conversationId: old.conversationId,
      kind: old.kind as LabelKind,
      verdict,
      correct,
      query: old.query,
      args: (old.args || {}) as Record<string, unknown>,
      imageRef: old.imageRef ?? null,
      shownIds,
      candidateIds: old.candidateIds || [],
      source: 'review',
      vector,
      reviewed: true,
    });
    await this.db.update(productSearchLabels).set({ replacedBy: row.id }).where(eq(productSearchLabels.id, old.id));
    return { label: this.publicLabel(row), learned, replaced: old.id };
  }

  /** A reviewer marks checks as looked at (they stay as they are). */
  async approveLabels(organizationId: string, actor: DiscoveryActor, labelIds: string[]) {
    canReview(actor);
    const ids = [...new Set(labelIds.filter(Boolean))].slice(0, 200);
    if (!ids.length) return { approved: 0 };
    const rows = await this.db
      .select()
      .from(productSearchLabels)
      .where(and(eq(productSearchLabels.organizationId, organizationId), inArray(productSearchLabels.id, ids), isNull(productSearchLabels.undoneAt)));
    let approved = 0;
    for (const r of rows) {
      try {
        await this.assertCanSeeConversation(organizationId, actor, r.conversationId);
      } catch {
        continue;
      }
      await this.db.update(productSearchLabels).set({ reviewedAt: new Date(), reviewedBy: actor.userId }).where(eq(productSearchLabels.id, r.id));
      approved++;
    }
    return { approved };
  }

  private publicLabel(r: LabelRow) {
    return {
      id: r.id,
      logId: r.logId,
      messageId: r.messageId,
      kind: r.kind,
      verdict: r.verdict,
      correctProductId: r.correctProductId,
      query: r.query,
      shownIds: r.shownIds,
      rankShown: r.rankShown,
      source: r.source,
      labelledBy: r.labelledBy,
      labelledRole: r.labelledRole,
      reviewedAt: r.reviewedAt,
      createdAt: r.createdAt,
      undoneAt: r.undoneAt,
      customerImage: this.imageUrlOf(r.imageRef),
      customerImageKey: r.imageRef?.storageKey ?? null,
      customerImageSrc: r.imageRef?.url ?? null,
    };
  }

  /**
   * Checks, newest first. Reviewers: everything they can see, filters unreviewed / by person;
   * a manager sees their team's chats. An agent sees only their own checks.
   */
  async listLabels(
    organizationId: string,
    actor: DiscoveryActor,
    limit = 30,
    filter: { unreviewed?: boolean; by?: string } = {},
  ) {
    canLabelOwn(actor);
    const reviewer = REVIEW_ROLES.has(actor.role);
    let teamFilter: ReturnType<typeof sql> | undefined;
    if (reviewer && actor.role === 'manager' && actor.userId) {
      const team = await resolveTeamDataScope(this.db, organizationId, { userId: actor.userId, role: actor.role });
      const assigned = sqlAssignedToTeam(team, sql`COALESCE(l.assigned_user_id, c.assigned_user_id)`);
      teamFilter = assigned
        ? sql`EXISTS (SELECT 1 FROM conversations c LEFT JOIN leads l ON l.id = c.active_lead_id AND l.deleted_at IS NULL
            WHERE c.id = ${productSearchLabels.conversationId} AND ${assigned})`
        : undefined;
    }
    const rows = await this.db
      .select()
      .from(productSearchLabels)
      .where(
        and(
          eq(productSearchLabels.organizationId, organizationId),
          isNull(productSearchLabels.undoneAt),
          reviewer ? undefined : eq(productSearchLabels.labelledBy, actor.userId || '00000000-0000-0000-0000-000000000000'),
          filter.unreviewed ? isNull(productSearchLabels.reviewedAt) : undefined,
          filter.by ? eq(productSearchLabels.labelledBy, filter.by) : undefined,
          teamFilter,
        ),
      )
      .orderBy(desc(productSearchLabels.createdAt))
      .limit(Math.min(100, Math.max(1, limit)));
    const [cards, people] = await Promise.all([
      this.productCards(organizationId, rows.flatMap((r) => [r.correctProductId || '', ...(r.shownIds || [])])),
      this.peopleNames(organizationId, rows.flatMap((r) => [r.labelledBy || '', r.reviewedBy || ''])),
    ]);
    return rows.map((r) => ({
      ...this.labelView(r, cards, people),
      shown: (r.shownIds || []).map((id) => cards.get(id) ?? { id, name: '', image: null, categoryName: null }),
    }));
  }

  /** How many checks wait for a reviewer (for the review badge). */
  async unreviewedCount(organizationId: string, actor: DiscoveryActor): Promise<number> {
    if (!REVIEW_ROLES.has(actor.role)) return 0;
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(productSearchLabels)
      .where(and(eq(productSearchLabels.organizationId, organizationId), isNull(productSearchLabels.undoneAt), isNull(productSearchLabels.reviewedAt)));
    return Number(r?.n || 0);
  }

  /**
   * Live checks of real AI searches. A gallery "this is product X" on a photo the AI never searched
   * teaches the AI but is not an AI answer to judge, so accuracy and replay leave it out.
   */
  private async liveLabels(
    organizationId: string,
    days?: number,
  ): Promise<LabelRow[]> {
    return this.db
      .select()
      .from(productSearchLabels)
      .where(
        and(
          eq(productSearchLabels.organizationId, organizationId),
          isNull(productSearchLabels.undoneAt),
          isNotNull(productSearchLabels.logId),
          days
            ? gte(
                productSearchLabels.createdAt,
                new Date(Date.now() - days * 86_400_000),
              )
            : undefined,
        ),
      )
      .orderBy(desc(productSearchLabels.createdAt))
      .limit(REPLAY_LIMIT);
  }

  /** Lots of one item count as the same answer (the customer wants the item, any lot). */
  private async sameItem(
    organizationId: string,
  ): Promise<(id: string) => string> {
    const { rows, lexicon } = await this.discovery.loadCatalog(organizationId);
    const keyOf = new Map(
      rows.map((r) => [r.id, lexicon.clusterOf(varietyKey(r.name))]),
    );
    return (id: string) => keyOf.get(id) || id;
  }

  /** Accuracy from labels, last 30 days, with counts, plus how many searches still wait. */
  async accuracy(
    organizationId: string,
    actor: DiscoveryActor,
    days = WINDOW_DAYS,
  ) {
    canLabel(actor);
    const since = new Date(Date.now() - days * 86_400_000);
    const [rows, sameItem, waiting, searchCounts] = await Promise.all([
      this.liveLabels(organizationId, days),
      this.sameItem(organizationId),
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(productSearchLogs)
        .where(
          and(
            eq(productSearchLogs.organizationId, organizationId),
            eq(productSearchLogs.source, 'ai_chat'),
            isNull(productSearchLogs.labelledAt),
            gte(
              productSearchLogs.createdAt,
              new Date(Date.now() - WINDOW_DAYS * 86_400_000),
            ),
          ),
        ),
      // Every AI search in the window, so each number reads "checked X of Y searches".
      this.db
        .select({
          photo: sql<number>`count(*) FILTER (WHERE ${productSearchLogs.hadPhoto})::int`,
          text: sql<number>`count(*) FILTER (WHERE NOT ${productSearchLogs.hadPhoto})::int`,
        })
        .from(productSearchLogs)
        .where(
          and(
            eq(productSearchLogs.organizationId, organizationId),
            eq(productSearchLogs.source, 'ai_chat'),
            gte(productSearchLogs.createdAt, since),
          ),
        ),
    ]);
    const acc = accuracyFromLabels(
      rows.map((r) => ({
        id: r.id,
        kind: r.kind as LabelKind,
        verdict: r.verdict as LabelVerdict,
        correctProductId: r.correctProductId,
        shownIds: r.shownIds || [],
      })),
      sameItem,
    );
    const byVerdict: Record<string, number> = {};
    for (const r of rows)
      byVerdict[`${r.kind}:${r.verdict}`] =
        (byVerdict[`${r.kind}:${r.verdict}`] || 0) + 1;
    return {
      days,
      accuracy: acc,
      byVerdict,
      waiting: Number(waiting[0]?.count || 0),
      searches: {
        photo: Number(searchCounts[0]?.photo || 0),
        text: Number(searchCounts[0]?.text || 0),
        all: Number(searchCounts[0]?.photo || 0) + Number(searchCounts[0]?.text || 0),
      },
      goalPct: 90,
    };
  }

  // ─── Replay ──────────────────────────────────────────────────────────────────────────────────────

  private cases(rows: LabelRow[]): ReplayCase[] {
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind as LabelKind,
      verdict: r.verdict as LabelVerdict,
      expected: expectedAnswer({
        verdict: r.verdict as LabelVerdict,
        correctProductId: r.correctProductId,
        shownIds: r.shownIds || [],
      }),
      row: r,
    }));
  }

  private async meaningCached(
    organizationId: string,
    words: string[],
  ): Promise<Map<string, number>> {
    const text = words.join(' ').trim();
    if (!text) return new Map();
    const model = await this.embeddings.currentModel(organizationId);
    const key = `discovery:meaning:${organizationId}:${model}:${text.slice(0, 200)}`;
    try {
      const hit = await this.redis.get(key);
      if (hit) return new Map(JSON.parse(hit));
    } catch {
      // cache is best effort
    }
    const scores = await this.embeddings
      .meaningScores(organizationId, text)
      .catch(() => new Map<string, number>());
    await this.redis
      .set(key, JSON.stringify([...scores.entries()]), MEANING_CACHE_SECONDS)
      .catch(() => {});
    return scores;
  }

  /** What one labelled search would show with `settings` (no logging, no new AI call unless allowed). */
  private async replayOne(
    organizationId: string,
    c: ReplayCase,
    settings: ProductDiscoverySettings,
    catalog: { rows: DiscoveryCandidate[]; lexicon: CatalogLexicon },
    ev: Evidence,
    opts: { aiCheck: boolean },
  ): Promise<{ shown: string[]; aiSkipped: boolean }> {
    const args = (c.row.args || {}) as Record<string, any>;
    const textInput = {
      query: c.row.query || '',
      category: String(args.category || ''),
      color: String(args.color || ''),
      memoryHints: Array.isArray(args.memoryHints)
        ? args.memoryHints.map(String)
        : [],
      preferredProductIds: Array.isArray(args.preferred)
        ? args.preferred.map(String)
        : [],
      price: (args.price as PriceFilter) || null,
      exclude: Array.isArray(args.exclude) ? args.exclude.map(String) : [],
      hasImages: c.kind === 'photo',
    };
    // The first read (no meaning scores) depends only on words and synonyms, never on the tuned
    // knobs, so it runs once per label and the grid reuses it.
    const firstRead = () =>
      runTextSearch({
        search: textInput,
        rows: catalog.rows,
        lexicon: catalog.lexicon,
        settings,
        meaningById: new Map(),
      });

    if (c.kind === 'photo') {
      if (!ev.photoRead) {
        const first = firstRead();
        ev.photoRead = {
          namedIds: first.namedText
            ? first.pool.slice(0, SHOWN_PER_SEARCH).map((x) => x.id)
            : null,
          categories: first.intent.categories,
        };
      }
      if (ev.photoRead.namedIds)
        return { shown: ev.photoRead.namedIds, aiSkipped: false };
      const vector = c.row.queryEmbedding;
      if (!vector?.length)
        return { shown: c.row.shownIds || [], aiSkipped: false };
      const patchKey = settings.patchEmbeddings ? 'p' : 'n';
      ev.hits = ev.hits || new Map();
      if (!ev.hits.has(patchKey)) {
        // The label's own vector must not find itself.
        ev.hits.set(
          patchKey,
          await this.discovery.photoHits(organizationId, [vector], settings, {
            excludeKinds: [`label:${c.id}`],
          }),
        );
      }
      const matches = photoCandidates({
        hits: ev.hits.get(patchKey)!,
        rows: catalog.rows,
        categories: ev.photoRead.categories,
        settings,
      });
      if (!matches.length) return { shown: [], aiSkipped: false };
      if (!settings.photoAiCheck)
        return {
          shown: matches.slice(0, SHOWN_PER_SEARCH).map((m) => m.id),
          aiSkipped: false,
        };
      const top = distinctVarietiesFirst(
        matches,
        settings.photoAiCandidates,
        new Map(catalog.rows.map((r) => [r.id, r.name])),
      );
      const image = c.row.imageRef || {};
      const verdict = await this.discovery.cachedPhotoVerdict(
        image,
        top.map((m) => m.id),
        settings,
      );
      if (!verdict && opts.aiCheck && c.row.imageRef) {
        const vision = await this.embeddings
          .resolveVisionImageInput(c.row.imageRef)
          .catch(() => null);
        if (vision) {
          const checked = await this.discovery.checkPhotosWithAi(
            organizationId,
            c.row.imageRef,
            vision,
            matches,
            settings,
            catalog.rows,
            (org, ids) =>
              this.productCards(org, ids).then((m) =>
                [...m.values()].map((p) => ({
                  ...p,
                  images: p.image ? [p.image] : [],
                })),
              ),
          );
          if (checked)
            return {
              shown: checked.notProduct
                ? []
                : checked.matches.slice(0, SHOWN_PER_SEARCH).map((m) => m.id),
              aiSkipped: false,
            };
        }
      }
      if (!verdict)
        return {
          shown: top.slice(0, SHOWN_PER_SEARCH).map((m) => m.id),
          aiSkipped: true,
        };
      if (verdict.notProduct) return { shown: [], aiSkipped: false };
      return {
        shown: applyAiVerdict(top, verdict.scores, settings.photoAiMinScore)
          .slice(0, SHOWN_PER_SEARCH)
          .map((m) => m.id),
        aiSkipped: false,
      };
    }

    if (!ev.meaning) {
      const words = firstRead().intent.textWords;
      ev.meaning = words.length
        ? await this.meaningCached(organizationId, words)
        : new Map();
    }
    let text = runTextSearch({
      search: textInput,
      rows: catalog.rows,
      lexicon: catalog.lexicon,
      settings,
      meaningById: settings.meaningWeight > 0 ? ev.meaning : new Map(),
    });
    if (text.spellingWords.length) {
      if (ev.spelled === undefined)
        ev.spelled = await this.discovery.cachedSpelling(
          organizationId,
          text.spellingWords,
          catalog.lexicon,
        );
      if (ev.spelled?.length) {
        text = runTextSearch({
          search: textInput,
          rows: catalog.rows,
          lexicon: catalog.lexicon,
          settings,
          meaningById: ev.meaning,
          spelledNames: ev.spelled,
        });
      }
    }
    return {
      shown: text.pool.slice(0, SHOWN_PER_SEARCH).map((x) => x.id),
      aiSkipped: false,
    };
  }

  private async replayAll(
    organizationId: string,
    cases: ReplayCase[],
    settings: ProductDiscoverySettings,
    evidence: Map<string, Evidence>,
    opts: { aiCheck: boolean },
  ): Promise<{ shown: Map<string, string[]>; aiSkipped: number }> {
    const catalog = await this.discovery.loadCatalog(organizationId);
    const shown = new Map<string, string[]>();
    let aiSkipped = 0;
    // Four at a time: the DB has 2 CPUs and photo replays are one vector query each.
    for (let i = 0; i < cases.length; i += 4) {
      const batch = cases.slice(i, i + 4);
      const out = await Promise.all(
        batch.map((c) => {
          const ev = evidence.get(c.id) || {};
          evidence.set(c.id, ev);
          return this.replayOne(
            organizationId,
            c,
            settings,
            catalog,
            ev,
            opts,
          ).catch((err: any) => {
            this.logger.warn(`replay ${c.id} failed: ${err?.message || err}`);
            return { shown: c.row.shownIds || [], aiSkipped: false };
          });
        }),
      );
      batch.forEach((c, j) => {
        shown.set(c.id, out[j].shown);
        if (out[j].aiSkipped) aiSkipped++;
      });
    }
    return { shown, aiSkipped };
  }

  /**
   * "Re-test": every labelled search with the current settings (before) and with `patch` applied
   * (after; none = the current settings again, to see what labels and learning changed since).
   * Vector-only by default; aiCheck=true also replays the AI photo check (costs, see aiCheckCostUsd).
   */
  async replay(
    organizationId: string,
    actor: DiscoveryActor,
    opts: { patch?: Record<string, unknown>; aiCheck?: boolean } = {},
  ): Promise<ReplayOutput> {
    canLabel(actor);
    const current = await this.discovery.getSettings(organizationId);
    const next = resolveProductDiscoverySettings({
      ...current,
      ...(opts.patch || {}),
    });
    const rows = await this.liveLabels(organizationId);
    const cases = this.cases(rows);
    const evidence = new Map<string, Evidence>();
    const sameItem = await this.sameItem(organizationId);
    // "Before" is what the customers really got when the patch is empty: the stored shown list.
    const before =
      opts.patch && Object.keys(opts.patch).length
        ? (
            await this.replayAll(organizationId, cases, current, evidence, {
              aiCheck: false,
            })
          ).shown
        : new Map(cases.map((c) => [c.id, c.row.shownIds || []]));
    const after = await this.replayAll(organizationId, cases, next, evidence, {
      aiCheck: !!opts.aiCheck,
    });
    const photoCount = cases.filter((c) => c.kind === 'photo').length;
    return {
      change: compareRuns(cases, before, after.shown, sameItem),
      cases: cases.slice(0, 200).map((c) => ({
        labelId: c.id,
        kind: c.kind,
        query: c.row.query,
        before: before.get(c.id) || [],
        after: after.shown.get(c.id) || [],
        expected: c.expected.empty ? null : c.expected.productId,
      })),
      aiCheckSkipped: after.aiSkipped,
      aiCheckCostUsd: Math.round(photoCount * AI_CHECK_COST_USD * 1000) / 1000,
      labelled: cases.length,
    };
  }

  /**
   * "Suggest better settings": replays the labelled set over a small grid of the main knobs
   * (vector-only, cached AI verdicts reused) and returns the best point. Nothing is saved.
   */
  async suggestSettings(organizationId: string, actor: DiscoveryActor) {
    canLabel(actor);
    const current = await this.discovery.getSettings(organizationId);
    const rows = await this.liveLabels(organizationId);
    const cases = this.cases(rows);
    if (cases.length < 10) {
      return {
        enough: false,
        labelled: cases.length,
        needed: 10,
        message: 'Check at least 10 searches first.',
      };
    }
    const sameItem = await this.sameItem(organizationId);
    const evidence = new Map<string, Evidence>();
    const baseShown = (
      await this.replayAll(organizationId, cases, current, evidence, {
        aiCheck: false,
      })
    ).shown;
    const base = accuracyOf(cases, baseShown, sameItem);
    // Photo knobs only change photo searches and text knobs only text searches, so each kind is
    // tuned on its own grid and the best of each are combined (≈18 replays instead of 81).
    const photoCases = cases.filter((c) => c.kind === 'photo');
    const textCases = cases.filter((c) => c.kind === 'text');
    const bestOf = async (list: ReplayCase[], grid: SettingsPatch[]) => {
      const out: Array<{
        patch: SettingsPatch;
        shown: Map<string, string[]>;
        right: number;
        top3: number;
      }> = [];
      for (const point of grid) {
        const s = resolveProductDiscoverySettings({ ...current, ...point });
        const shown = list.length
          ? (
              await this.replayAll(organizationId, list, s, evidence, {
                aiCheck: false,
              })
            ).shown
          : new Map();
        const acc = accuracyOf(list, shown, sameItem);
        out.push({
          patch: point,
          shown,
          right: acc.overall.right,
          top3: acc.photo.top3,
        });
      }
      return out.sort(
        (a, b) =>
          b.right - a.right ||
          b.top3 - a.top3 ||
          patchChanges(current, a.patch) - patchChanges(current, b.patch),
      );
    };
    const photoGrid = await bestOf(
      photoCases,
      settingsGrid({
        photo: photoCases.length > 0,
        text: false,
        aiCheck: current.photoAiCheck,
      }),
    );
    const textGrid = await bestOf(
      textCases,
      settingsGrid({
        photo: false,
        text: textCases.length > 0,
        aiCheck: false,
      }),
    );
    const grid = photoGrid.length * textGrid.length;
    const results: Array<{
      patch: SettingsPatch;
      accuracy: Accuracy;
      score: number;
    }> = [];
    for (const p of photoGrid.slice(0, 3)) {
      for (const t of textGrid.slice(0, 3)) {
        const point = { ...p.patch, ...t.patch };
        const shown = new Map([...p.shown, ...t.shown]);
        const acc = accuracyOf(cases, shown, sameItem);
        results.push({
          patch: patchDiff(current, point),
          accuracy: acc,
          score: gridScore(acc, patchChanges(current, point)),
        });
      }
    }
    results.sort((a, b) => b.score - a.score);
    const best = results[0];
    const better =
      !!best &&
      best.accuracy.overall.right > base.overall.right &&
      Object.keys(best.patch).length > 0;
    return {
      enough: true,
      labelled: cases.length,
      tried: grid,
      current: base,
      best: better ? best : null,
      top: results.slice(0, 5),
      message: better
        ? `These settings get ${best.accuracy.overall.right} of ${cases.length} checked searches right (now ${base.overall.right}).`
        : 'The current settings are already the best of the ones tried.',
    };
  }

  // ─── Versioned saves ─────────────────────────────────────────────────────────────────────────────

  /**
   * Save Product Discovery settings (only the given fields). When a ranking knob changes and there
   * are labels, the labelled searches are replayed first; a change that makes them worse is not
   * saved unless `confirmWorse` is true. Every save is a version with undo.
   */
  async saveSettings(
    organizationId: string,
    actor: DiscoveryActor,
    patch: Record<string, unknown>,
    opts: {
      source?: 'web' | 'mcp' | 'suggest' | 'undo';
      confirmWorse?: boolean;
      note?: string;
    } = {},
  ) {
    canChangeSettings(actor);
    const current = await this.discovery.getSettings(organizationId);
    const next = resolveProductDiscoverySettings({ ...current, ...patch });
    const changedKeys = Object.keys(next).filter(
      (k) =>
        JSON.stringify((next as any)[k]) !==
        JSON.stringify((current as any)[k]),
    );
    if (!changedKeys.length)
      return { saved: false, unchanged: true, settings: current };
    let replay: ReplayOutput | null = null;
    const rankingChange = changedKeys.some((k) =>
      [
        ...TUNABLE_KEYS,
        'synonyms',
        'pinRules',
        'categoryPolicy',
        'colorPolicy',
        'hiddenCategories',
        'photoAiCheck',
        'searchableFields',
        'unpricedItems',
        'inStockOnly',
        'categoryOverrides',
        'patchEmbeddings',
        'photoCrop',
        'browseOrder',
        'budgetFallback',
        'noMatchAction',
      ].includes(k),
    );
    if (rankingChange && (await this.labelCount(organizationId)) > 0) {
      const changed = Object.fromEntries(
        changedKeys.map((k) => [k, (next as any)[k]]),
      );
      replay = await this.replay(
        organizationId,
        { userId: actor.userId, role: 'owner' },
        { patch: changed },
      );
      if (replay.change.worse && !opts.confirmWorse) {
        return {
          saved: false,
          worse: true,
          warning: `This change makes ${replay.change.broke.length} checked searches wrong and fixes ${replay.change.fixed.length}. Save again with confirmWorse to keep it anyway.`,
          replay: this.replaySummary(replay),
        };
      }
    }
    const saved = await this.organizations.updateSettings(
      organizationId,
      {
        productDiscovery: Object.fromEntries(
          changedKeys.map((k) => [k, (next as any)[k]]),
        ),
      },
      {
        source: opts.source || 'web',
        userId: actor.userId,
        note: opts.note ?? null,
        replay: replay ? this.replaySummary(replay) : null,
      },
    );
    this.discovery.dropCatalogCache(organizationId);
    return {
      saved: true,
      changed: changedKeys,
      settings: (saved as any)?.productDiscovery ?? next,
      ...(replay ? { replay: this.replaySummary(replay) } : {}),
    };
  }

  private replaySummary(r: ReplayOutput) {
    return {
      before: r.change.before.overall,
      after: r.change.after.overall,
      photoTop1: {
        before: r.change.before.photo.top1Pct,
        after: r.change.after.photo.top1Pct,
      },
      textRight: {
        before: r.change.before.text.rightPct,
        after: r.change.after.text.rightPct,
      },
      broke: r.change.broke.length,
      fixed: r.change.fixed.length,
      worse: r.change.worse,
      labelled: r.labelled,
    };
  }

  private async labelCount(organizationId: string): Promise<number> {
    const [r] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(productSearchLabels)
      .where(
        and(
          eq(productSearchLabels.organizationId, organizationId),
          isNull(productSearchLabels.undoneAt),
        ),
      );
    return Number(r?.n || 0);
  }

  async listVersions(organizationId: string, limit = 20) {
    const rows = await this.db
      .select()
      .from(productDiscoveryVersions)
      .where(eq(productDiscoveryVersions.organizationId, organizationId))
      .orderBy(desc(productDiscoveryVersions.createdAt))
      .limit(Math.min(100, Math.max(1, limit)));
    return rows.map((r) => {
      const before = r.previous || {};
      const after = r.settings || {};
      const changed = Object.keys(after).filter(
        (k) => JSON.stringify(after[k]) !== JSON.stringify(before[k]),
      );
      return {
        id: r.id,
        createdAt: r.createdAt,
        source: r.source,
        note: r.note,
        changedBy: r.changedBy,
        changed: changed.map((k) => ({
          key: k,
          before: before[k] ?? null,
          after: after[k] ?? null,
        })),
        replay: r.replay,
      };
    });
  }

  /** Undo one save: the settings go back to what they were just before it (saved as a new version). */
  async undoVersion(
    organizationId: string,
    actor: DiscoveryActor,
    versionId: string,
  ) {
    canChangeSettings(actor);
    const [v] = await this.db
      .select()
      .from(productDiscoveryVersions)
      .where(
        and(
          eq(productDiscoveryVersions.id, versionId),
          eq(productDiscoveryVersions.organizationId, organizationId),
        ),
      )
      .limit(1);
    if (!v) throw new NotFoundException('Version not found');
    if (!v.previous)
      throw new BadRequestException('This version has nothing to go back to');
    return this.saveSettings(organizationId, actor, v.previous, {
      source: 'undo',
      confirmWorse: true,
      note: `Undo of the change on ${new Date(v.createdAt).toISOString().slice(0, 16).replace('T', ' ')}`,
    });
  }

  // ─── Catalog health ──────────────────────────────────────────────────────────────────────────────

  async catalogHealth(organizationId: string): Promise<
    CatalogHealth & {
      vectors: Awaited<
        ReturnType<ProductEmbeddingService['vectorModelCoverage']>
      >;
    }
  > {
    const { lexicon } = await this.discovery.loadCatalog(organizationId);
    const raw = (await this.db.execute(sql`
      SELECT p.id, p.name, p.base_price, p.type,
        p.metadata->>'color' AS color,
        coalesce(pc.name, p.metadata->>'category_name') AS category_name,
        jsonb_array_length(p.images) > 0 AS has_photo,
        EXISTS (SELECT 1 FROM product_embeddings e WHERE e.product_id = p.id AND e.kind = 'text') AS has_text,
        EXISTS (SELECT 1 FROM product_embeddings e WHERE e.product_id = p.id AND e.kind = 'image') AS has_image,
        EXISTS (SELECT 1 FROM product_variety_profiles vp WHERE vp.organization_id = p.organization_id AND vp.variety_key = p.variety_key) AS has_profile
      FROM products p
      LEFT JOIN product_categories pc ON pc.id = p.category_id
      WHERE p.organization_id = ${organizationId} AND p.is_active AND p.deleted_at IS NULL
      LIMIT 5000
    `)) as any[];
    const rows: HealthRow[] = raw.map((r) => ({
      id: String(r.id),
      name: String(r.name || ''),
      categoryName: r.category_name ?? null,
      basePrice: r.base_price,
      color: r.color ?? null,
      hasPhoto: !!r.has_photo,
      hasTextVector: !!r.has_text,
      hasPhotoVector: !!r.has_image,
      hasProfile: !!r.has_profile,
      type: r.type ?? null,
    }));
    const [health, vectors] = await Promise.all([
      Promise.resolve(catalogHealth(rows, lexicon)),
      this.embeddings.vectorModelCoverage(organizationId),
    ]);
    return { ...health, vectors };
  }

  /**
   * One-click fixes from the health card. build_vectors queues missing profiles and text vectors;
   * merge_spelling renames the other spellings to the kept one (preview unless confirm);
   * set_category moves one item; reindex_model re-embeds vectors not on the current model.
   */
  async fixCatalogHealth(
    organizationId: string,
    actor: DiscoveryActor,
    input: {
      action: string;
      keep?: string;
      from?: string[];
      productId?: string;
      category?: string;
      confirm?: boolean;
    },
  ) {
    canChangeSettings(actor);
    switch (input.action) {
      case 'build_vectors': {
        const profiles =
          await this.embeddings.backfillProfilesForOrg(organizationId);
        const photos = await this.embeddings.enqueueMorePhotos(organizationId);
        return {
          action: input.action,
          queued: profiles.products,
          photos: photos.products,
        };
      }
      case 'reindex_model': {
        const products_ =
          await this.embeddings.enqueueReindexForModel(organizationId);
        const labels = await this.reembedLabels(organizationId);
        return { action: input.action, ...products_, labels };
      }
      case 'index_patches':
        return {
          action: input.action,
          ...(await this.embeddings.enqueuePatches(organizationId)),
        };
      case 'remove_patches':
        return {
          action: input.action,
          removed: await this.embeddings.deletePatches(organizationId),
        };
      case 'merge_spelling': {
        const keep = (input.keep || '').trim();
        const from = (input.from || [])
          .map((f) => f.trim())
          .filter((f) => f && f.toLowerCase() !== keep.toLowerCase());
        if (!keep || !from.length)
          throw new BadRequestException(
            'Give keep (the spelling to keep) and from (the spellings to rename)',
          );
        const { rows } = await this.discovery.loadCatalog(organizationId);
        const keys = new Set(from.map((f) => varietyKey(f)));
        const hits = rows.filter((r) => keys.has(varietyKey(r.name)));
        const changes = hits
          .map((r) => {
            const source =
              from.find((f) => varietyKey(f) === varietyKey(r.name)) || from[0];
            return {
              id: r.id,
              before: r.name,
              after: renameSpelling(r.name, source, keep),
            };
          })
          .filter((c) => c.after !== c.before);
        if (!input.confirm)
          return { action: input.action, preview: true, changes };
        for (const c of changes) {
          await this.db
            .update(products)
            .set({ name: c.after, updatedAt: new Date() })
            .where(
              and(
                eq(products.id, c.id),
                eq(products.organizationId, organizationId),
              ),
            );
        }
        this.discovery.dropCatalogCache(organizationId);
        return { action: input.action, renamed: changes.length, changes };
      }
      case 'set_category': {
        if (!input.productId || !input.category)
          throw new BadRequestException('Give productId and category');
        const [cat] = await this.db
          .select({ id: productCategories.id, name: productCategories.name })
          .from(productCategories)
          .where(
            and(
              eq(productCategories.organizationId, organizationId),
              isNull(productCategories.deletedAt),
              sql`lower(${productCategories.name}) = ${input.category.toLowerCase()}`,
            ),
          )
          .limit(1);
        if (!cat) throw new BadRequestException('Category not found');
        const res = await this.db
          .update(products)
          .set({ categoryId: cat.id, updatedAt: new Date() })
          .where(
            and(
              eq(products.id, input.productId),
              eq(products.organizationId, organizationId),
            ),
          )
          .returning({ id: products.id });
        if (!res.length) throw new NotFoundException('Product not found');
        this.discovery.dropCatalogCache(organizationId);
        await this.embeddings
          .enqueueTextReembed(organizationId, input.productId)
          .catch(() => {});
        return {
          action: input.action,
          productId: input.productId,
          category: cat.name,
        };
      }
      default:
        throw new BadRequestException(
          'action must be build_vectors, reindex_model, index_patches, remove_patches, merge_spelling or set_category',
        );
    }
  }

  /** Labelled customer photos made with an older model get a new vector on the current one. */
  private async reembedLabels(organizationId: string): Promise<number> {
    const model = await this.embeddings.currentModel(organizationId);
    const rows = await this.db
      .select()
      .from(productSearchLabels)
      .where(
        and(
          eq(productSearchLabels.organizationId, organizationId),
          isNull(productSearchLabels.undoneAt),
          isNotNull(productSearchLabels.imageRef),
          sql`coalesce(${productSearchLabels.embeddingModel}, '') <> ${model}`,
        ),
      )
      .limit(REPLAY_LIMIT);
    let done = 0;
    for (const r of rows) {
      const v = await this.discovery
        .customerImageVector(organizationId, r.imageRef!)
        .catch(() => null);
      if (!v) continue;
      await this.db
        .update(productSearchLabels)
        .set({ queryEmbedding: v.vector, embeddingModel: v.model })
        .where(eq(productSearchLabels.id, r.id));
      if (
        r.correctProductId &&
        (r.verdict === 'right' || r.verdict === 'wrong_product')
      ) {
        await this.embeddings
          .upsertLabelVector(
            organizationId,
            r.correctProductId,
            r.id,
            v.vector,
            v.model,
          )
          .catch(() => {});
      }
      done++;
    }
    return done;
  }

  // ─── Synonyms from weak searches ─────────────────────────────────────────────────────────────────

  /**
   * Words customers used in weak searches (closest / nothing found / colour relaxed, 30 days),
   * read by one small AI call against the catalog's own names and categories. Nothing is saved:
   * each suggestion is accepted with one click (update_product_discovery_settings synonyms).
   */
  async suggestSynonyms(organizationId: string, actor: DiscoveryActor) {
    canLabel(actor);
    const settings = await this.discovery.getSettings(organizationId);
    const { lexicon } = await this.discovery.loadCatalog(organizationId);
    const rows = (await this.db.execute(sql`
      SELECT lower(trim(query)) AS q, count(*)::int AS n
      FROM product_search_logs
      WHERE organization_id = ${organizationId} AND source = 'ai_chat'
        AND outcome IN (${sql.join(
          WEAK_OUTCOMES.map((o) => sql`${o}`),
          sql`, `,
        )})
        AND length(trim(query)) BETWEEN 3 AND 80
        AND created_at > now() - interval '30 days'
      GROUP BY 1 ORDER BY 2 DESC LIMIT 30
    `)) as any[];
    const known = new Set(settings.synonyms.map((s) => s.term));
    const asked = rows
      .map((r) => ({ q: String(r.q), n: Number(r.n) }))
      .filter((r) => !known.has(r.q));
    if (!asked.length) return { suggestions: [], weakSearches: 0 };
    const names = [
      ...lexicon.categories.map((c) => c.name),
      ...lexicon.varieties.map((v) => v.name),
    ].slice(0, 600);
    const prompt = [
      'Customers of a business searched with the phrases below and the search found nothing good.',
      `The business catalog uses these names: ${names.join('; ')}.`,
      'For each phrase, if it is a spelling, Hindi / Hinglish word, short form or trade name for one catalog name, map it.',
      'Map the shortest customer word that carries the meaning (e.g. "safed" → "White"), not whole sentences. Skip phrases with no clear match.',
      `Phrases: ${asked.map((a) => `"${a.q}"`).join(', ')}`,
      'Reply with JSON only: {"synonyms": [{"term": "<customer word>", "means": "<catalog name exactly as listed>"}]}',
    ].join('\n');
    try {
      const text = await this.discovery.askSmallModel(
        organizationId,
        prompt,
        settings.spellingModel,
        SYNONYM_TIMEOUT_MS,
      );
      const parsed = JSON.parse(
        text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1),
      ) as { synonyms?: unknown };
      const canon = new Map(names.map((n) => [n.toLowerCase(), n]));
      const out: Array<{ term: string; means: string; searches: number }> = [];
      for (const s of Array.isArray(parsed.synonyms) ? parsed.synonyms : []) {
        const term = String(s?.term || '')
          .trim()
          .toLowerCase()
          .slice(0, 80);
        const means = canon.get(
          String(s?.means || '')
            .trim()
            .toLowerCase(),
        );
        if (!term || !means || known.has(term) || term === means.toLowerCase())
          continue;
        const searches = asked
          .filter((a) => a.q.includes(term))
          .reduce((n, a) => n + a.n, 0);
        out.push({ term, means, searches });
      }
      return {
        suggestions: out.slice(0, 20),
        weakSearches: asked.reduce((n, a) => n + a.n, 0),
      };
    } catch (err: any) {
      this.logger.warn(`synonym suggestions failed: ${err?.message || err}`);
      return {
        suggestions: [],
        weakSearches: asked.reduce((n, a) => n + a.n, 0),
        error: 'The AI could not read the searches. Try again later.',
      };
    }
  }

  // ─── Monitoring ──────────────────────────────────────────────────────────────────────────────────

  async weeklyTrend(organizationId: string, weeks = 8) {
    const settings = await this.discovery.getSettings(organizationId);
    const points = await productSearchWeeklyTrend(
      this.db as any,
      organizationId,
      weeks,
    );
    return {
      weeks: points,
      drops: detectDrops(points, settings.alertDropPoints),
      alertOnDrop: settings.alertOnDrop,
    };
  }

  // ─── Photo accuracy measurement ──────────────────────────────────────────────────────────────────

  /**
   * Photo search measured without customer labels: each sampled product's second photo is the
   * query (its own vector and its own crops are left out) and we see whether the product, or another
   * lot of the same item, comes first / in the top 3. Free: the vectors are already in the DB.
   * With patches=true the same is measured with patch vectors included, so "keep patches?" is a number.
   */
  async measurePhotoSearch(
    organizationId: string,
    actor: DiscoveryActor,
    opts: { sample?: number } = {},
  ) {
    canLabel(actor);
    const sample = Math.min(200, Math.max(10, opts.sample ?? 80));
    const settings = await this.discovery.getSettings(organizationId);
    const model = await this.embeddings.currentModel(organizationId);
    const queries = (await this.db.execute(sql`
      SELECT e.product_id, e.embedding::text AS v
      FROM product_embeddings e JOIN products p ON p.id = e.product_id
      WHERE e.organization_id = ${organizationId} AND e.kind = 'image:1'
        AND p.is_active AND p.deleted_at IS NULL
        AND (e.model IS NULL OR e.model = ${model})
      ORDER BY md5(e.product_id::text) LIMIT ${sample}
    `)) as any[];
    const [hasPatches] = (await this.db.execute(sql`
      SELECT EXISTS (SELECT 1 FROM product_embeddings WHERE organization_id = ${organizationId} AND kind LIKE 'patch:%') AS yes
    `)) as any[];
    const sameItem = await this.sameItem(organizationId);
    const run = async (includePatches: boolean) => {
      let top1 = 0;
      let top3 = 0;
      let top1Lot = 0;
      for (const q of queries) {
        const vector = JSON.parse(String(q.v)) as number[];
        const productId = String(q.product_id);
        const hits = await this.embeddings.searchByPhotoVectors(
          organizationId,
          [vector],
          10,
          2,
          {
            includePatches,
            includeLabels: false,
            excludeProductKinds: { productId, kinds: ['image:1', 'patch:1:%'] },
          },
        );
        const ids = hits.map((h) => h.productId);
        const want = sameItem(productId);
        const byItem = ids.findIndex((id) => sameItem(id) === want);
        if (ids[0] === productId) top1Lot++;
        if (byItem === 0) top1++;
        if (byItem >= 0 && byItem < 3) top3++;
      }
      const n = queries.length;
      const p = (x: number) => (n ? Math.round((x / n) * 1000) / 10 : null);
      return {
        queries: n,
        top1,
        top3,
        sameLotTop1: top1Lot,
        top1Pct: p(top1),
        top3Pct: p(top3),
        sameLotTop1Pct: p(top1Lot),
      };
    };
    const base = await run(false);
    const patches = hasPatches?.yes ? await run(true) : null;
    return {
      method:
        'Self-retrieval: the second photo of each sampled product searches the catalog without its own vectors.',
      model,
      base,
      patches,
      patchesHelp: patches
        ? patches.top1 > base.top1
          ? 'yes'
          : patches.top1 === base.top1
            ? 'same'
            : 'no'
        : null,
      patchSetting: settings.patchEmbeddings,
      note: patches
        ? null
        : 'No patch vectors yet: switch on patch embeddings and index them (index_patches), then measure again.',
      cropCostPerPhotoUsd: CROP_COST_USD,
    };
  }
}
