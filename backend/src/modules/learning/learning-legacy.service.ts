import { ForbiddenException, Injectable } from '@nestjs/common';
import { and, eq, inArray, isNotNull } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  aiLearningReviews,
  aiMistakes,
} from '../../core/database/schema/ai_training.js';
import { learningCandidates } from '../../core/database/schema/learning.js';
import type {
  LearningActor,
  LearningClass,
  PlaybookKind,
  Understood,
} from './contracts.js';
import { LearningCandidatesService } from './learning-candidates.service.js';
import { withOrg } from './learning-db.util.js';
import { cleanWhen, isOwnerOrAdmin } from './learning-rules.util.js';

/** One old review, read as a learning candidate (pure, unit-tested). */
export function mapLegacyReview(r: {
  id: string;
  proposedRule: string;
  rationale?: string | null;
  status: string;
}): {
  understood: Understood;
  historicalStatus: 'approved' | 'rejected' | null;
  inputText: string;
  note: string;
} {
  let p: Record<string, any> = {};
  try {
    const parsed = JSON.parse(r.proposedRule);
    if (parsed && typeof parsed === 'object') p = parsed;
  } catch {
    p = { proposedRule: r.proposedRule };
  }
  const type = String(p.ruleType || 'behavior_rule');
  const cat = String(p.category || '').toLowerCase();
  const action = String(p.action || 'create');
  const learningClass: LearningClass =
    type === 'negotiation_rule' ||
    type === 'escalation_rule' ||
    cat.includes('pric') ||
    cat.includes('negotiat')
      ? 'policy'
      : cat === 'tone' || cat.includes('style') || cat.includes('language')
        ? 'style'
        : 'approach';
  const kind: PlaybookKind | null =
    learningClass === 'policy'
      ? null
      : learningClass === 'style'
        ? 'style'
        : type === 'followup_rule'
          ? 'followup_timing'
          : cat.includes('qualif')
            ? 'qualification'
            : 'objection_move';
  const text = String(
    p.proposedRule || p.content || r.proposedRule || '',
  ).trim();
  const doText =
    action === 'deactivate'
      ? `Stop using the rule "${p.targetRuleName || p.ruleName || ''}".`
      : text || '(empty)';
  const historicalStatus =
    r.status === 'approved'
      ? 'approved'
      : r.status === 'rejected'
        ? 'rejected'
        : null;
  return {
    understood: {
      learningClass,
      kind,
      when: cleanWhen(null),
      doText: doText.slice(0, 2000),
      claim: false,
      permissionChange: false,
      conflictsWith: [],
      summary: String(p.ruleName || doText).slice(0, 200),
    },
    historicalStatus,
    inputText:
      [p.ruleName, text, r.rationale].filter(Boolean).join('\n\n') ||
      r.proposedRule,
    note:
      historicalStatus === 'approved'
        ? 'Approved in the old rule queue; that rule lives in the old rules list.'
        : historicalStatus === 'rejected'
          ? 'Rejected in the old rule queue.'
          : 'Also waiting in the old rule queue.',
  };
}

/**
 * Read-only mapping of the old rule-review queue (ai_learning_reviews) into learning candidates, so
 * nothing is lost when learning v3 takes over. The old rows are only read; running it twice adds
 * nothing (unique per legacy review id). Old rejections keep their signature, so a rejected idea does
 * not come back as new.
 */
@Injectable()
export class LearningLegacyService {
  constructor(
    private readonly database: DatabaseService,
    private readonly candidates: LearningCandidatesService,
  ) {}

  async mapReviews(
    actor: LearningActor,
    opts: { dryRun?: boolean; limit?: number } = {},
  ) {
    await this.candidates.assertOn(actor.organizationId);
    if (actor.kind === 'ai' || !isOwnerOrAdmin(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can bring the old rule queue across',
      );
    const org = actor.organizationId;
    const dryRun = opts.dryRun !== false;
    const db = this.database.db;
    const reviews = await db
      .select()
      .from(aiLearningReviews)
      .where(eq(aiLearningReviews.organizationId, org))
      .orderBy(aiLearningReviews.createdAt)
      .limit(Math.min(Math.max(1, opts.limit ?? 500), 2000));
    const done = new Set(
      (
        await withOrg<any[]>(db, org, (tx) =>
          tx
            .select({ id: learningCandidates.legacyReviewId })
            .from(learningCandidates)
            .where(
              and(
                eq(learningCandidates.organizationId, org),
                isNotNull(learningCandidates.legacyReviewId),
              ),
            ),
        )
      ).map((r: any) => r.id),
    );
    const todo = reviews.filter((r: any) => !done.has(r.id));
    const mistakes = todo.length
      ? await db
          .select({ id: aiMistakes.id, reviewId: aiMistakes.reviewId })
          .from(aiMistakes)
          .where(
            and(
              eq(aiMistakes.organizationId, org),
              inArray(
                aiMistakes.reviewId,
                todo.map((r: any) => r.id),
              ),
            ),
          )
      : [];
    const byStatus: Record<string, number> = {};
    const created: string[] = [];
    for (const r of todo) {
      const m = mapLegacyReview(r);
      const key = m.historicalStatus ?? 'pending_approval';
      byStatus[key] = (byStatus[key] ?? 0) + 1;
      if (dryRun) continue;
      const res = await this.candidates.createCandidate(
        { organizationId: org, userId: null, role: 'system', kind: 'ai' },
        {
          source: 'legacy_review',
          inputText: m.inputText,
          understood: m.understood,
          historicalStatus: m.historicalStatus,
          legacyReviewId: r.id,
          note: m.note,
          evidence: [
            { kind: 'legacy_review', id: r.id },
            ...mistakes
              .filter((x: any) => x.reviewId === r.id)
              .map((x: any) => ({ kind: 'ai_mistake' as const, id: x.id })),
          ],
        },
      );
      if ((res as any).candidate?.id) created.push((res as any).candidate.id);
    }
    return {
      dryRun,
      oldReviews: reviews.length,
      alreadyMapped: reviews.length - todo.length,
      toMap: todo.length,
      byStatus,
      created: created.length,
    };
  }
}
