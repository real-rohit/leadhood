import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  brainV3Pairs,
  brainV3Turns,
  brainV3Votes,
  messages,
} from '../../../core/database/schema/index.js';
import {
  leftSideFor,
  PAIR_CHOICES,
  pairPatterns,
  tallyVotes,
  winnerOf,
  type PairChoice,
  type PairSide,
} from './brain-v3-pairs.util.js';
import { isTeamSentRow } from '../utils/history-line.util.js';
import { lineText } from './brain-v3-replay.util.js';

const REVIEW_ROLES = ['owner', 'admin', 'manager', 'super_admin'];

/** Owner, admin or manager: the people who judge reply quality. */
export function assertCanReviewBrainV3(role: string | null | undefined) {
  if (!REVIEW_ROLES.includes(String(role || ''))) {
    throw new ForbiddenException(
      'Only an owner, admin or manager can review chat brain v3 replies',
    );
  }
}

export interface ReviewActor {
  organizationId: string;
  userId: string;
  role: string;
}

/** What a replay, a shadow turn or the sandbox hands to savePair. */
export interface NewPair {
  organizationId: string;
  source: 'shadow' | 'replay' | 'playground';
  turnRowId?: string | null;
  conversationRef?: string | null;
  customerMessageRef?: string | null;
  customerText: string;
  context: Array<{ role: string; text: string }>;
  oldReply: string;
  oldBy: 'ai' | 'staff';
  v3Reply: string;
  v3Status?: string | null;
  v3Summary?: Record<string, any>;
  previousOutbound?: string[];
  hadPhoto?: boolean;
  versionId?: string | null;
  costUsd?: number | null;
  turnAt?: Date | null;
}

const CONTEXT_LINES = 8;
const clip = (s: string, n: number) =>
  s.length > n ? `${s.slice(0, n - 1)}…` : s;

/** Short v3 summary for the pair (no prompt text). */
export function v3SummaryFromTrace(
  trace: Record<string, any> | null | undefined,
  draft?: Record<string, any> | null,
): Record<string, any> {
  const t = trace ?? {};
  return {
    outcome: t.outcome ?? draft?.outcome ?? null,
    rounds: t.roundCount ?? null,
    tools: (t.toolCalls ?? []).map((c: any) => c?.name).filter(Boolean),
    gateBlocks: (t.gate ?? []).flatMap((g: any) =>
      (g.checks ?? [])
        .filter((c: any) => c.outcome === 'block')
        .map((c: any) => c.check),
    ),
    handover: !!(draft?.handover || t.escalation || t.handover),
    notStocked: [...(t.notStocked ?? []), ...(t.notStockedInBurst ?? [])],
    offers: (t.offers ?? []).map((o: any) => o.action),
    stage: draft?.stage ?? t.stage ?? null,
    move: draft?.move ?? t.move ?? null,
  };
}

/**
 * Chat brain v3 (P6) blind review: pairs of today's reply and the v3 draft for the same customer
 * turn, shown left / right in an order fixed per person (not labelled), votes, and the tally per
 * failure pattern. Every query is scoped to the caller's organization.
 */
@Injectable()
export class BrainV3ReviewService {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  async savePair(p: NewPair): Promise<string | null> {
    const notStocked = (p.v3Summary?.notStocked ?? []) as string[];
    const patterns = pairPatterns({
      customerText: p.customerText,
      oldReply: p.oldReply,
      oldBy: p.oldBy,
      previousOutbound: p.previousOutbound ?? [],
      hadPhoto: p.hadPhoto,
      notStocked,
      handover: !!p.v3Summary?.handover,
    });
    const [row] = await this.db
      .insert(brainV3Pairs)
      .values({
        organizationId: p.organizationId,
        source: p.source,
        turnRowId: p.turnRowId ?? null,
        conversationRef: p.conversationRef ?? null,
        customerMessageRef: p.customerMessageRef ?? null,
        customerText: clip(p.customerText, 4000),
        context: p.context
          .slice(-CONTEXT_LINES)
          .map((c) => ({ role: c.role, text: clip(c.text, 1200) })),
        oldReply: clip(p.oldReply, 4000),
        oldBy: p.oldBy,
        v3Reply: clip(p.v3Reply, 4000),
        v3Status: p.v3Status ?? null,
        v3Summary: p.v3Summary ?? {},
        patterns,
        versionId: p.versionId ?? null,
        costUsd: p.costUsd == null ? null : String(p.costUsd),
        turnAt: p.turnAt ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: brainV3Pairs.id });
    return row?.id ?? null;
  }

  /**
   * Shadow turns (brain_v3_turns, mode shadow) whose real reply is now in the chat → pairs. Turns
   * whose reply is not there yet are left for the next call.
   */
  async syncShadowPairs(organizationId: string, limit = 100): Promise<number> {
    const db = this.db;
    const turns = await db
      .select({
        id: brainV3Turns.id,
        conversationId: brainV3Turns.conversationId,
        customerMessageId: brainV3Turns.customerMessageId,
        realMessageId: brainV3Turns.realMessageId,
        status: brainV3Turns.status,
        draft: brainV3Turns.draft,
        trace: brainV3Turns.trace,
        versionId: brainV3Turns.versionId,
        costUsd: brainV3Turns.costUsd,
        createdAt: brainV3Turns.createdAt,
      })
      .from(brainV3Turns)
      .leftJoin(
        brainV3Pairs,
        and(
          eq(brainV3Pairs.turnRowId, brainV3Turns.id),
          eq(brainV3Pairs.organizationId, organizationId),
        ),
      )
      .where(
        and(
          eq(brainV3Turns.organizationId, organizationId),
          eq(brainV3Turns.mode, 'shadow'),
          inArray(brainV3Turns.status, ['drafted', 'handover', 'blocked']),
          isNull(brainV3Pairs.id),
        ),
      )
      .orderBy(desc(brainV3Turns.createdAt))
      .limit(Math.min(Math.max(limit, 1), 500));
    let made = 0;
    for (const t of turns) {
      if (!t.customerMessageId) continue;
      const [cust] = await db
        .select({ createdAt: messages.createdAt })
        .from(messages)
        .where(
          and(
            eq(messages.id, t.customerMessageId),
            eq(messages.organizationId, organizationId),
          ),
        )
        .limit(1);
      if (!cust) continue;
      const base = and(
        eq(messages.organizationId, organizationId),
        eq(messages.conversationId, t.conversationId),
        eq(messages.isInternal, false),
        isNull(messages.deletedAt),
      );
      const [real] = t.realMessageId
        ? await db
            .select({
              content: messages.content,
              senderType: messages.senderType,
              metadata: messages.metadata,
            })
            .from(messages)
            .where(and(base, eq(messages.id, t.realMessageId)))
            .limit(1)
        : await db
            .select({
              content: messages.content,
              senderType: messages.senderType,
              metadata: messages.metadata,
            })
            .from(messages)
            .where(
              and(
                base,
                gt(messages.createdAt, cust.createdAt),
                inArray(messages.senderType, ['ai', 'user']),
              ),
            )
            .orderBy(asc(messages.createdAt))
            .limit(1);
      if (!real?.content?.trim()) continue;
      const before = await db
        .select({
          content: messages.content,
          senderType: messages.senderType,
          metadata: messages.metadata,
          createdAt: messages.createdAt,
        })
        .from(messages)
        .where(
          and(
            base,
            lt(
              messages.createdAt,
              sql`${cust.createdAt.toISOString()}::timestamptz + interval '1 millisecond'`,
            ),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(30);
      const lines = before.reverse();
      let k = lines.length;
      while (k > 0 && lines[k - 1].senderType === 'customer') k--;
      const burst = lines.slice(k).map(lineText);
      const prior = lines.slice(0, k);
      const role = (m: { senderType: string; metadata: unknown }) =>
        m.senderType === 'customer'
          ? 'customer'
          : isTeamSentRow(m)
            ? 'staff'
            : 'ai';
      const id = await this.savePair({
        organizationId,
        source: t.trace?.playground ? 'playground' : 'shadow',
        turnRowId: t.id,
        conversationRef: t.conversationId,
        customerMessageRef: t.customerMessageId,
        customerText: burst.join('\n'),
        context: prior
          .filter((m) => m.senderType !== 'system')
          .map((m) => ({ role: role(m), text: lineText(m) })),
        oldReply: lineText(real),
        oldBy: isTeamSentRow(real) ? 'staff' : 'ai',
        v3Reply: ((t.draft?.messages ?? []) as string[]).join('\n'),
        v3Status: t.status,
        v3Summary: v3SummaryFromTrace(t.trace, t.draft),
        previousOutbound: prior
          .filter((m) => m.senderType === 'ai' || m.senderType === 'user')
          .map(lineText),
        versionId: t.versionId,
        costUsd: t.costUsd == null ? null : Number(t.costUsd),
        turnAt: t.createdAt,
      });
      if (id) made++;
    }
    return made;
  }

  /** Pairs for this person: left / right in their own order; labels only after they voted. */
  async listPairs(
    actor: ReviewActor,
    opts: {
      filter?: 'todo' | 'voted' | 'all';
      pattern?: string;
      source?: string;
      limit?: number;
      offset?: number;
    } = {},
  ) {
    assertCanReviewBrainV3(actor.role);
    const org = actor.organizationId;
    await this.syncShadowPairs(org).catch(() => 0);
    const limit = Math.min(Math.max(Number(opts.limit) || 20, 1), 100);
    const offset = Math.max(Number(opts.offset) || 0, 0);
    const filter = opts.filter ?? 'todo';
    const conds = [eq(brainV3Pairs.organizationId, org)];
    if (opts.pattern)
      conds.push(sql`${opts.pattern} = ANY(${brainV3Pairs.patterns})`);
    if (opts.source) conds.push(eq(brainV3Pairs.source, opts.source as any));
    if (filter === 'todo') conds.push(isNull(brainV3Votes.id));
    if (filter === 'voted') conds.push(sql`${brainV3Votes.id} IS NOT NULL`);
    const rows = await this.db
      .select({
        pair: brainV3Pairs,
        vote: {
          id: brainV3Votes.id,
          choice: brainV3Votes.choice,
          winner: brainV3Votes.winner,
          note: brainV3Votes.note,
          leftSide: brainV3Votes.leftSide,
        },
      })
      .from(brainV3Pairs)
      .leftJoin(
        brainV3Votes,
        and(
          eq(brainV3Votes.pairId, brainV3Pairs.id),
          eq(brainV3Votes.voterId, actor.userId),
          eq(brainV3Votes.organizationId, org),
        ),
      )
      .where(and(...conds))
      .orderBy(desc(brainV3Pairs.createdAt))
      .limit(limit + 1)
      .offset(offset);
    const [counts] = await this.db
      .select({
        total: sql<number>`count(*)::int`,
        voted: sql<number>`count(${brainV3Votes.id})::int`,
      })
      .from(brainV3Pairs)
      .leftJoin(
        brainV3Votes,
        and(
          eq(brainV3Votes.pairId, brainV3Pairs.id),
          eq(brainV3Votes.voterId, actor.userId),
          eq(brainV3Votes.organizationId, org),
        ),
      )
      .where(eq(brainV3Pairs.organizationId, org));
    return {
      total: counts?.total ?? 0,
      votedByYou: counts?.voted ?? 0,
      hasMore: rows.length > limit,
      pairs: rows.slice(0, limit).map(({ pair, vote }) => {
        const leftSide: PairSide =
          (vote?.leftSide as PairSide) || leftSideFor(pair.id, actor.userId);
        const text = (s: PairSide) =>
          s === 'old' ? pair.oldReply : pair.v3Reply;
        const voted = !!vote?.id;
        return {
          id: pair.id,
          source: pair.source,
          patterns: pair.patterns,
          turnAt: pair.turnAt,
          customerText: pair.customerText,
          context: pair.context,
          left: text(leftSide),
          right: text(leftSide === 'old' ? 'v3' : 'old'),
          vote: voted
            ? {
                choice: vote.choice,
                winner: vote.winner,
                note: vote.note,
              }
            : null,
          // Shown only after this person voted, so the vote stays blind.
          reveal: voted
            ? {
                leftIs: leftSide,
                oldBy: pair.oldBy,
                v3Status: pair.v3Status,
                v3Summary: pair.v3Summary,
              }
            : null,
        };
      }),
    };
  }

  async vote(
    actor: ReviewActor,
    pairId: string,
    choice: string,
    note?: string | null,
  ) {
    assertCanReviewBrainV3(actor.role);
    if (!(PAIR_CHOICES as readonly string[]).includes(choice))
      throw new BadRequestException(
        'choice must be left, right, both_fine or both_bad',
      );
    const org = actor.organizationId;
    const [pair] = await this.db
      .select({ id: brainV3Pairs.id })
      .from(brainV3Pairs)
      .where(
        and(eq(brainV3Pairs.id, pairId), eq(brainV3Pairs.organizationId, org)),
      )
      .limit(1);
    if (!pair) throw new NotFoundException('Pair not found');
    const leftSide = leftSideFor(pairId, actor.userId);
    const winner = winnerOf(choice as PairChoice, leftSide);
    const cleanNote = note ? String(note).trim().slice(0, 1000) || null : null;
    await this.db
      .insert(brainV3Votes)
      .values({
        organizationId: org,
        pairId,
        voterId: actor.userId,
        leftSide,
        choice,
        winner,
        note: cleanNote,
      })
      .onConflictDoUpdate({
        target: [brainV3Votes.pairId, brainV3Votes.voterId],
        set: { choice, winner, note: cleanNote, updatedAt: new Date() },
      });
    return { pairId, choice, winner };
  }

  /** One v3 turn row of this org (for the sandbox reply). */
  async turnRow(organizationId: string, id: string) {
    const [row] = await this.db
      .select()
      .from(brainV3Turns)
      .where(
        and(
          eq(brainV3Turns.id, id),
          eq(brainV3Turns.organizationId, organizationId),
        ),
      )
      .limit(1);
    return row ?? null;
  }

  /** Votes of everyone in the org, per failure pattern (and "all"). */
  async tally(actor: ReviewActor) {
    assertCanReviewBrainV3(actor.role);
    const org = actor.organizationId;
    const [pairs, votes] = await Promise.all([
      this.db
        .select({ id: brainV3Pairs.id, patterns: brainV3Pairs.patterns })
        .from(brainV3Pairs)
        .where(eq(brainV3Pairs.organizationId, org)),
      this.db
        .select({ pairId: brainV3Votes.pairId, winner: brainV3Votes.winner })
        .from(brainV3Votes)
        .where(eq(brainV3Votes.organizationId, org)),
    ]);
    const voters = await this.db
      .select({ n: sql<number>`count(distinct ${brainV3Votes.voterId})::int` })
      .from(brainV3Votes)
      .where(eq(brainV3Votes.organizationId, org));
    return {
      rows: tallyVotes(pairs, votes),
      voters: voters[0]?.n ?? 0,
    };
  }
}
