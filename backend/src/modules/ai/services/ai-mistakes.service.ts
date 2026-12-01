import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { and, desc, eq, gte, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  AI_MISTAKE_KINDS,
  AI_MISTAKE_REVIEW_VERDICTS,
  AI_MISTAKE_SOURCES,
  AI_MISTAKE_STATUSES,
  aiMistakes,
  type AiMistakeKind,
  type AiMistakeReviewVerdict,
  type AiMistakeSource,
  type AiMistakeStatus,
} from '../../../core/database/schema/ai_training.js';
import { appendMistakeToLedger } from '../../ledger/ledger-outbox.util.js';

const oneOf = <T extends string>(list: readonly T[], v: unknown, field: string): T | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  if (!(list as readonly string[]).includes(String(v))) {
    throw new BadRequestException(`${field} must be ${list.join(' | ')}`);
  }
  return v as T;
};

/** Comma-separated filter ("open,needs_review") → validated list; empty → undefined. */
const manyOf = <T extends string>(list: readonly T[], v: unknown, field: string): T[] | undefined => {
  if (v === undefined || v === null || v === '') return undefined;
  const parts = String(v)
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (!parts.length) return undefined;
  return parts.map((p) => oneOf(list, p, field)!);
};

/** The clusters list shows mistakes without a cluster key under this name. */
const NO_CLUSTER = '(none)';

/**
 * AI mistake log (self-improving rules, Phase A). Signals arrive automatically (Validate, agent
 * takeover, coach) or from Claude's Galti Zero audit via MCP; Claude / the owner classify them
 * (rule / knowledge / code / setting), group them by cluster_key and link the rule proposal that
 * should fix them.
 */
@Injectable()
export class AiMistakesService {
  constructor(private readonly db: DatabaseService) {}

  async log(
    organizationId: string,
    input: {
      description: string;
      conversationId?: string;
      messageId?: string;
      kind?: string;
      clusterKey?: string;
      evidence?: string;
      source?: string;
      externalRef?: string;
    },
  ) {
    if (!input.description?.trim()) throw new BadRequestException('description is required');
    const kind = oneOf(AI_MISTAKE_KINDS, input.kind, 'kind');
    const source = oneOf(AI_MISTAKE_SOURCES, input.source, 'source') ?? 'galti_zero';
    const dedupeKey = input.externalRef ? `ref:${input.externalRef}` : null;
    const [created] = await this.db.db
      .insert(aiMistakes)
      .values({
        organizationId,
        conversationId: input.conversationId ?? null,
        messageId: input.messageId ?? null,
        kind: kind ?? null,
        clusterKey: input.clusterKey?.trim() || null,
        description: input.description.trim(),
        evidence: input.evidence ?? null,
        source,
        dedupeKey,
        metadata: input.externalRef ? { externalRef: input.externalRef } : {},
      })
      .onConflictDoNothing()
      .returning();
    if (created) {
      // Experience ledger (chat brain v3 P1): manual / coach logs become owner_correction events.
      void appendMistakeToLedger(this.db.db, created);
      return created;
    }
    // Same externalRef logged before: return that row, unchanged.
    const [existing] = await this.db.db
      .select()
      .from(aiMistakes)
      .where(and(eq(aiMistakes.organizationId, organizationId), eq(aiMistakes.dedupeKey, dedupeKey!)))
      .limit(1);
    return existing;
  }

  async list(
    organizationId: string,
    filters: {
      status?: string;
      kind?: string;
      source?: string;
      clusterKey?: string;
      sinceDays?: number;
      limit?: number;
    } = {},
  ) {
    const where: SQL[] = [eq(aiMistakes.organizationId, organizationId)];
    const status = manyOf(AI_MISTAKE_STATUSES, filters.status, 'status');
    const kind = manyOf(AI_MISTAKE_KINDS, filters.kind, 'kind');
    const source = manyOf(AI_MISTAKE_SOURCES, filters.source, 'source');
    if (status) where.push(inArray(aiMistakes.status, status));
    if (kind) where.push(inArray(aiMistakes.kind, kind));
    if (source) where.push(inArray(aiMistakes.source, source));
    if (filters.clusterKey === NO_CLUSTER) where.push(isNull(aiMistakes.clusterKey));
    else if (filters.clusterKey) where.push(eq(aiMistakes.clusterKey, filters.clusterKey));
    if (filters.sinceDays) {
      where.push(gte(aiMistakes.createdAt, new Date(Date.now() - filters.sinceDays * 86_400_000)));
    }
    return this.db.db
      .select()
      .from(aiMistakes)
      .where(and(...where))
      .orderBy(desc(aiMistakes.createdAt))
      .limit(Math.min(Math.max(filters.limit ?? 50, 1), 200));
  }

  async update(
    organizationId: string,
    id: string,
    patch: {
      kind?: string;
      clusterKey?: string;
      status?: string;
      description?: string;
      reviewId?: string;
      ruleId?: string;
      /** AI Tune-up label; routed through review() so the label side effects apply. */
      reviewVerdict?: string;
      reviewedBy?: string | null;
    },
  ) {
    if (patch.reviewVerdict !== undefined && patch.reviewVerdict !== null && patch.reviewVerdict !== '') {
      await this.review(organizationId, id, patch.reviewVerdict, patch.reviewedBy ?? null);
    }
    const set: Record<string, unknown> = { updatedAt: new Date() };
    const kind = oneOf(AI_MISTAKE_KINDS, patch.kind, 'kind');
    const status = oneOf(AI_MISTAKE_STATUSES, patch.status, 'status');
    if (kind) set.kind = kind;
    if (status) set.status = status;
    if (patch.clusterKey !== undefined) set.clusterKey = patch.clusterKey.trim() || null;
    if (patch.description?.trim()) set.description = patch.description.trim();
    if (patch.reviewId) set.reviewId = patch.reviewId;
    if (patch.ruleId) set.ruleId = patch.ruleId;
    const [row] = await this.db.db
      .update(aiMistakes)
      .set(set)
      .where(and(eq(aiMistakes.id, id), eq(aiMistakes.organizationId, organizationId)))
      .returning();
    if (!row) throw new NotFoundException('AI mistake not found');
    return row;
  }

  /**
   * Owner label from the weekly AI Tune-up: confirmed / false_positive / unsure. Sets the label
   * columns only; `confirmed` on a `needs_review` row also opens it (a human agreed the automatic
   * signal was real). `false_positive` leaves status untouched. Never touches `wont_fix`.
   */
  async review(organizationId: string, id: string, verdict: string, userId: string | null) {
    const v = oneOf(AI_MISTAKE_REVIEW_VERDICTS, verdict, 'reviewVerdict');
    if (!v) throw new BadRequestException('reviewVerdict is required');
    const now = new Date();
    const set: Record<string, unknown> = {
      reviewVerdict: v as AiMistakeReviewVerdict,
      reviewedAt: now,
      reviewedBy: userId,
      updatedAt: now,
    };
    if (v === 'confirmed') {
      set.status = sql`CASE WHEN ${aiMistakes.status} = 'needs_review' THEN 'open' ELSE ${aiMistakes.status} END`;
    }
    const [row] = await this.db.db
      .update(aiMistakes)
      .set(set)
      .where(and(eq(aiMistakes.id, id), eq(aiMistakes.organizationId, organizationId)))
      .returning();
    if (!row) throw new NotFoundException('AI mistake not found');
    return row;
  }

  /**
   * One line per cluster: how often it happened in the last `days` vs the `days` before, by
   * source, how many are still open, and the proposal / rule linked to it.
   */
  async clusters(
    organizationId: string,
    opts: { days?: number; status?: string; kind?: string; source?: string; limit?: number } = {},
  ) {
    const days = Math.min(Math.max(opts.days ?? 7, 1), 90);
    const since = new Date(Date.now() - 2 * days * 86_400_000);
    const mid = new Date(Date.now() - days * 86_400_000);
    // Raw sql`` params must be strings for postgres-js (a Date object fails to serialise).
    const midIso = sql`${mid.toISOString()}::timestamptz`;
    const status = manyOf(AI_MISTAKE_STATUSES, opts.status, 'status');
    const kind = manyOf(AI_MISTAKE_KINDS, opts.kind, 'kind');
    const source = manyOf(AI_MISTAKE_SOURCES, opts.source, 'source');
    const rows = await this.db.db
      .select({
        clusterKey: sql<string>`coalesce(${aiMistakes.clusterKey}, '(none)')`,
        kind: sql<string | null>`max(${aiMistakes.kind})`,
        recent: sql<number>`count(*) filter (where ${aiMistakes.createdAt} >= ${midIso})::int`,
        previous: sql<number>`count(*) filter (where ${aiMistakes.createdAt} < ${midIso})::int`,
        open: sql<number>`count(*) filter (where ${aiMistakes.status} in ('open','needs_review'))::int`,
        sources: sql<string[]>`array_agg(distinct ${aiMistakes.source})`,
        reviewIds: sql<string[]>`array_remove(array_agg(distinct ${aiMistakes.reviewId}), null)`,
        ruleIds: sql<string[]>`array_remove(array_agg(distinct ${aiMistakes.ruleId}), null)`,
        sampleIds: sql<string[]>`(array_agg(${aiMistakes.id} order by ${aiMistakes.createdAt} desc))[1:3]`,
        lastAt: sql<Date>`max(${aiMistakes.createdAt})`,
      })
      .from(aiMistakes)
      .where(
        and(
          eq(aiMistakes.organizationId, organizationId),
          gte(aiMistakes.createdAt, since),
          ...(status ? [inArray(aiMistakes.status, status)] : []),
          ...(kind ? [inArray(aiMistakes.kind, kind)] : []),
          ...(source ? [inArray(aiMistakes.source, source)] : []),
        ),
      )
      .groupBy(sql`coalesce(${aiMistakes.clusterKey}, '(none)')`)
      .orderBy(sql`count(*) filter (where ${aiMistakes.createdAt} >= ${midIso}) desc`)
      .limit(Math.min(Math.max(opts.limit ?? 30, 1), 100));
    return { days, clusters: rows };
  }

  /** A proposal for this cluster was queued: its open mistakes now point at it. */
  static async linkReview(db: any, organizationId: string, clusterKey: string, reviewId: string) {
    await db
      .update(aiMistakes)
      .set({ status: 'proposed' as AiMistakeStatus, reviewId, updatedAt: new Date() })
      .where(
        and(
          eq(aiMistakes.organizationId, organizationId),
          eq(aiMistakes.clusterKey, clusterKey),
          inArray(aiMistakes.status, ['open', 'needs_review'] as AiMistakeStatus[]),
        ),
      );
  }

  /** The proposal was approved: remember which rule is meant to fix these mistakes. */
  static async linkRule(db: any, organizationId: string, reviewId: string, ruleId: string | null) {
    if (!ruleId) return;
    await db
      .update(aiMistakes)
      .set({ ruleId, updatedAt: new Date() })
      .where(and(eq(aiMistakes.organizationId, organizationId), eq(aiMistakes.reviewId, reviewId)));
  }
}

export type { AiMistakeKind, AiMistakeReviewVerdict, AiMistakeSource, AiMistakeStatus };
