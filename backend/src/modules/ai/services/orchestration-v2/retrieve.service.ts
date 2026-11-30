import { Injectable } from '@nestjs/common';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { DatabaseService } from '../../../../core/database/database.service.js';
import { messages } from '../../../../core/database/schema/conversations.js';
import { segmentPlaybooks } from '../../../../core/database/schema/business_rules.js';
import { leadStages } from '../../../../core/database/schema/leads.js';
import {
  ContextBuilderService,
  type V3GlobalContext,
} from '../context-builder.service.js';
import {
  resolveRequiredFields,
  type ResolvedRequiredField,
} from './resolve-required-fields.util.js';
import { cosineSimilarity } from './utils/cosine-similarity.util.js';

/**
 * AI orchestration redesign, Phase 4 (see ai-orchestration-redesign/02-plan.md §1, step 2 "Retrieve").
 * Additive — not yet wired into the live turn (the former understand.service.ts carried the same
 * caveat and rationale).
 *
 * `ContextBuilderService.buildContext` turned out to already be a solid, mostly-deterministic retrieve
 * step (it already does pgvector similarity for testimonials/case-studies/battlecards) — this wraps it
 * rather than replacing it. The one concrete gap vs. the plan's "just-in-time by ID, not dump everything"
 * principle: `buildContext` returns ALL active objection playbooks, and the live prompt-assembly code in
 * `ai-agent.service.ts` then filters/injects from that full list itself. This service fixes that at the
 * retrieve layer instead — given Understand's `matchedObjectionPlaybook`, it resolves the ONE matching
 * playbook (if any), so downstream code (the future Act/Generation step) never has to see or filter the
 * full list. Also adds recent conversation messages, which `buildContext` doesn't fetch at all today.
 *
 * Segment awareness (added after investigating the real "Ankit Singhal" production process — see
 * ai-orchestration-redesign/02-plan.md's segment_playbooks section): stage exit-criteria alone can't
 * express "a builder needs different qualifying questions and a different sales script than a home
 * buyer." Objection matching now prefers a segment-specific response over the generic (segment_id
 * null) one for the same objection type, and a segment's `segment_playbooks` row (required fields +
 * tone guidance + handoff contact) is fetched alongside — the replacement for what the Goal Engine
 * currently encodes as a giant hand-written node description per segment branch.
 */

export interface RetrievedMessage {
  senderType: string;
  createdAt: Date;
  isInternal: boolean;
  content: string;
  metadata: unknown;
}

export interface RetrieveResult {
  context: V3GlobalContext;
  /**
   * The single objection playbook matching Understand's `matchedObjectionPlaybook`, preferring a
   * segment-specific row (segment_id = the lead's classified segment) over the generic one
   * (segment_id null) for the same objection type, or null if none match.
   */
  matchedObjectionResponse: V3GlobalContext['objectionPlaybooks'][number] | null;
  /** The lead's segment-specific qualification config (required fields, tone, handoff), or null if
   * the segment has none configured yet. */
  segmentPlaybook: typeof segmentPlaybooks.$inferSelect | null;
  recentMessages: RetrievedMessage[];
  /**
   * Stage exit-criteria merged with the segment's required fields (see
   * resolve-required-fields.util.ts) — computed once per turn, deterministically, now that segment
   * is already known by the time Retrieve runs. Replaces the old Goal Engine's mid-loop discovery of
   * "which fields are relevant now" — see ai-orchestration-redesign/06-current-state-and-resume-guide.md
   * §3 for why that mid-loop rebuild is no longer needed in this design.
   */
  requiredFields: ResolvedRequiredField[];
  /**
   * Behavior rules relevant to THIS turn — always-core rules plus a semantic (embedding) match against
   * the customer's message, replacing the live `filterRelevantRules`'s brittle exact-string tag
   * cascade. See §10k for the research/design. Not yet consumed by the live turn.
   */
  matchedBehaviorRules: V3GlobalContext['behaviorRules'];
}

/**
 * Tunable — validated against real Stone Expert data, not guessed (§10m). At 0.5/8, real customer
 * messages ("Aap kis City se hain sir ji") pulled 8 rules where only the top 2-3 were actually
 * relevant, and ambiguous/low-signal messages still got padded with loosely-related rules instead of
 * correctly returning none. At 0.58/5: clear-signal messages still surface the right top rules
 * (unchanged), and ambiguous messages correctly fall back to the always-core set alone. Still a
 * starting point, not a ceiling — revisit once more real traffic accumulates via §10l's shadow log.
 */
const BEHAVIOR_RULE_SIMILARITY_THRESHOLD = 0.58;
const BEHAVIOR_RULE_MAX_SEMANTIC_MATCHES = 5;

@Injectable()
export class RetrieveService {
  constructor(
    private readonly contextBuilder: ContextBuilderService,
    private readonly dbService: DatabaseService,
  ) {}

  private get db() {
    return this.dbService.db;
  }

  async retrieve(
    organizationId: string,
    conversationId: string,
    matchedObjectionPlaybook: string | null | undefined,
    segmentId: string | null | undefined,
    options?: { queryText?: string; messageLimit?: number; stageId?: string | null },
  ): Promise<RetrieveResult> {
    const stageId = options?.stageId;
    const [context, recentMessages, segmentPlaybookRows, stageRows] = await Promise.all([
      this.contextBuilder.buildContext(organizationId, options?.queryText),
      this.db
        .select({
          senderType: messages.senderType,
          createdAt: messages.createdAt,
          isInternal: messages.isInternal,
          content: messages.content,
          metadata: messages.metadata,
        })
        .from(messages)
        .where(
          and(
            eq(messages.conversationId, conversationId),
            isNull(messages.deletedAt),
          ),
        )
        .orderBy(desc(messages.createdAt))
        .limit(options?.messageLimit ?? 10),
      segmentId
        ? this.db
            .select()
            .from(segmentPlaybooks)
            .where(
              and(
                eq(segmentPlaybooks.organizationId, organizationId),
                eq(segmentPlaybooks.segmentId, segmentId),
                eq(segmentPlaybooks.isActive, true),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
      stageId
        ? this.db
            .select({ exitCriteria: leadStages.exitCriteria })
            .from(leadStages)
            .where(
              and(
                eq(leadStages.id, stageId),
                eq(leadStages.organizationId, organizationId),
              ),
            )
            .limit(1)
        : Promise.resolve([]),
    ]);

    const matchedObjectionResponse = this.resolveObjectionResponse(
      context.objectionPlaybooks,
      matchedObjectionPlaybook,
      segmentId,
    );

    const segmentPlaybook = segmentPlaybookRows[0] ?? null;

    return {
      context,
      matchedObjectionResponse,
      segmentPlaybook,
      recentMessages,
      requiredFields: resolveRequiredFields(
        stageRows[0]?.exitCriteria,
        segmentPlaybook?.requiredFields,
      ),
      matchedBehaviorRules: this.resolveRelevantBehaviorRules(
        context.behaviorRules,
        context.queryEmbedding,
      ),
    };
  }

  /**
   * §10k — always-core rules, plus a semantic match against the turn's query embedding for the rest.
   * A rule that hasn't been embedded yet (RuleAutoHealService runs async, every 5 minutes) is included
   * rather than silently dropped — "not yet processed" is not the same as "not relevant." Same fail-
   * open philosophy as the live `filterRelevantRules`'s existing untagged-rule fallback, just applied
   * to the embedding instead of the tag.
   */
  private resolveRelevantBehaviorRules(
    behaviorRules: V3GlobalContext['behaviorRules'],
    queryEmbedding: number[] | null | undefined,
  ): V3GlobalContext['behaviorRules'] {
    const coreRules = behaviorRules.filter((r) => r.isCoreRule);
    const nonCoreRules = behaviorRules.filter((r) => !r.isCoreRule);

    if (!queryEmbedding || queryEmbedding.length === 0) {
      return [...coreRules, ...nonCoreRules];
    }

    const notYetEmbedded = nonCoreRules.filter(
      (r) => !r.embedding || r.embedding.length === 0,
    );
    const scored = nonCoreRules
      .filter((r) => r.embedding && r.embedding.length > 0)
      .map((r) => ({ rule: r, score: cosineSimilarity(r.embedding!, queryEmbedding) }))
      .filter((s) => s.score >= BEHAVIOR_RULE_SIMILARITY_THRESHOLD)
      .sort((a, b) => b.score - a.score)
      .slice(0, BEHAVIOR_RULE_MAX_SEMANTIC_MATCHES)
      .map((s) => s.rule);

    return [...coreRules, ...notYetEmbedded, ...scored];
  }

  private resolveObjectionResponse(
    playbooks: V3GlobalContext['objectionPlaybooks'],
    matchedObjectionPlaybook: string | null | undefined,
    segmentId: string | null | undefined,
  ): V3GlobalContext['objectionPlaybooks'][number] | null {
    if (!matchedObjectionPlaybook || matchedObjectionPlaybook === 'NONE') {
      return null;
    }
    const candidates = playbooks.filter(
      (p: any) => p.objectionType === matchedObjectionPlaybook,
    );
    if (candidates.length === 0) return null;

    const segmentSpecific = segmentId
      ? candidates.find((p: any) => p.segmentId === segmentId)
      : undefined;
    if (segmentSpecific) return segmentSpecific;

    return candidates.find((p: any) => !p.segmentId) ?? candidates[0];
  }
}
