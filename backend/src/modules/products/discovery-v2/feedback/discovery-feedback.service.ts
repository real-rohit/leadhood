import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, eq, isNull, sql } from 'drizzle-orm';
import {
  resolveTeamDataScope,
  sqlAssignedToTeam,
} from '../../../../core/auth/rbac/scope.util.js';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { conversations } from '../../../../core/database/schema/conversations.js';
import type {
  DiscoveryFeedbackPairRow,
  DiscoveryFeedbackProposalRow,
  DiscoveryFeedbackRow,
  DiscoveryFeedbackSearchRow,
  FeedbackVerdict,
  ProposalKind,
  ProposalStatus,
  ShownLot,
} from '../../../../core/database/schema/discovery_feedback.js';
import { leads } from '../../../../core/database/schema/leads.js';
import { CatalogKnowledgeService } from '../../catalog-knowledge/catalog-knowledge.service.js';
import { ProductsService } from '../../products.service.js';
import { TruthCardService } from '../../truth-card/truth-card.service.js';
import type { TruthActor } from '../../truth-card/truth-card.types.js';
import { DiscoveryV2Repository } from '../discovery-v2.repository.js';
import { DiscoveryV2Service } from '../discovery-v2.service.js';
import type {
  DiscoveryV2Input,
  DiscoveryV2Result,
  Requirement,
} from '../discovery-v2.types.js';
import { differenceText, evaluateLot } from '../lot-match.util.js';
import {
  dateLabel,
  roleWord,
  type StepOutcome,
  type StepPair,
} from './correction-step.util.js';
import {
  DiscoveryFeedbackRepository,
  isUuid,
  type NewPair,
} from './discovery-feedback.repository.js';
import {
  appliesWithoutApproval,
  canDecide,
  canGiveFeedback,
  canReadQueue,
  mergeFeedbackSettings,
  resolveFeedbackSettings,
  type DiscoveryFeedbackSettings,
} from './feedback-settings.util.js';
import { buildCase, caseIdFor } from './golden-case.util.js';
import {
  photoVerdictPort,
  type PhotoVerdictEvent,
} from './photo-verdict.port.js';
import { requestKey } from './request-key.util.js';
import { isAiMessage } from './signals.util.js';

export interface FeedbackActor {
  userId: string | null;
  role: string;
  grantedPermissions?: string[];
  via: 'web' | 'mcp' | 'app' | 'job';
}

export const VERDICTS: FeedbackVerdict[] = [
  'right',
  'wrong',
  'not_have',
  'not_request',
];
const KINDS: ProposalKind[] = [
  'pair',
  'alias',
  'not_stocked',
  'truth_value',
  'miss',
  'evidence',
];
const STATUSES: ProposalStatus[] = [
  'pending',
  'approved',
  'rejected',
  'undone',
];

export interface GiveInput {
  searchId?: string;
  messageId?: string;
  conversationId?: string;
  verdict: string;
  correctProductId?: string | null;
  wrongProductIds?: string[];
  note?: string | null;
  attributeFix?: { productId?: string; key?: string; value?: unknown } | null;
}

export interface DecideInput {
  decision: string;
  note?: string | null;
  /** Approve with a change: another right lot, other alias / name words, another card value. */
  edit?: {
    correctProductId?: string;
    alias?: string;
    name?: string;
    value?: unknown;
  } | null;
}

export interface TeachInput {
  /** show = "when someone asks X, show Y"; means = "X means these lots". */
  mode: string;
  request: string;
  productIds: string[];
  note?: string | null;
}

export interface Effect {
  kind: string;
  id: string | null;
  status: string;
  title: string;
}

const MATCH_WINDOW_MS = 15 * 60_000;
const cap = (s: unknown, n: number) =>
  typeof s === 'string' ? s.trim().slice(0, n) : '';

/**
 * Teach product search (chat brain v3, package D5). One tap under an AI product suggestion becomes
 * request ↔ lot pairs for the correction step, an alias or not-stocked draft in catalog knowledge
 * (D2), a truth-card suggestion (D1) and, once accepted, a permanent discovery test case (D6).
 * Feedback from the roles in autoApplyRoles applies at once; everything else (and every automatic
 * signal) waits in the corrections queue for the owner or an admin. Shared by REST and MCP, so every
 * permission check lives here. Reaches D1, D2 and engine v2 through ModuleRef (no import cycle).
 */
@Injectable()
export class DiscoveryFeedbackService {
  private readonly logger = new Logger(DiscoveryFeedbackService.name);
  /** Active pairs per org for the correction step (short cache, dropped on every change). */
  private pairCache = new Map<string, { at: number; pairs: StepPair[] }>();

  constructor(
    private readonly repo: DiscoveryFeedbackRepository,
    private readonly database: DatabaseService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private lazy<T>(cls: abstract new (...args: any[]) => T): T | null {
    try {
      return this.moduleRef.get(cls as any, { strict: false });
    } catch {
      return null;
    }
  }

  private get knowledge() {
    return this.lazy(CatalogKnowledgeService);
  }
  private get truth() {
    return this.lazy(TruthCardService);
  }

  // ── settings ─────────────────────────────────────────────────────────

  async settings(
    organizationId: string,
  ): Promise<
    DiscoveryFeedbackSettings & { engineV2: boolean; active: boolean }
  > {
    const s = await this.repo.orgSettings(organizationId);
    const fb = resolveFeedbackSettings(s.discoveryFeedback);
    const engineV2 = (s.discoveryV2 as any)?.enabled === true;
    return { ...fb, engineV2, active: engineV2 && fb.enabled };
  }

  async getSettings(organizationId: string, actor: FeedbackActor) {
    const s = await this.settings(organizationId);
    return {
      ...s,
      you: {
        role: actor.role,
        canGive: s.active && canGiveFeedback(s, actor.role),
        appliesAtOnce: appliesWithoutApproval(s, actor.role),
        canDecide: canDecide(actor.role),
        canReadQueue: canReadQueue(actor.role),
        canChangeSettings: canDecide(actor.role),
      },
    };
  }

  async updateSettings(
    organizationId: string,
    actor: FeedbackActor,
    patch: Record<string, unknown>,
  ) {
    if (!canDecide(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can change search teaching settings',
      );
    const saved = (await this.repo.orgSettings(organizationId))
      .discoveryFeedback;
    const next = mergeFeedbackSettings(saved, patch);
    await this.repo.saveSettings(
      organizationId,
      next as unknown as Record<string, unknown>,
    );
    await this.repo.audit(organizationId, {
      itemKind: 'settings',
      itemId: organizationId,
      action: 'update',
      actorId: actor.userId,
      actorRole: actor.role,
      via: actor.via,
      detail: { patch },
    });
    this.pairCache.delete(organizationId);
    return this.getSettings(organizationId, actor);
  }

  // ── correction step input ─────────────────────────────────────────────

  /** Active pairs for the correction step (60 s cache). */
  async stepPairs(organizationId: string): Promise<StepPair[]> {
    const hit = this.pairCache.get(organizationId);
    if (hit && Date.now() - hit.at < 60_000) return hit.pairs;
    const rows = await this.repo.activePairs(organizationId);
    const pairs: StepPair[] = rows.map((r) => ({
      id: r.id,
      productId: r.productId,
      polarity: r.polarity,
      requestKey: r.requestKey,
      requestText: r.requestText,
      role: r.approvedRole || r.createdRole,
      at: r.approvedAt || r.createdAt,
    }));
    this.pairCache.set(organizationId, { at: Date.now(), pairs });
    return pairs;
  }

  private changed(organizationId: string) {
    this.pairCache.delete(organizationId);
  }

  /** Engine wrapper: store what an AI chat search showed (only source ai_chat with a conversation). */
  async recordSearch(
    input: DiscoveryV2Input,
    result: DiscoveryV2Result,
    step: StepOutcome | null,
  ) {
    const org = input.organizationId;
    if (!isUuid(input.conversationId)) return null;
    const constraints = result.trace?.requirement?.constraints ?? [];
    const terms = [
      ...constraints
        .filter((c) => c.kind === 'term')
        .map((c: any) => String(c.term)),
      ...(result.notStocked ?? []).map((n) => n.name),
    ]
      .filter(Boolean)
      .slice(0, 4);
    const musts = constraints
      .filter(
        (c: any) =>
          c.kind === 'facet' &&
          c.level === 'must' &&
          c.standing === 'said' &&
          !c.negate,
      )
      .map((c: any) => ({
        key: String(c.key),
        values: (c.values as string[]).slice(0, 4),
      }));
    const shown: ShownLot[] = (result.lots ?? []).slice(0, 8).map((l) => ({
      productId: l.productId,
      name: l.name,
      photo: l.photos?.[0]?.url ?? null,
      verdict: l.verdict,
    }));
    const context = input.conversation?.length
      ? input.conversation
          .slice(-6)
          .map((l) => ({ who: l.who, text: String(l.text).slice(0, 400) }))
      : await this.repo.chatBefore(org, input.conversationId, new Date(), 6);
    const askedFor = cap(result.askedFor || input.query, 300);
    return this.repo.insertSearch(org, {
      conversationId: input.conversationId,
      query: cap(input.query, 300),
      askedFor,
      requestKey: requestKey(askedFor || input.query),
      requirement: (result.requirement ?? []).slice(0, 12),
      terms,
      musts,
      answerType: result.answerType,
      shownIds: shown.map((s) => s.productId),
      shown,
      context,
      photoRef: photoRefOf(input),
      step: step?.changed
        ? {
            pairIds: step.pairIds,
            lines: step.lines,
            promoted: step.promoted,
            inserted: step.inserted,
            demoted: step.demoted,
          }
        : null,
    });
  }

  // ── access ───────────────────────────────────────────────────────────

  /** Owners and admins see every chat; a manager the team's; an agent only chats assigned to them. */
  async assertCanSeeConversation(
    organizationId: string,
    actor: FeedbackActor,
    conversationId: string | null,
  ) {
    if (canDecide(actor.role)) return;
    if (!actor.userId)
      throw new ForbiddenException('Sign in to give search feedback');
    if (!conversationId)
      throw new ForbiddenException('This search is not from one of your chats');
    const db: any = this.database.db;
    const team = await resolveTeamDataScope(db, organizationId, {
      userId: actor.userId,
      role: actor.role,
    });
    const assigned = sqlAssignedToTeam(
      team,
      sql`COALESCE(${leads.assignedUserId}, ${conversations.assignedUserId})`,
    );
    const [hit] = await db
      .select({ id: conversations.id })
      .from(conversations)
      .leftJoin(
        leads,
        and(eq(leads.id, conversations.activeLeadId), isNull(leads.deletedAt)),
      )
      .where(
        and(
          eq(conversations.id, conversationId),
          eq(conversations.organizationId, organizationId),
          assigned,
        ),
      )
      .limit(1);
    if (!hit) throw new ForbiddenException('This chat is not yours');
  }

  // ── suggestions shown in a chat (for the buttons) ─────────────────────

  async suggestions(
    organizationId: string,
    actor: FeedbackActor,
    conversationId: string,
  ) {
    if (!isUuid(conversationId))
      throw new BadRequestException('conversationId must be a uuid');
    const s = await this.settings(organizationId);
    const base = {
      active: s.active,
      canGive: s.active && canGiveFeedback(s, actor.role),
      undoSeconds: s.undoSeconds,
    };
    if (!s.active || !base.canGive) return { ...base, items: [] };
    await this.assertCanSeeConversation(organizationId, actor, conversationId);
    const searches = (
      await this.repo.searchesForConversation(organizationId, conversationId)
    ).reverse();
    if (!searches.length) return { ...base, items: [] };
    const from = new Date(searches[0].createdAt.getTime() - 60_000);
    const to = new Date(
      searches[searches.length - 1].createdAt.getTime() + MATCH_WINDOW_MS,
    );
    const msgs = await this.repo.messagesBetween(
      organizationId,
      conversationId,
      from,
      to,
    );
    const pairs = matchSearchesToMessages(
      searches,
      msgs
        .filter((m: any) => isAiMessage(String(m.senderType), m.metadata))
        .map((m: any) => ({
          id: String(m.id),
          createdAt: new Date(m.createdAt),
        })),
    );
    const fbs = await this.repo.feedbackForSearches(
      organizationId,
      [...pairs.values()].map((x) => x.id),
    );
    const names = await this.repo.productNames(
      organizationId,
      fbs.map((f) => f.correctProductId).filter((x): x is string => !!x),
    );
    const items = [...pairs.entries()].map(([messageId, search]) => {
      const f = fbs.find((x) => x.searchId === search.id) ?? null;
      return {
        messageId,
        searchId: search.id,
        askedFor: search.askedFor || search.query,
        answerType: search.answerType,
        shown: search.shown,
        corrected: !!search.step,
        feedback: f ? this.feedbackView(f, actor, s, names) : null,
      };
    });
    return { ...base, items };
  }

  private feedbackView(
    f: DiscoveryFeedbackRow,
    actor: FeedbackActor,
    s: DiscoveryFeedbackSettings,
    names: Map<string, string>,
  ) {
    const mine = !!actor.userId && f.givenBy === actor.userId;
    const undoUntil = new Date(f.createdAt.getTime() + s.undoSeconds * 1000);
    return {
      id: f.id,
      verdict: f.verdict,
      correctProductId: f.correctProductId,
      correctName: f.correctProductId
        ? (names.get(f.correctProductId) ?? null)
        : null,
      givenRole: f.givenRole,
      mine,
      applied: f.applied,
      at: f.createdAt.toISOString(),
      undoUntil:
        mine && undoUntil.getTime() > Date.now()
          ? undoUntil.toISOString()
          : null,
    };
  }

  /** Product picker for "Wrong, it is this one": live products by name, with a photo. */
  async pickProducts(organizationId: string, q: string) {
    const ids = await this.repo.findProductIds(organizationId, q || '', 20);
    const products = this.lazy(ProductsService);
    const full: any[] =
      products && ids.length
        ? await products.findManyByIds(organizationId, ids)
        : [];
    const byId = new Map(full.map((p) => [String(p.id), p]));
    return ids
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((p: any) => {
        const first = Array.isArray(p.images) ? p.images[0] : null;
        return {
          id: String(p.id),
          name: String(p.name),
          photo: typeof first === 'string' ? first : (first?.url ?? null),
          category: p.category?.name ?? p.categoryName ?? null,
          price: p.basePrice != null ? Number(p.basePrice) : null,
          unit: p.unit ?? null,
        };
      });
  }

  // ── give feedback ─────────────────────────────────────────────────────

  async give(organizationId: string, actor: FeedbackActor, input: GiveInput) {
    const s = await this.settings(organizationId);
    if (!s.active)
      throw new BadRequestException('Search teaching is off for this business');
    if (!canGiveFeedback(s, actor.role))
      throw new ForbiddenException('You cannot give search feedback');
    const verdict = input.verdict as FeedbackVerdict;
    if (!VERDICTS.includes(verdict))
      throw new BadRequestException(
        'verdict must be right, wrong, not_have or not_request',
      );
    let search: DiscoveryFeedbackSearchRow | null = null;
    if (input.searchId)
      search = await this.repo.getSearch(organizationId, input.searchId);
    else if (input.messageId && input.conversationId) {
      const view = await this.suggestions(
        organizationId,
        actor,
        input.conversationId,
      );
      const it = view.items.find((i) => i.messageId === input.messageId);
      if (it) search = await this.repo.getSearch(organizationId, it.searchId);
    }
    if (!search)
      throw new NotFoundException('No product search found for this message');
    await this.assertCanSeeConversation(
      organizationId,
      actor,
      search.conversationId,
    );

    let correct: string | null = null;
    if (verdict === 'wrong') {
      if (!isUuid(input.correctProductId))
        throw new BadRequestException('Pick the right product');
      const live = await this.repo.liveProductIds(organizationId, [
        input.correctProductId,
      ]);
      if (!live.size)
        throw new BadRequestException('That product is not in this catalog');
      correct = input.correctProductId;
    } else if (verdict === 'right') {
      const pick = isUuid(input.correctProductId)
        ? input.correctProductId
        : search.shownIds[0];
      if (!pick)
        throw new BadRequestException('Nothing was shown to mark as right');
      if (!search.shownIds.includes(pick))
        throw new BadRequestException(
          'Pick one of the products that were shown',
        );
      correct = pick;
    }
    const wrongIds =
      verdict === 'wrong' || verdict === 'not_have'
        ? (Array.isArray(input.wrongProductIds) && input.wrongProductIds.length
            ? input.wrongProductIds.filter((id) => search.shownIds.includes(id))
            : search.shownIds
          ).filter((id) => id !== correct)
        : [];
    let attributeFix: {
      productId: string;
      key: string;
      value: unknown;
    } | null = null;
    if (
      input.attributeFix &&
      isUuid(input.attributeFix.productId) &&
      typeof input.attributeFix.key === 'string'
    ) {
      const pid = input.attributeFix.productId;
      if (pid !== correct && !search.shownIds.includes(pid))
        throw new BadRequestException(
          'The card to fix must be a shown or the right product',
        );
      attributeFix = {
        productId: pid,
        key: input.attributeFix.key.slice(0, 60),
        value: input.attributeFix.value ?? null,
      };
    }
    const applies = appliesWithoutApproval(s, actor.role);
    const fb = await this.repo.insertFeedback(organizationId, {
      searchId: search.id,
      messageId: isUuid(input.messageId) ? input.messageId : null,
      conversationId: search.conversationId,
      verdict,
      correctProductId: correct,
      wrongProductIds: wrongIds,
      attributeFix,
      note: cap(input.note, 500) || null,
      givenBy: actor.userId,
      givenRole: actor.role,
      via: actor.via === 'job' ? 'web' : actor.via,
      applied: applies,
    });
    await this.repo.audit(organizationId, {
      itemKind: 'feedback',
      itemId: fb.id,
      action: 'give',
      actorId: actor.userId,
      actorRole: actor.role,
      via: actor.via,
      detail: { verdict, correct, wrongIds, applies },
    });
    const effects = await this.effectsOf(
      organizationId,
      actor,
      fb,
      search,
      applies,
    );
    this.changed(organizationId);
    await this.photoVerdict(
      organizationId,
      search,
      fb,
      'given',
      applies,
      actor.role,
    );
    return {
      feedback: this.feedbackView(
        fb,
        actor,
        s,
        await this.repo.productNames(organizationId, correct ? [correct] : []),
      ),
      appliedAtOnce: applies,
      effects,
    };
  }

  private pairRow(
    key: string,
    text: string,
    productId: string,
    polarity: 'positive' | 'negative',
    actor: FeedbackActor,
    active: boolean,
    extra: Partial<NewPair> = {},
  ): Omit<NewPair, 'organizationId'> {
    return {
      requestKey: key,
      requestText: text.slice(0, 300),
      productId,
      polarity,
      status: active ? 'active' : 'pending',
      source: 'feedback',
      createdBy: actor.userId,
      createdRole: actor.role,
      ...(active
        ? {
            approvedBy: actor.userId,
            approvedRole: actor.role,
            approvedAt: new Date(),
          }
        : {}),
      ...extra,
    };
  }

  private catalogActor(actor: FeedbackActor, asJob: boolean) {
    return {
      userId: actor.userId,
      role: asJob ? 'owner' : actor.role,
      grantedPermissions: actor.grantedPermissions ?? [],
      via: asJob ? 'job' : actor.via === 'mcp' ? 'mcp' : 'web',
    };
  }

  /** What one feedback changes. Returns a line per created item. */
  private async effectsOf(
    org: string,
    actor: FeedbackActor,
    fb: DiscoveryFeedbackRow,
    search: DiscoveryFeedbackSearchRow,
    applies: boolean,
  ): Promise<Effect[]> {
    const effects: Effect[] = [];
    const text = search.askedFor || search.query;
    const key = search.requestKey || requestKey(text);
    const names = await this.repo.productNames(org, [
      ...(fb.correctProductId ? [fb.correctProductId] : []),
      ...fb.wrongProductIds,
    ]);
    const nm = (id: string | null) =>
      id ? (names.get(id) ?? 'a product') : '';
    const base = {
      feedbackId: fb.id,
      searchId: search.id,
      conversationId: search.conversationId,
      requestKey: key,
      requestText: text.slice(0, 300),
      origin: 'feedback' as const,
      proposedBy: actor.userId,
      proposedRole: actor.role,
      evidence: {
        context: search.context,
        shown: search.shown,
        note: fb.note,
        verdict: fb.verdict,
      },
      ...(applies
        ? {
            status: 'approved' as const,
            decidedBy: actor.userId,
            decidedRole: actor.role,
            decidedAt: new Date(),
          }
        : {}),
    };

    // 1. Pairs for ranking (always stored; active at once only for auto-apply roles).
    const rows: Array<Omit<NewPair, 'organizationId'>> = [];
    if (key) {
      if (
        (fb.verdict === 'right' || fb.verdict === 'wrong') &&
        fb.correctProductId
      )
        rows.push(
          this.pairRow(
            key,
            text,
            fb.correctProductId,
            'positive',
            actor,
            applies,
            { feedbackId: fb.id },
          ),
        );
      for (const id of fb.wrongProductIds)
        rows.push(
          this.pairRow(key, text, id, 'negative', actor, applies, {
            feedbackId: fb.id,
          }),
        );
    }
    const pairs = await this.repo.insertPairs(org, rows);
    if (pairs.length) {
      const pos = pairs.find((p) => p.polarity === 'positive');
      const p = await this.repo.insertProposal(org, {
        ...base,
        kind: 'pair',
        title: pos
          ? `When someone asks "${text}", show ${nm(pos.productId)}${pairs.length > 1 ? ` and move ${pairs.length - 1} shown lot(s) down` : ''}`
          : `"${text}": the ${pairs.length} shown lot(s) are wrong`,
        payload: {
          pairIds: pairs.map((x) => x.id),
          positiveProductId: pos?.productId ?? null,
          negativeProductIds: pairs
            .filter((x) => x.polarity === 'negative')
            .map((x) => x.productId),
        },
        effect: applies
          ? { pairIds: pairs.map((x) => x.id), lines: ['Search uses this now'] }
          : {},
      });
      if (p) {
        await this.repo.setPairProposal(
          org,
          pairs.map((x) => x.id),
          p.id,
        );
        effects.push({
          kind: 'pair',
          id: p.id,
          status: p.status,
          title: p.title,
        });
      }
    }

    // 2. A name the customer used → alias proposal (catalog knowledge, D2).
    if (fb.verdict === 'wrong' && fb.correctProductId && this.knowledge) {
      for (const term of search.terms.slice(0, 2)) {
        const e = await this.aliasDraft(
          org,
          actor,
          term,
          fb.correctProductId,
          applies,
          base,
          nm(fb.correctProductId),
        );
        if (e) effects.push(e);
      }
    }

    // 3. "We do not have this" → not-stocked draft (D2).
    if (fb.verdict === 'not_have' && this.knowledge) {
      const name = cap(search.terms[0] || text, 80);
      if (name) {
        let d2: any = null;
        let note: string | null = null;
        try {
          d2 = await this.knowledge.createEntry(
            org,
            this.catalogActor(actor, true) as any,
            { name, answerMode: 'do_not_have' },
            {
              source: 'learned',
              evidence: { feedbackId: fb.id, searchId: search.id },
            },
          );
        } catch (e: any) {
          note = e?.message || String(e);
        }
        let approved = false;
        if (d2 && applies && canDecide(actor.role)) {
          try {
            await this.knowledge.review(
              org,
              this.catalogActor(actor, false) as any,
              'entry',
              d2.id,
              'approve',
            );
            approved = true;
          } catch (e: any) {
            note = e?.message || String(e);
          }
        }
        const p = await this.repo.insertProposal(org, {
          ...base,
          ...(approved
            ? {}
            : {
                status: 'pending',
                decidedBy: null,
                decidedRole: null,
                decidedAt: null,
              }),
          kind: 'not_stocked',
          title: `We do not have "${name}"`,
          payload: { name, d2Kind: 'entry', d2Id: d2?.id ?? null, note },
          effect: approved
            ? { d2: { kind: 'entry', id: d2.id, status: 'approved' } }
            : {},
        });
        if (p)
          effects.push({
            kind: 'not_stocked',
            id: p.id,
            status: p.status,
            title: p.title,
          });
      }
    }

    // 4. Truth-card corrections (D1 review queue).
    if (fb.attributeFix && this.truth) {
      const fix = fb.attributeFix;
      let note: string | null = null;
      let inD1 = false;
      try {
        await this.truth.setValue(
          org,
          {
            userId: actor.userId,
            role: 'agent',
            via:
              actor.via === 'mcp' ? 'mcp' : actor.via === 'app' ? 'app' : 'web',
          },
          fix.productId,
          fix.key,
          fix.value,
          `From search feedback: "${text}"`,
        );
        inD1 = true;
      } catch (e: any) {
        note = e?.message || String(e);
      }
      const p = await this.repo.insertProposal(org, {
        ...base,
        status: 'pending',
        decidedBy: null,
        decidedRole: null,
        decidedAt: null,
        kind: 'truth_value',
        title: `${nm(fix.productId) || 'A product'}: ${fix.key} should be ${String(fix.value)}`,
        payload: {
          productId: fix.productId,
          key: fix.key,
          value: fix.value,
          inD1,
          note,
        },
      });
      if (p)
        effects.push({
          kind: 'truth_value',
          id: p.id,
          status: p.status,
          title: p.title,
        });
    }
    if (fb.verdict === 'wrong' && fb.correctProductId) {
      for (const m of await this.inferredMismatches(
        org,
        fb.correctProductId,
        search,
      )) {
        const p = await this.repo.insertProposal(org, {
          ...base,
          status: 'pending',
          decidedBy: null,
          decidedRole: null,
          decidedAt: null,
          kind: 'truth_value',
          dedupeKey: `truth:${fb.correctProductId}:${m.key}:${m.value}`,
          title: `${nm(fb.correctProductId)}: ${m.key} is recorded as ${m.current}; the customer asked for ${m.value} and a person said this lot is right`,
          payload: {
            productId: fb.correctProductId,
            key: m.key,
            value: m.value,
            current: m.current,
            inD1: false,
            inferred: true,
          },
        });
        if (p)
          effects.push({
            kind: 'truth_value',
            id: p.id,
            status: p.status,
            title: p.title,
          });
      }
    }

    // 5. Accepted at once → permanent test case.
    if (applies && (fb.verdict === 'wrong' || fb.verdict === 'not_have')) {
      const c = await this.createCase(
        org,
        actor,
        search,
        fb.verdict === 'wrong'
          ? { kind: 'exact', productIds: [fb.correctProductId!] }
          : { kind: 'not_stocked' },
        {
          feedbackId: fb.id,
          refId: fb.id,
          messageId: fb.messageId,
          reason: fb.note || `Feedback: ${fb.verdict}`,
        },
      );
      if (c)
        effects.push({
          kind: 'case',
          id: c.id,
          status: 'created',
          title: `Test case ${c.caseId}`,
        });
    }
    return effects;
  }

  private async aliasDraft(
    org: string,
    actor: FeedbackActor,
    term: string,
    productId: string,
    applies: boolean,
    base: Record<string, any>,
    productName: string,
  ): Promise<Effect | null> {
    const k = this.knowledge!;
    let d2: any = null;
    let note: string | null = null;
    const evidence = {
      feedbackId: base.feedbackId ?? null,
      searchId: base.searchId ?? null,
    };
    try {
      d2 = await k.createAlias(
        org,
        this.catalogActor(actor, true) as any,
        {
          alias: term,
          targetKind: 'variety',
          targetVarietyName: productName,
          form: 'other',
        },
        { source: 'learned', evidence },
      );
    } catch {
      try {
        d2 = await k.createAlias(
          org,
          this.catalogActor(actor, true) as any,
          {
            alias: term,
            targetKind: 'product',
            targetProductId: productId,
            form: 'other',
          },
          { source: 'learned', evidence },
        );
      } catch (e: any) {
        note = e?.message || String(e);
      }
    }
    let approved = false;
    if (d2 && applies && canDecide(actor.role)) {
      try {
        await k.review(
          org,
          this.catalogActor(actor, false) as any,
          'alias',
          d2.id,
          'approve',
        );
        approved = true;
      } catch (e: any) {
        note = e?.message || String(e);
      }
    }
    const p = await this.repo.insertProposal(org, {
      ...base,
      ...(approved
        ? {}
        : {
            status: 'pending',
            decidedBy: null,
            decidedRole: null,
            decidedAt: null,
          }),
      kind: 'alias',
      dedupeKey: `alias:${requestKey(term)}:${productId}`,
      title: `"${term}" means ${productName}`,
      payload: {
        alias: term,
        productId,
        d2Kind: 'alias',
        d2Id: d2?.id ?? null,
        note,
      },
      effect: approved
        ? { d2: { kind: 'alias', id: d2.id, status: 'approved' } }
        : {},
    } as any);
    return p
      ? { kind: 'alias', id: p.id, status: p.status, title: p.title }
      : null;
  }

  /** Must-haves the customer said that the right lot's card does not show (the card may be wrong). */
  private async inferredMismatches(
    org: string,
    productId: string,
    search: DiscoveryFeedbackSearchRow,
  ) {
    const musts = (search.musts || []).filter((m) => m.values.length === 1);
    if (!musts.length) return [];
    const v2repo = this.lazy(DiscoveryV2Repository);
    if (!v2repo) return [];
    try {
      const lots = await v2repo.loadLots(
        org,
        [
          {
            id: 'x',
            kind: 'name',
            productIds: [productId],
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
      const lot = lots.find((l) => l.productId === productId);
      if (!lot) return [];
      const out: Array<{ key: string; value: string; current: string }> = [];
      for (const m of musts) {
        const cur = lot.facets[m.key];
        if (cur === undefined || typeof cur === 'boolean') continue;
        const has = Array.isArray(cur)
          ? cur.includes(m.values[0])
          : String(cur) === m.values[0];
        if (!has)
          out.push({
            key: m.key,
            value: m.values[0],
            current: Array.isArray(cur) ? cur.join(', ') : String(cur),
          });
      }
      return out.slice(0, 3);
    } catch (e: any) {
      this.logger.warn(`card read failed: ${e?.message || e}`);
      return [];
    }
  }

  private async createCase(
    org: string,
    actor: FeedbackActor,
    search: DiscoveryFeedbackSearchRow | null,
    expected: { kind: 'exact'; productIds: string[] } | { kind: 'not_stocked' },
    ref: {
      feedbackId?: string | null;
      proposalId?: string | null;
      refId: string;
      messageId?: string | null;
      reason: string;
      requestText?: string;
    },
  ) {
    const askedFor = search?.askedFor || search?.query || ref.requestText || '';
    if (!askedFor) return null;
    const c = buildCase({
      refId: ref.refId,
      askedFor,
      query: search?.query || askedFor,
      context: search?.context?.length
        ? search.context
        : [{ who: 'customer', text: askedFor }],
      expected,
      terms: search?.terms ?? [],
      role: actor.role,
      reason: ref.reason,
      messageId: ref.messageId ?? null,
      at: new Date(),
    });
    const row = await this.repo.insertCase(org, {
      caseId: caseIdFor(ref.refId),
      proposalId: ref.proposalId ?? null,
      feedbackId: ref.feedbackId ?? null,
      caseJson: c as any,
      createdBy: actor.userId,
    });
    if (row)
      await this.repo.audit(org, {
        itemKind: 'case',
        itemId: row.id,
        action: 'create',
        actorId: actor.userId,
        actorRole: actor.role,
        via: actor.via,
        detail: { caseId: row.caseId },
      });
    return row;
  }

  // ── undo ─────────────────────────────────────────────────────────────

  async undo(organizationId: string, actor: FeedbackActor, feedbackId: string) {
    const s = await this.settings(organizationId);
    const fb = await this.repo.getFeedback(organizationId, feedbackId);
    if (!fb) throw new NotFoundException('Feedback not found');
    if (fb.undoneAt) return { undone: true, already: true };
    const mine = !!actor.userId && fb.givenBy === actor.userId;
    const inTime = Date.now() - fb.createdAt.getTime() <= s.undoSeconds * 1000;
    if (!(mine && inTime) && !canDecide(actor.role))
      throw new ForbiddenException(
        'The time to undo this has passed; the owner or an admin can still reject it in the corrections queue',
      );
    await this.repo.updateFeedback(organizationId, fb.id, {
      undoneAt: new Date(),
    });
    const pairs = await this.repo.pairsOfFeedback(organizationId, fb.id);
    await this.repo.setPairStatus(
      organizationId,
      pairs.map((p) => p.id),
      'undone',
    );
    for (const p of await this.repo.proposalsOfFeedback(organizationId, fb.id))
      await this.revertCatalogItems(organizationId, actor, p, true);
    await this.repo.removeUnexportedCases(organizationId, {
      feedbackId: fb.id,
    });
    for (const p of await this.repo.proposalsOfFeedback(organizationId, fb.id))
      await this.repo.updateProposal(organizationId, p.id, {
        status: 'undone',
        decidedBy: actor.userId,
        decidedRole: actor.role,
        decidedAt: new Date(),
        decisionNote: 'Undone',
      });
    await this.repo.audit(organizationId, {
      itemKind: 'feedback',
      itemId: fb.id,
      action: 'undo',
      actorId: actor.userId,
      actorRole: actor.role,
      via: actor.via,
    });
    this.changed(organizationId);
    if (fb.searchId) {
      const search = await this.repo.getSearch(organizationId, fb.searchId);
      if (search)
        await this.photoVerdict(
          organizationId,
          search,
          fb,
          'undone',
          false,
          actor.role,
        );
    }
    return { undone: true };
  }

  /** Take back what a proposal put into catalog knowledge (D2) or the truth-card queue (D1). */
  private async revertCatalogItems(
    org: string,
    actor: FeedbackActor,
    p: DiscoveryFeedbackProposalRow,
    isUndo: boolean,
  ) {
    const pl = p.payload || {};
    try {
      if (
        (p.kind === 'alias' || p.kind === 'not_stocked') &&
        pl.d2Id &&
        this.knowledge
      ) {
        // This feature made the draft: remove it (an approved one goes back through review, owner / admin).
        if (
          p.status === 'approved' ||
          (p.effect as any)?.d2?.status === 'approved'
        )
          await this.knowledge.review(
            org,
            this.catalogActor(actor, !canDecide(actor.role)) as any,
            pl.d2Kind,
            pl.d2Id,
            'reject',
          );
        else
          await this.knowledge.remove(
            org,
            this.catalogActor(actor, true) as any,
            pl.d2Kind,
            pl.d2Id,
          );
      }
      if (p.kind === 'truth_value' && pl.inD1 && this.truth)
        await this.truth.dismissReview(
          org,
          { userId: actor.userId, role: 'owner', via: 'system' },
          pl.productId,
          pl.key,
        );
    } catch (e: any) {
      this.logger.warn(
        `revert ${p.kind} ${p.id} (${isUndo ? 'undo' : 'reject'}): ${e?.message || e}`,
      );
    }
  }

  // ── corrections queue ────────────────────────────────────────────────

  async listProposals(
    organizationId: string,
    actor: FeedbackActor,
    q: {
      status?: string;
      kind?: string;
      origin?: string;
      limit?: number;
      offset?: number;
    },
  ) {
    if (!canReadQueue(actor.role))
      throw new ForbiddenException(
        'Only the owner, admins and managers can see search corrections',
      );
    const status = STATUSES.includes(q.status as ProposalStatus)
      ? (q.status as ProposalStatus)
      : undefined;
    const kind = KINDS.includes(q.kind as ProposalKind) ? q.kind : undefined;
    const origin = ['feedback', 'signal', 'teach'].includes(String(q.origin))
      ? q.origin
      : undefined;
    const limit = Math.min(100, Math.max(1, Number(q.limit) || 30));
    const offset = Math.max(0, Number(q.offset) || 0);
    const { total, rows } = await this.repo.listProposals(organizationId, {
      status,
      kind,
      origin,
      limit,
      offset,
    });
    const ids = rows
      .flatMap((r) => [
        r.payload?.productId,
        r.payload?.positiveProductId,
        ...(r.payload?.negativeProductIds || []),
        ...(r.payload?.shownIds || []),
      ])
      .filter(isUuid);
    const names = await this.repo.productNames(organizationId, ids);
    const items = await Promise.all(
      rows.map((r) => this.proposalView(organizationId, r, names)),
    );
    return { total, limit, offset, items, canDecide: canDecide(actor.role) };
  }

  private async proposalView(
    org: string,
    r: DiscoveryFeedbackProposalRow,
    names: Map<string, string>,
  ) {
    const pairIds: string[] = [
      ...(r.payload?.pairIds || []),
      ...(r.effect?.pairIds || []),
    ];
    const changedSearches =
      r.status === 'approved' && pairIds.length
        ? await this.repo.stepCount(org, [...new Set(pairIds)], r.decidedAt)
        : 0;
    return {
      id: r.id,
      kind: r.kind,
      status: r.status,
      origin: r.origin,
      signal: r.signal,
      title: r.title,
      requestText: r.requestText,
      payload: r.payload,
      products: Object.fromEntries(
        [...names.entries()].filter(([id]) =>
          JSON.stringify(r.payload).includes(id),
        ),
      ),
      evidence: r.evidence,
      effect: r.effect,
      /** "What changed because of this": searches the correction step changed with its pairs since approval. */
      changedSearches,
      conversationId: r.conversationId,
      proposedRole: r.proposedRole,
      decidedRole: r.decidedRole,
      decidedAt: r.decidedAt?.toISOString() ?? null,
      decisionNote: r.decisionNote,
      createdAt: r.createdAt.toISOString(),
    };
  }

  async proposalHistory(
    organizationId: string,
    actor: FeedbackActor,
    id: string,
  ) {
    if (!canReadQueue(actor.role))
      throw new ForbiddenException(
        'Only the owner, admins and managers can see search corrections',
      );
    const p = await this.repo.getProposal(organizationId, id);
    if (!p) throw new NotFoundException('Proposal not found');
    return {
      proposal: await this.proposalView(
        organizationId,
        p,
        await this.repo.productNames(
          organizationId,
          JSON.stringify(p.payload).match(/[0-9a-f-]{36}/gi) || [],
        ),
      ),
      history: await this.repo.history(organizationId, 'proposal', id),
    };
  }

  async decide(
    organizationId: string,
    actor: FeedbackActor,
    id: string,
    input: DecideInput,
  ) {
    if (!canDecide(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can decide search corrections',
      );
    if (!actor.userId || actor.via === 'job')
      throw new ForbiddenException('A person must decide search corrections');
    const decision = String(input?.decision || '');
    if (!['approve', 'reject'].includes(decision))
      throw new BadRequestException('decision must be approve or reject');
    const p = await this.repo.getProposal(organizationId, id);
    if (!p) throw new NotFoundException('Proposal not found');
    if (p.status !== 'pending')
      throw new BadRequestException('This proposal was already decided');
    const effect =
      decision === 'approve'
        ? await this.applyProposal(organizationId, actor, p, input.edit ?? null)
        : await this.rejectProposal(organizationId, actor, p);
    const row = await this.repo.updateProposal(organizationId, p.id, {
      status: decision === 'approve' ? 'approved' : 'rejected',
      decidedBy: actor.userId,
      decidedRole: actor.role,
      decidedAt: new Date(),
      decisionNote: cap(input.note, 500) || null,
      effect: { ...(p.effect || {}), ...effect },
    });
    await this.repo.audit(organizationId, {
      itemKind: 'proposal',
      itemId: p.id,
      action: decision,
      actorId: actor.userId,
      actorRole: actor.role,
      via: actor.via,
      detail: { edit: input.edit ?? null, effect },
    });
    this.changed(organizationId);
    if (p.feedbackId && p.searchId && p.kind === 'pair') {
      const [search, fb] = await Promise.all([
        this.repo.getSearch(organizationId, p.searchId),
        this.repo.getFeedback(organizationId, p.feedbackId),
      ]);
      if (search && fb)
        await this.photoVerdict(
          organizationId,
          search,
          fb,
          decision === 'approve' ? 'approved' : 'undone',
          decision === 'approve',
          actor.role,
        );
    }
    return this.proposalView(
      organizationId,
      row,
      await this.repo.productNames(
        organizationId,
        JSON.stringify(row.payload).match(/[0-9a-f-]{36}/gi) || [],
      ),
    );
  }

  async decideMany(
    organizationId: string,
    actor: FeedbackActor,
    ids: string[],
    decision: string,
  ) {
    if (!Array.isArray(ids) || !ids.length)
      throw new BadRequestException('Pick at least one proposal');
    if (ids.length > 100)
      throw new BadRequestException('At most 100 at a time');
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const id of ids) {
      try {
        await this.decide(organizationId, actor, id, { decision });
        results.push({ id, ok: true });
      } catch (e: any) {
        results.push({ id, ok: false, error: e?.message || String(e) });
      }
    }
    return { done: results.filter((r) => r.ok).length, results };
  }

  private async applyProposal(
    org: string,
    actor: FeedbackActor,
    p: DiscoveryFeedbackProposalRow,
    edit: DecideInput['edit'],
  ) {
    const pl = p.payload || {};
    const approver = { userId: actor.userId, role: actor.role };
    const effect: Record<string, any> = {};
    const search = p.searchId
      ? await this.repo.getSearch(org, p.searchId)
      : null;
    const key = p.requestKey || requestKey(p.requestText);
    const newPairs = async (
      list: Array<{ productId: string; polarity: 'positive' | 'negative' }>,
    ) => {
      const live = await this.repo.liveProductIds(
        org,
        list.map((x) => x.productId),
      );
      const rows = list
        .filter((x) => live.has(x.productId))
        .map((x) =>
          this.pairRow(
            key,
            p.requestText,
            x.productId,
            x.polarity,
            actor,
            true,
            {
              source: p.origin === 'teach' ? 'teach' : 'signal',
              proposalId: p.id,
              feedbackId: p.feedbackId,
            },
          ),
        );
      return this.repo.insertPairs(org, rows);
    };
    let caseExpected:
      { kind: 'exact'; productIds: string[] } | { kind: 'not_stocked' } | null =
      null;
    switch (p.kind) {
      case 'pair': {
        let pairs: DiscoveryFeedbackPairRow[] = await this.repo.pairsByIds(
          org,
          pl.pairIds || [],
        );
        let positive: string | null = pl.positiveProductId ?? null;
        if (
          edit?.correctProductId &&
          isUuid(edit.correctProductId) &&
          edit.correctProductId !== positive
        ) {
          const live = await this.repo.liveProductIds(org, [
            edit.correctProductId,
          ]);
          if (!live.size)
            throw new BadRequestException(
              'That product is not in this catalog',
            );
          const oldPos = pairs
            .filter((x) => x.polarity === 'positive')
            .map((x) => x.id);
          await this.repo.setPairStatus(org, oldPos, 'rejected');
          pairs = pairs.filter((x) => x.polarity !== 'positive');
          pairs.push(
            ...(await newPairs([
              { productId: edit.correctProductId, polarity: 'positive' },
            ])),
          );
          positive = edit.correctProductId;
          effect.editedProductId = positive;
        }
        if (!pairs.length) {
          // Automatic signal or teaching: the pairs are made now.
          pairs = await newPairs([
            ...(positive
              ? [{ productId: positive, polarity: 'positive' as const }]
              : []),
            ...((pl.negativeProductIds as string[]) || [])
              .filter((id) => id !== positive)
              .map((id) => ({ productId: id, polarity: 'negative' as const })),
          ]);
        }
        await this.repo.setPairStatus(
          org,
          pairs.filter((x) => x.status !== 'active').map((x) => x.id),
          'active',
          approver,
        );
        effect.pairIds = pairs.map((x) => x.id);
        if (positive) caseExpected = { kind: 'exact', productIds: [positive] };
        break;
      }
      case 'miss': {
        const pairs = await newPairs(
          ((pl.shownIds as string[]) || []).map((id) => ({
            productId: id,
            polarity: 'negative' as const,
          })),
        );
        effect.pairIds = pairs.map((x) => x.id);
        break;
      }
      case 'evidence': {
        const pairs = await newPairs([
          { productId: pl.productId, polarity: 'positive' },
        ]);
        effect.pairIds = pairs.map((x) => x.id);
        caseExpected = { kind: 'exact', productIds: [pl.productId] };
        break;
      }
      case 'alias':
      case 'not_stocked': {
        const k = this.knowledge;
        if (!k)
          throw new BadRequestException('Catalog knowledge is not available');
        let d2Id: string | null = pl.d2Id ?? null;
        const ca = this.catalogActor(actor, false) as any;
        if (!d2Id) {
          const name = cap(
            edit?.alias || edit?.name || pl.alias || pl.name,
            120,
          );
          const row: any =
            p.kind === 'alias'
              ? await k.createAlias(
                  org,
                  this.catalogActor(actor, true) as any,
                  {
                    alias: name,
                    targetKind: 'product',
                    targetProductId: pl.productId,
                    form: 'other',
                  },
                  { source: 'learned', evidence: { proposalId: p.id } },
                )
              : await k.createEntry(
                  org,
                  this.catalogActor(actor, true) as any,
                  { name, answerMode: 'do_not_have' },
                  { source: 'learned', evidence: { proposalId: p.id } },
                );
          d2Id = row.id;
        } else if (p.kind === 'alias' && edit?.alias)
          await k.updateAlias(org, ca, d2Id, { alias: cap(edit.alias, 120) });
        else if (p.kind === 'not_stocked' && edit?.name)
          await k.updateEntry(org, ca, d2Id, { name: cap(edit.name, 120) });
        await k.review(
          org,
          ca,
          p.kind === 'alias' ? 'alias' : 'entry',
          d2Id!,
          'approve',
        );
        effect.d2 = {
          kind: p.kind === 'alias' ? 'alias' : 'entry',
          id: d2Id,
          status: 'approved',
        };
        caseExpected =
          p.kind === 'alias'
            ? pl.productId
              ? { kind: 'exact', productIds: [pl.productId] }
              : null
            : { kind: 'not_stocked' };
        break;
      }
      case 'truth_value': {
        const t = this.truth;
        if (!t) throw new BadRequestException('Truth cards are not available');
        const ta: TruthActor = {
          userId: actor.userId,
          role: actor.role,
          via:
            actor.via === 'mcp' ? 'mcp' : actor.via === 'app' ? 'app' : 'web',
        };
        if (pl.inD1 && (edit?.value === undefined || edit?.value === null))
          await t.confirm(org, ta, [
            { productId: pl.productId, key: pl.key, useSuggestion: true },
          ]);
        else
          await t.setValue(
            org,
            ta,
            pl.productId,
            pl.key,
            edit?.value ?? pl.value,
            `From search feedback: "${p.requestText}"`,
          );
        effect.d1 = {
          productId: pl.productId,
          key: pl.key,
          value: edit?.value ?? pl.value,
          confirmed: true,
        };
        break;
      }
    }
    if (caseExpected) {
      const c = await this.createCase(org, actor, search, caseExpected, {
        proposalId: p.id,
        feedbackId: p.feedbackId,
        refId: p.id,
        reason: p.title,
        requestText: p.requestText,
      });
      if (c) effect.caseId = c.caseId;
    }
    return effect;
  }

  private async rejectProposal(
    org: string,
    actor: FeedbackActor,
    p: DiscoveryFeedbackProposalRow,
  ) {
    const ids: string[] = p.payload?.pairIds || [];
    await this.repo.setPairStatus(org, ids, 'rejected');
    await this.revertCatalogItems(org, actor, p, false);
    return { rejectedPairs: ids.length };
  }

  // ── owner teaching in words ───────────────────────────────────────────

  async teach(organizationId: string, actor: FeedbackActor, input: TeachInput) {
    const s = await this.settings(organizationId);
    if (!['owner', 'admin', 'manager', 'super_admin'].includes(actor.role))
      throw new ForbiddenException(
        'Only the owner, admins and managers can teach product search',
      );
    const mode = String(input?.mode || '');
    if (!['show', 'means'].includes(mode))
      throw new BadRequestException('mode must be show or means');
    const request = cap(input.request, 200);
    const key = requestKey(request);
    if (!key) throw new BadRequestException('Type what the customer asks for');
    const ids = [...new Set((input.productIds || []).filter(isUuid))].slice(
      0,
      5,
    );
    const live = await this.repo.liveProductIds(organizationId, ids);
    const productIds = ids.filter((id) => live.has(id));
    if (!productIds.length)
      throw new BadRequestException(
        'Pick at least one product of this catalog',
      );
    const applies = appliesWithoutApproval(s, actor.role);
    const names = await this.repo.productNames(organizationId, productIds);
    const list = productIds
      .map((id) => names.get(id) || 'a product')
      .join(', ');
    const base = {
      origin: 'teach' as const,
      requestKey: key,
      requestText: request,
      proposedBy: actor.userId,
      proposedRole: actor.role,
      evidence: { note: cap(input.note, 500) || null, mode },
      ...(applies
        ? {
            status: 'approved' as const,
            decidedBy: actor.userId,
            decidedRole: actor.role,
            decidedAt: new Date(),
          }
        : {}),
    };
    const effects: Effect[] = [];
    const pairs = await this.repo.insertPairs(
      organizationId,
      productIds.map((id) => ({
        ...this.pairRow(key, request, id, 'positive', actor, applies),
        source: 'teach' as const,
      })),
    );
    const p = await this.repo.insertProposal(organizationId, {
      ...base,
      kind: 'pair',
      title:
        mode === 'show'
          ? `When someone asks "${request}", show ${list}`
          : `"${request}" means ${list}`,
      payload: {
        pairIds: pairs.map((x) => x.id),
        positiveProductId: productIds[0],
        negativeProductIds: [],
        productIds,
      },
      effect: applies ? { pairIds: pairs.map((x) => x.id) } : {},
    });
    if (p) {
      await this.repo.setPairProposal(
        organizationId,
        pairs.map((x) => x.id),
        p.id,
      );
      effects.push({
        kind: 'pair',
        id: p.id,
        status: p.status,
        title: p.title,
      });
    }
    if (mode === 'means' && this.knowledge) {
      const e = await this.aliasDraft(
        organizationId,
        actor,
        request,
        productIds[0],
        applies,
        { ...base, feedbackId: null, searchId: null },
        names.get(productIds[0]) || 'a product',
      );
      if (e) effects.push(e);
    }
    if (applies && p) {
      const c = await this.createCase(
        organizationId,
        actor,
        null,
        { kind: 'exact', productIds },
        {
          proposalId: p.id,
          refId: p.id,
          reason: p.title,
          requestText: request,
        },
      );
      if (c)
        effects.push({
          kind: 'case',
          id: c.id,
          status: 'created',
          title: `Test case ${c.caseId}`,
        });
    }
    await this.repo.audit(organizationId, {
      itemKind: 'proposal',
      itemId: p?.id ?? organizationId,
      action: 'teach',
      actorId: actor.userId,
      actorRole: actor.role,
      via: actor.via,
      detail: { mode, request, productIds, applies },
    });
    this.changed(organizationId);
    return { appliedAtOnce: applies, effects };
  }

  // ── counts and weekly summary ─────────────────────────────────────────

  async summary(organizationId: string, actor: FeedbackActor, days = 7) {
    if (!canReadQueue(actor.role))
      throw new ForbiddenException(
        'Only the owner, admins and managers can see search corrections',
      );
    const d = Math.min(90, Math.max(1, Math.round(days)));
    const since = new Date(Date.now() - d * 86_400_000);
    const [fb, props, pairs, searches, cases, learned] = await Promise.all([
      this.repo.feedbackCounts(organizationId, since),
      this.repo.proposalCounts(organizationId),
      this.repo.pairCounts(organizationId),
      this.repo.searchesChangedSince(organizationId, since),
      this.repo.caseCount(organizationId, since),
      this.repo.listProposals(organizationId, {
        status: 'approved',
        limit: 20,
        offset: 0,
        since,
      }),
    ]);
    const n = (rows: unknown, f: (r: any) => boolean) =>
      (rows as any[]).filter(f).reduce((a, r) => a + Number(r.n), 0);
    return {
      days: d,
      feedback: Object.fromEntries(
        VERDICTS.map((v) => [v, n(fb, (r) => r.verdict === v)]),
      ),
      proposals: {
        pending: n(props, (r) => r.status === 'pending'),
        approved: n(props, (r) => r.status === 'approved'),
        rejected: n(props, (r) => r.status === 'rejected'),
        pendingByKind: Object.fromEntries(
          KINDS.map((k) => [
            k,
            n(props, (r) => r.status === 'pending' && r.kind === k),
          ]),
        ),
      },
      pairs: {
        activePositive: n(
          pairs,
          (r) => r.status === 'active' && r.polarity === 'positive',
        ),
        activeNegative: n(
          pairs,
          (r) => r.status === 'active' && r.polarity === 'negative',
        ),
        pending: n(pairs, (r) => r.status === 'pending'),
      },
      searches,
      newTestCases: cases,
      learned: learned.rows.map((r) => ({
        id: r.id,
        kind: r.kind,
        title: r.title,
        decidedRole: r.decidedRole,
        decidedAt: r.decidedAt?.toISOString() ?? null,
      })),
    };
  }

  // ── automatic signals (called by the signal job) ──────────────────────

  async proposeSignal(
    organizationId: string,
    search: DiscoveryFeedbackSearchRow,
    p: {
      kind: ProposalKind;
      signal: string;
      title: string;
      payload: Record<string, any>;
      evidence: Record<string, any>;
      dedupeKey: string;
    },
  ) {
    // Automatic signals are only ever proposals: never applied without a person.
    const row = await this.repo.insertProposal(organizationId, {
      kind: p.kind,
      status: 'pending',
      origin: 'signal',
      signal: p.signal,
      title: p.title.slice(0, 300),
      requestKey: search.requestKey,
      requestText: (search.askedFor || search.query).slice(0, 300),
      payload: p.payload,
      evidence: { context: search.context, shown: search.shown, ...p.evidence },
      dedupeKey: p.dedupeKey,
      searchId: search.id,
      conversationId: search.conversationId,
    });
    if (row)
      await this.repo.audit(organizationId, {
        itemKind: 'proposal',
        itemId: row.id,
        action: 'propose',
        actorId: null,
        actorRole: null,
        via: 'job',
        detail: { signal: p.signal },
      });
    return row;
  }

  /** Reason line for a corrected lot, shown in the owner's test box. */
  static reasonLine(role: string | null, at: Date | string) {
    return `corrected by ${roleWord(role)} on ${dateLabel(at)}`;
  }

  /**
   * For the correction step: must-haves the customer STATED in this request (not names, terms or
   * exclusions: a correction settles those) that a corrected lot's card does not meet.
   */
  async statedMustMisses(
    organizationId: string,
    productIds: string[],
    req: Requirement,
  ): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const musts = req.constraints.filter(
      (c) =>
        c.level === 'must' &&
        c.standing === 'said' &&
        c.kind !== 'name' &&
        c.kind !== 'term' &&
        c.kind !== 'exclude',
    );
    const v2repo = this.lazy(DiscoveryV2Repository);
    if (!musts.length || !v2repo || !productIds.length) return out;
    try {
      const rows = await v2repo.loadLots(
        organizationId,
        [
          {
            id: 'x',
            kind: 'name',
            productIds,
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
      const only = { ...req, constraints: musts };
      for (const row of rows) {
        const e = evaluateLot(row, only);
        if (e.unmet.length)
          out.set(
            row.productId,
            e.unmet.map((u) => differenceText(row, u.c, 'unmet')).join('; '),
          );
      }
    } catch (e: any) {
      this.logger.warn(`must-have check failed: ${e?.message || e}`);
    }
    return out;
  }

  /** D4 hook: tell photo listeners about a verdict on a search made with a customer photo. */
  private async photoVerdict(
    organizationId: string,
    search: DiscoveryFeedbackSearchRow,
    fb: DiscoveryFeedbackRow,
    phase: PhotoVerdictEvent['phase'],
    applied: boolean,
    role: string | null,
  ) {
    if (!search.photoRef || !photoVerdictPort.size()) return;
    await photoVerdictPort.emit(
      {
        organizationId,
        phase,
        searchId: search.id,
        feedbackId: fb.id,
        conversationId: search.conversationId,
        photo: search.photoRef,
        verdict: fb.verdict,
        correctProductId: fb.correctProductId,
        wrongProductIds: fb.wrongProductIds,
        applied,
        role,
      },
      (e: any) =>
        this.logger.warn(`photo verdict listener failed: ${e?.message || e}`),
    );
  }

  productNames(organizationId: string, ids: string[]) {
    return this.repo.productNames(organizationId, ids);
  }

  /** Engine v2 is reachable (for the wrapper and the test box). */
  engine(): DiscoveryV2Service | null {
    return this.lazy(DiscoveryV2Service);
  }
}

/** The customer photo a search was made with (first one), for the D4 photo-verdict hook. */
export function photoRefOf(input: DiscoveryV2Input) {
  const img = input.customerImages?.[0];
  if (!img) return null;
  const ref = {
    ...(img.storageKey ? { storageKey: String(img.storageKey) } : {}),
    ...(img.url && !String(img.url).startsWith('data:')
      ? { url: String(img.url).slice(0, 1000) }
      : {}),
    ...(img.mimeType ? { mimeType: String(img.mimeType) } : {}),
    ...(img.mediaId ? { mediaId: String(img.mediaId) } : {}),
  };
  return Object.keys(ref).length ? ref : null;
}

/**
 * Which search belongs to which AI message: for each AI message, the latest search made after the
 * previous AI message and at most 15 minutes before it.
 */
export function matchSearchesToMessages<
  S extends { id: string; createdAt: Date },
>(
  searches: S[],
  aiMessages: Array<{ id: string; createdAt: Date }>,
): Map<string, S> {
  const out = new Map<string, S>();
  const sorted = [...searches].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  const used = new Set<string>();
  let prev = -Infinity;
  for (const m of [...aiMessages].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  )) {
    const t = m.createdAt.getTime();
    const hits = sorted.filter((s) => {
      const st = s.createdAt.getTime();
      return (
        !used.has(s.id) &&
        st <= t + 5_000 &&
        st > prev &&
        t - st <= MATCH_WINDOW_MS
      );
    });
    const pick = hits[hits.length - 1];
    if (pick) {
      out.set(m.id, pick);
      for (const h of hits) used.add(h.id);
    }
    prev = t;
  }
  return out;
}
