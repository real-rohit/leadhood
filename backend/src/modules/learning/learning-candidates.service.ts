import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  agentVersions,
  evidenceLinks,
  learningApprovals,
  learningCandidates,
  learningConflicts,
  playbookItems,
} from '../../core/database/schema/learning.js';
import { evaluations } from '../../core/database/schema/ai_eval.js';
import { orgModuleOn } from '../../shared/utils/org-modules-gate.util.js';
import { appendLedgerEvent } from '../ledger/ledger-outbox.util.js';
import {
  LEARNING_MODULE_KEY,
  SOURCE_FOR_INPUT,
  TEACH_INPUT_KINDS,
  type EvidenceRef,
  type LearningActor,
  type LearningSettings,
  type LearningSource,
  type PlaybookItemView,
  type PlaybookKind,
  type PlaybookWhen,
  type TeachInput,
  type Understood,
} from './contracts.js';
import {
  normalizeUnderstood,
  LearningClassifierService,
} from './learning-classifier.service.js';
import { logLearningChange, withOrg } from './learning-db.util.js';
import {
  applyBriefingEdit,
  normaliseBrainText,
  type BriefingEdit,
} from './learning-briefing.util.js';
import {
  approvedItemAuthority,
  authorityFor,
  canDecide,
  capCheck,
  cleanWhen,
  isOwner,
  isOwnerOrAdmin,
  learningSignature,
  resolveConflict,
  riskTierFor,
  triggersOverlap,
  whoCanDecide,
  type ConflictOutcome,
} from './learning-rules.util.js';
import { LearningSettingsService } from './learning-settings.service.js';
import {
  LearningVersionsService,
  type VersionRollout,
} from './learning-versions.service.js';
import { itemWhen, toItemView, whenColumns } from './learning-views.util.js';

const SYSTEM_ACTOR = (organizationId: string): LearningActor => ({
  organizationId,
  userId: null,
  role: 'system',
  kind: 'system',
});

const EVIDENCE_KINDS = new Set([
  'ledger_event',
  'conversation',
  'message',
  'episode',
  'ai_mistake',
  'legacy_review',
  'coaching_session',
  'evaluation',
  // F3: a bot review correction links the v3 turn and the team's verdict (staff text).
  'brain_v3_turn',
  'bot_review_verdict',
]);

export interface CandidateDraft {
  source: LearningSource;
  inputText: string;
  understood: Understood;
  evidence?: EvidenceRef[];
  exampleRef?: string | null;
  legacyReviewId?: string | null;
  /** Mapped history: keep the old decision (approved / rejected) instead of queueing it. */
  historicalStatus?: 'approved' | 'rejected' | null;
  note?: string | null;
  conversationId?: string | null;
}

export type CreateOutcome =
  | { outcome: 'created'; candidate: any }
  | { outcome: 'blocked_by_authority'; candidate: any }
  | { outcome: 'already_rejected'; candidate: any }
  | { outcome: 'already_pending'; candidate: any }
  | { outcome: 'already_known'; item: PlaybookItemView };

export interface ApproveOptions {
  /** The approver's changes to what will be saved. */
  edit?: Partial<
    Pick<Understood, 'doText' | 'kind' | 'when' | 'factKey' | 'supersedesId'>
  > & {
    conflictsWith?: string[];
  };
  /** Retire this active item to make room (playbook full). */
  retireItemId?: string | null;
  /** 'live' (default), 'shadow', or a percent of conversations. */
  rollout?: VersionRollout;
  /** The evaluation the approver saw (P0 evaluations id). */
  /** The P0 evaluation (`evaluations.id`) the approver looked at; its score goes on the new version. */
  evaluationId?: string | null;
  reason?: string | null;
}

/**
 * Governed learning (spec §3 – §5): teaching inputs become candidates with evidence; the code decides
 * tier, authority and conflict outcome; only an allowed person approves; every approval makes a new
 * agent version. Off unless the org module `learningV3` is on.
 */
@Injectable()
export class LearningCandidatesService {
  private readonly logger = new Logger(LearningCandidatesService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: LearningSettingsService,
    private readonly versions: LearningVersionsService,
    private readonly classifier: LearningClassifierService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private get db() {
    return this.database.db;
  }

  async isOn(organizationId: string): Promise<boolean> {
    return orgModuleOn(this.db, organizationId, LEARNING_MODULE_KEY);
  }

  async assertOn(organizationId: string) {
    if (!(await this.isOn(organizationId)))
      throw new ForbiddenException(
        'AI training is not switched on for this business yet. A Leadhood admin can switch it on.',
      );
  }

  // ───────────────────────────── Reading ─────────────────────────────

  /** Rows of the items in the live version (what the brain runs on). */
  private async liveItemRows(tx: any, organizationId: string): Promise<any[]> {
    const [live] = await tx
      .select({ activeItemIds: agentVersions.activeItemIds })
      .from(agentVersions)
      .where(
        and(
          eq(agentVersions.organizationId, organizationId),
          eq(agentVersions.status, 'live'),
        ),
      )
      .limit(1);
    const ids: string[] = live?.activeItemIds ?? [];
    if (!ids.length) return [];
    return tx
      .select()
      .from(playbookItems)
      .where(
        and(
          eq(playbookItems.organizationId, organizationId),
          inArray(playbookItems.id, ids),
        ),
      );
  }

  private plan(actor: LearningActor, source: LearningSource, u: Understood) {
    const riskTier = riskTierFor({
      learningClass: u.learningClass,
      kind: u.kind,
      claim: u.claim,
      tierHint: u.tierHint,
    });
    const authority = authorityFor({
      learningClass: u.learningClass,
      source,
      proposerKind: actor.kind,
      proposerRole: actor.role,
    });
    const signature = learningSignature({
      learningClass: u.learningClass,
      kind: u.kind,
      when: u.when,
      doText: u.doText,
      factKey: u.factKey,
    });
    return { riskTier, authority, signature };
  }

  private validateInput(input: TeachInput) {
    if (!input || !TEACH_INPUT_KINDS.includes(input.inputKind))
      throw new BadRequestException(
        'Say what this is: instruction, corrected_reply, example_chat, explained_mistake or fact',
      );
    if (!String(input.text ?? '').trim())
      throw new BadRequestException('Write what the AI should learn');
    if (String(input.text).length > 8000)
      throw new BadRequestException('Keep it under 8,000 characters');
    if (input.inputKind === 'example_chat' && !input.conversationId)
      throw new BadRequestException('Pick the chat to use as an example');
  }

  private exampleRefFor(input: TeachInput): string | null {
    if (input.inputKind === 'example_chat' && input.conversationId)
      return `conversations:${input.conversationId}`;
    if (input.inputKind === 'corrected_reply' && input.messageId)
      return `messages:${input.messageId}`;
    return null;
  }

  private evidenceFor(input: TeachInput): EvidenceRef[] {
    const out: EvidenceRef[] = [...(input.evidence ?? [])];
    if (input.conversationId)
      out.push({ kind: 'conversation', id: input.conversationId });
    if (input.messageId) out.push({ kind: 'message', id: input.messageId });
    return out;
  }

  /**
   * Step one of teaching: what the AI understood, the tier, who must approve, and what it would collide
   * with. Saves nothing.
   */
  async preview(actor: LearningActor, input: TeachInput) {
    await this.assertOn(actor.organizationId);
    this.validateInput(input);
    const org = actor.organizationId;
    const source = SOURCE_FOR_INPUT[input.inputKind];
    const liveRows = await withOrg(this.db, org, (tx) =>
      this.liveItemRows(tx, org),
    );
    const views = liveRows.map(toItemView);
    const understood = input.understood
      ? normalizeUnderstood(
          input.understood,
          input,
          new Set(views.map((v) => v.id)),
        )
      : await this.classifier.classify(org, input, views);
    const p = this.plan(actor, source, understood);
    const settings = await this.settings.get(org);
    const checks = await withOrg(this.db, org, async (tx) => {
      const [rejected] = await tx
        .select({ id: learningCandidates.id, note: learningCandidates.note })
        .from(learningCandidates)
        .where(
          and(
            eq(learningCandidates.organizationId, org),
            eq(learningCandidates.signature, p.signature),
            eq(learningCandidates.status, 'rejected'),
          ),
        )
        .orderBy(desc(learningCandidates.createdAt))
        .limit(1);
      return { rejected };
    });
    const known = liveRows.find((r) => r.signature === p.signature);
    const conflicts = this.conflictsFor(
      liveRows,
      understood,
      p.authority,
      actor.role,
    ).map((c) => ({
      itemId: c.row.id,
      doText: c.row.doText,
      outcome: c.outcome,
    }));
    return {
      understood,
      learningClass: understood.learningClass,
      riskTier: p.riskTier,
      authority: p.authority,
      whoCanApprove: whoCanDecide(settings, {
        riskTier: p.riskTier,
        learningClass: understood.learningClass,
      }),
      rejectedBefore: checks.rejected ?? null,
      alreadyKnown: known ? toItemView(known) : null,
      conflicts,
      refused: understood.permissionChange
        ? 'Learning never changes permissions, tools or data access.'
        : null,
    };
  }

  /** Same-kind active items whose trigger overlaps and that the classifier (or a supersede) named. */
  private conflictsFor(
    liveRows: any[],
    u: Understood,
    authority: number,
    deciderRole?: string | null,
  ): Array<{ row: any; outcome: ConflictOutcome }> {
    if (u.learningClass === 'fact' || u.learningClass === 'policy') return [];
    const named = new Set([
      ...(u.conflictsWith ?? []),
      ...(u.supersedesId ? [u.supersedesId] : []),
    ]);
    const now = new Date();
    return liveRows
      .filter(
        (r) =>
          named.has(r.id) &&
          r.kind === u.kind &&
          triggersOverlap(itemWhen(r), u.when),
      )
      .map((r) => ({
        row: r,
        outcome: resolveConflict(
          {
            id: 'incoming',
            authority: approvedItemAuthority(authority, {
              deciderRole,
              explicitSupersede: u.supersedesId === r.id,
            }),
            when: u.when,
            scope: 'org',
            supersedesId: u.supersedesId ?? null,
            createdAt: now,
          },
          {
            id: r.id,
            authority: r.authority,
            when: itemWhen(r),
            scope: r.scope,
            supersedesId: r.supersedesId,
            createdAt: r.createdAt,
          },
        ),
      }));
  }

  /** Step two: save the candidate (classifies first when `understood` is not given). */
  async teach(actor: LearningActor, input: TeachInput) {
    await this.assertOn(actor.organizationId);
    this.validateInput(input);
    const org = actor.organizationId;
    const source = SOURCE_FOR_INPUT[input.inputKind];
    let understood: Understood;
    if (input.understood) {
      const ids = (
        await withOrg(this.db, org, (tx) => this.liveItemRows(tx, org))
      ).map((r) => r.id);
      understood = normalizeUnderstood(input.understood, input, new Set(ids));
    } else {
      const views = (
        await withOrg(this.db, org, (tx) => this.liveItemRows(tx, org))
      ).map(toItemView);
      understood = await this.classifier.classify(org, input, views);
    }
    if (understood.permissionChange)
      throw new BadRequestException(
        'Learning never changes permissions, tools or data access. Change them in Settings, Team.',
      );
    const created = await this.createCandidate(actor, {
      source,
      inputText: input.correctedText
        ? `${input.text}\n\nCorrected reply:\n${input.correctedText}`
        : input.text,
      understood,
      evidence: this.evidenceFor(input),
      exampleRef: this.exampleRefFor(input),
      conversationId: input.conversationId ?? null,
    });
    if (created.outcome !== 'created') return created;
    // A business fact from an owner / admin is live at once (spec §3.1); other teaching only when the
    // person asked to approve in the same step and may approve it.
    const isPerson = actor.kind !== 'ai' && !!actor.userId;
    const factNow =
      understood.learningClass === 'fact' &&
      isPerson &&
      isOwnerOrAdmin(actor.role);
    if (isPerson && (factNow || input.approveNow)) {
      const settings = await this.settings.get(org);
      const check = canDecide(
        settings,
        {
          riskTier: created.candidate.riskTier,
          learningClass: created.candidate.learningClass,
          proposerKind: created.candidate.proposerKind,
          proposerId: created.candidate.proposerId,
          claim: understood.claim,
          evidenceCount: created.candidate.evidence.length,
        },
        actor,
      );
      if (check.ok) {
        const approved = await this.approve(actor, created.candidate.id, {});
        return { ...approved, taught: true };
      }
      return { ...created, approveNote: check.reason };
    }
    return created;
  }

  /**
   * The one way a candidate is made (teaching, coaching, mapped legacy reviews, AI findings). A rejected
   * idea (same signature) comes back only with evidence it did not have; an idea already live or already
   * waiting is not queued twice; a commercial limit from someone without the authority is turned down
   * with a note for the owner.
   */
  async createCandidate(
    actor: LearningActor,
    d: CandidateDraft,
  ): Promise<CreateOutcome> {
    const org = actor.organizationId;
    const u = d.understood;
    const p = this.plan(actor, d.source, u);
    const evidence = (d.evidence ?? []).filter(
      (e) => e?.id && EVIDENCE_KINDS.has(e.kind),
    );
    const res = await withOrg(this.db, org, async (tx) => {
      if (!d.historicalStatus) {
        const liveRows = await this.liveItemRows(tx, org);
        const known = liveRows.find((r) => r.signature === p.signature);
        if (known)
          return { outcome: 'already_known' as const, item: toItemView(known) };
        const [pending] = await tx
          .select()
          .from(learningCandidates)
          .where(
            and(
              eq(learningCandidates.organizationId, org),
              eq(learningCandidates.signature, p.signature),
              inArray(learningCandidates.status, [
                'pending_approval',
                'deferred',
                'conflict',
              ]),
            ),
          )
          .limit(1);
        if (pending)
          return { outcome: 'already_pending' as const, id: pending.id };
      }
      let previousRejectedId: string | null = null;
      const [rejected] = await tx
        .select()
        .from(learningCandidates)
        .where(
          and(
            eq(learningCandidates.organizationId, org),
            eq(learningCandidates.signature, p.signature),
            eq(learningCandidates.status, 'rejected'),
          ),
        )
        .orderBy(desc(learningCandidates.createdAt))
        .limit(1);
      if (rejected && !d.historicalStatus) {
        const linked = await tx
          .select({
            k: evidenceLinks.evidenceKind,
            id: evidenceLinks.evidenceId,
          })
          .from(evidenceLinks)
          .where(
            and(
              eq(evidenceLinks.organizationId, org),
              eq(evidenceLinks.subjectKind, 'candidate'),
              eq(evidenceLinks.subjectId, rejected.id),
            ),
          );
        const seen = new Set(linked.map((l: any) => `${l.k}:${l.id}`));
        const fresh = evidence.filter((e) => !seen.has(`${e.kind}:${e.id}`));
        if (!fresh.length)
          return { outcome: 'already_rejected' as const, id: rejected.id };
        previousRejectedId = rejected.id;
      }

      // A limit / commercial promise from a person without the authority: kept, turned down, noted.
      const blocked =
        !d.historicalStatus &&
        actor.kind !== 'ai' &&
        actor.kind !== 'system' &&
        (u.learningClass === 'policy' || p.riskTier >= 3) &&
        !isOwner(actor.role);
      const status =
        d.historicalStatus ?? (blocked ? 'rejected' : 'pending_approval');
      const note = blocked
        ? 'Only the owner can set prices, discounts, promises and claims. Kept for the owner to see.'
        : (d.note ?? null);
      const [row] = await tx
        .insert(learningCandidates)
        .values({
          organizationId: org,
          source: d.source,
          inputText: d.inputText.slice(0, 10000),
          understood: u as any,
          learningClass: u.learningClass,
          proposal: {
            kind: u.kind ?? null,
            when: cleanWhen(u.when),
            doText: u.doText,
            factKey: u.factKey ?? null,
            claim: !!u.claim,
            supersedesId: u.supersedesId ?? null,
            conflictsWith: u.conflictsWith ?? [],
            scope: 'org',
            exampleRef: d.exampleRef ?? null,
          },
          riskTier: p.riskTier,
          authority: p.authority,
          status,
          signature: p.signature,
          proposerKind: actor.kind,
          proposerId: actor.userId,
          proposerRole: actor.role,
          previousRejectedId,
          legacyReviewId: d.legacyReviewId ?? null,
          note,
          decidedAt: status === 'pending_approval' ? null : new Date(),
        })
        .onConflictDoNothing()
        .returning();
      if (!row) return { outcome: 'already_pending' as const, id: null };
      if (evidence.length)
        await tx
          .insert(evidenceLinks)
          .values(
            evidence.map((e) => ({
              organizationId: org,
              subjectKind: 'candidate',
              subjectId: row.id,
              evidenceKind: e.kind,
              evidenceId: String(e.id),
              note: e.note ?? null,
            })),
          )
          .onConflictDoNothing();
      if (blocked)
        await tx.insert(learningApprovals).values({
          organizationId: org,
          candidateId: row.id,
          decision: 'auto_rejected',
          deciderKind: 'system',
          reason: note,
        });
      return {
        outcome: blocked
          ? ('blocked_by_authority' as const)
          : ('created' as const),
        id: row.id,
      };
    });
    if (res.outcome === 'already_known') return res;
    if (!res.id) {
      return { outcome: 'already_pending', candidate: null };
    }
    const candidate = await this.getCandidate(org, res.id);
    if (res.outcome === 'created' || res.outcome === 'blocked_by_authority') {
      if (!d.historicalStatus && d.source !== 'legacy_review') {
        await appendLedgerEvent(this.db, {
          organizationId: org,
          type:
            d.source === 'example_chat' || d.source === 'corrected_reply'
              ? 'training_example'
              : 'training_instruction',
          conversationId: d.conversationId ?? null,
          actorKind: actor.kind,
          actorId: actor.userId,
          sourceRef: `learning_candidates:${res.id}`,
          payload: {
            candidateId: res.id,
            source: d.source,
            learningClass: u.learningClass,
            riskTier: p.riskTier,
          },
        });
      }
      await logLearningChange(this.db, actor, {
        action:
          res.outcome === 'created' ? 'candidate_created' : 'candidate_blocked',
        resource: 'learning_candidate',
        resourceId: res.id,
        details: {
          source: d.source,
          learningClass: u.learningClass,
          riskTier: p.riskTier,
        },
      });
    }
    return { outcome: res.outcome, candidate };
  }

  // ───────────────────────────── Deciding ─────────────────────────────

  private async loadOpen(
    tx: any,
    org: string,
    id: string,
    allow: string[] = ['pending_approval', 'deferred'],
  ) {
    const [c] = await tx
      .select()
      .from(learningCandidates)
      .where(
        and(
          eq(learningCandidates.organizationId, org),
          eq(learningCandidates.id, id),
        ),
      )
      .limit(1)
      .for('update');
    if (!c) throw new NotFoundException('Learning change not found');
    if (!allow.includes(c.status))
      throw new BadRequestException('This change was already decided');
    return c;
  }

  private async evidenceCount(
    tx: any,
    org: string,
    id: string,
  ): Promise<number> {
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(evidenceLinks)
      .where(
        and(
          eq(evidenceLinks.organizationId, org),
          eq(evidenceLinks.subjectKind, 'candidate'),
          eq(evidenceLinks.subjectId, id),
        ),
      );
    return n;
  }

  private assertDecide(
    settings: LearningSettings,
    c: any,
    actor: LearningActor,
    evidenceCount: number,
    tier?: number,
  ) {
    const check = canDecide(
      settings,
      {
        riskTier: tier ?? c.riskTier,
        learningClass: c.learningClass,
        proposerKind: c.proposerKind,
        proposerId: c.proposerId,
        claim: !!c.proposal?.claim,
        evidenceCount,
      },
      actor,
    );
    if (!check.ok) throwDecisionRefusal(check.reason);
  }

  /**
   * Approve (optionally edited). Playbook changes run the conflict order first: a higher-standing item
   * wins (the candidate is turned down with a note), two same-level instructions open a question for the
   * owner and keep the older item live, otherwise the new item goes in and the one it beats is
   * superseded. The cap is checked ("retire one to add one"). A new agent version is made.
   */
  async approve(
    actor: LearningActor,
    id: string,
    opts: ApproveOptions = {},
    allowStatuses?: string[],
  ) {
    await this.assertOn(actor.organizationId);
    const org = actor.organizationId;
    const settings = await this.settings.get(org);
    const result = await withOrg(this.db, org, async (tx) => {
      const c = await this.loadOpen(tx, org, id, allowStatuses);
      const ev = opts.evaluationId
        ? await loadEvaluation(tx, org, opts.evaluationId)
        : null;
      const nEvidence = await this.evidenceCount(tx, org, id);
      const before = c.proposal ?? {};
      const edit = opts.edit ?? {};
      const proposal = {
        ...before,
        ...(edit.doText !== undefined
          ? { doText: String(edit.doText).trim().slice(0, 2000) }
          : {}),
        ...(edit.kind !== undefined ? { kind: edit.kind } : {}),
        ...(edit.when !== undefined ? { when: cleanWhen(edit.when) } : {}),
        ...(edit.factKey !== undefined ? { factKey: edit.factKey } : {}),
        ...(edit.supersedesId !== undefined
          ? { supersedesId: edit.supersedesId }
          : {}),
        ...(edit.conflictsWith !== undefined
          ? { conflictsWith: edit.conflictsWith }
          : {}),
      };
      if (!String(proposal.doText ?? '').trim())
        throw new BadRequestException('Write what the AI should learn');
      const edited = Object.keys(edit).length > 0;
      const tier = Math.max(
        c.riskTier,
        riskTierFor({
          learningClass: c.learningClass,
          kind: proposal.kind,
          claim: proposal.claim,
        }),
      );
      this.assertDecide(settings, c, actor, nEvidence, tier);
      const signature = learningSignature({
        learningClass: c.learningClass,
        kind: proposal.kind,
        when: proposal.when,
        doText: proposal.doText,
        factKey: proposal.factKey,
      });
      if (edited)
        await tx.insert(learningApprovals).values({
          organizationId: org,
          candidateId: c.id,
          decision: 'edited',
          deciderKind: actor.kind,
          deciderId: actor.userId,
          deciderRole: actor.role,
          edit: { before, after: proposal },
        });

      const now = new Date();
      const finish = async (
        patch: Record<string, unknown>,
        decision: string,
        reason?: string | null,
      ) => {
        await tx
          .update(learningCandidates)
          .set({
            ...patch,
            proposal,
            signature,
            riskTier: tier,
            decidedAt: now,
            updatedAt: now,
          })
          .where(
            and(
              eq(learningCandidates.organizationId, org),
              eq(learningCandidates.id, c.id),
            ),
          );
        await tx.insert(learningApprovals).values({
          organizationId: org,
          candidateId: c.id,
          decision,
          deciderKind: decision === 'auto_rejected' ? 'system' : actor.kind,
          deciderId: decision === 'auto_rejected' ? null : actor.userId,
          deciderRole: decision === 'auto_rejected' ? null : actor.role,
          evaluationId: ev?.id ?? null,
          reason: reason ?? opts.reason ?? null,
        });
      };

      // F5: an exact briefing / handbook text change, applied as written (before must still be there).
      if (c.learningClass === 'briefing_edit') {
        const [live] = await tx
          .select()
          .from(agentVersions)
          .where(and(eq(agentVersions.organizationId, org), eq(agentVersions.status, 'live')))
          .limit(1);
        if (!live)
          throw new BadRequestException('There is no AI setup to edit yet. Draft the new AI setup first.');
        const next = applyBriefingEdit(
          { briefing: live.briefing, handbook: (live.handbook ?? []) as any },
          proposal.briefingEdit as BriefingEdit,
        );
        normaliseBrainText(
          { briefing: next.briefing, handbook: next.handbook },
          { briefing: live.briefing, handbook: (live.handbook ?? []) as any, businessFacts: (live.businessFacts ?? []) as any, hardPolicySummary: '', teamContacts: [] },
        );
        const version = await this.versions.createVersionTx(tx, org, {
          authorKind: c.proposerKind,
          authorId: c.proposerId,
          approverId: actor.userId,
          candidateId: c.id,
          changeSummary: `Briefing edit: ${proposal.doText}`,
          briefing: next.briefing,
          handbook: next.handbook,
          rollout: opts.rollout ?? 'live',
          evaluationId: ev?.id ?? null,
          evalScore: ev?.score ?? null,
        });
        await finish({ status: 'approved', appliedVersionId: version.id }, 'approved');
        return { outcome: 'approved' as const, version };
      }

      // Business fact: carried in the version snapshot; the memory store gets it after the commit.
      if (c.learningClass === 'fact') {
        const key = String(proposal.factKey || signature.slice(0, 12));
        const version = await this.versions.createVersionTx(tx, org, {
          authorKind: c.proposerKind,
          authorId: c.proposerId,
          approverId: actor.userId,
          candidateId: c.id,
          changeSummary: `Fact: ${proposal.doText}`,
          addFacts: [{ key, value: proposal.doText }],
          rollout: opts.rollout ?? 'live',
          evaluationId: ev?.id ?? null,
          evalScore: ev?.score ?? null,
        });
        await finish(
          { status: 'approved', appliedVersionId: version.id },
          'approved',
        );
        return {
          outcome: 'approved' as const,
          version,
          fact: { key, value: proposal.doText },
        };
      }

      // A limit: approved and recorded; the policy store (P3) turns it into a policy version.
      if (c.learningClass === 'policy') {
        await finish(
          {
            status: 'approved',
            note: 'Approved. The limit takes effect when it is saved in the policy settings.',
          },
          'approved',
        );
        return { outcome: 'approved_policy' as const };
      }

      // Playbook item.
      const liveRows = await this.liveItemRows(tx, org);
      if (liveRows.some((r) => r.signature === signature))
        throw new BadRequestException('The AI already works this way');
      const u: Understood = {
        learningClass: c.learningClass,
        kind: proposal.kind as PlaybookKind,
        when: proposal.when as PlaybookWhen,
        doText: proposal.doText,
        conflictsWith: proposal.conflictsWith ?? [],
        supersedesId: proposal.supersedesId ?? null,
        summary: '',
      };
      const collisions = this.conflictsFor(
        liveRows,
        u,
        c.authority,
        actor.role,
      );
      const higher = collisions.find((x) => x.outcome === 'existing_wins');
      if (higher) {
        const reason = `Turned down: an item with higher standing says otherwise ("${String(higher.row.doText).slice(0, 160)}").`;
        await finish(
          { status: 'rejected', note: reason },
          'auto_rejected',
          reason,
        );
        return {
          outcome: 'blocked_by_higher_authority' as const,
          itemId: higher.row.id,
        };
      }
      const open = collisions.find((x) => x.outcome === 'open_question');
      if (open) {
        const [conflict] = await tx
          .insert(learningConflicts)
          .values({
            organizationId: org,
            candidateId: c.id,
            activeItemId: open.row.id,
            question: `Two instructions disagree. Live now: "${String(open.row.doText).slice(0, 300)}". New: "${String(proposal.doText).slice(0, 300)}". Which one should the AI follow?`,
          })
          .returning();
        await tx
          .update(learningCandidates)
          .set({ status: 'conflict', proposal, signature, updatedAt: now })
          .where(
            and(
              eq(learningCandidates.organizationId, org),
              eq(learningCandidates.id, c.id),
            ),
          );
        return { outcome: 'conflict' as const, conflictId: conflict.id };
      }
      const beaten = collisions
        .filter((x) => x.outcome === 'new_wins')
        .map((x) => x.row);
      const retire = opts.retireItemId
        ? liveRows.find((r) => r.id === opts.retireItemId)
        : null;
      if (opts.retireItemId && !retire)
        throw new BadRequestException('The item to retire is not live');
      const cap = capCheck({
        activeCount: liveRows.length,
        cap: settings.playbookCap,
        adds: 1,
        removes:
          beaten.length +
          (retire && !beaten.some((b) => b.id === retire.id) ? 1 : 0),
      });
      if (!cap.ok)
        throw new BadRequestException(
          'The playbook is full. Pick one item to retire to add this one.',
        );

      const supersedes = beaten[0] ?? null;
      const [item] = await tx
        .insert(playbookItems)
        .values({
          organizationId: org,
          kind: proposal.kind,
          ...whenColumns(cleanWhen(proposal.when)),
          doText: proposal.doText,
          exampleRef: proposal.exampleRef ?? null,
          scope: proposal.scope ?? 'org',
          source: c.source,
          sourceActorKind: c.proposerKind,
          sourceActorId: c.proposerId,
          authority: approvedItemAuthority(c.authority, {
            deciderRole: actor.role,
            explicitSupersede: !!proposal.supersedesId,
          }),
          riskTier: tier,
          status: 'active',
          version: supersedes ? supersedes.version + 1 : 1,
          supersedesId: supersedes?.id ?? null,
          signature,
          candidateId: c.id,
        })
        .returning();
      if (beaten.length)
        await tx
          .update(playbookItems)
          .set({ status: 'superseded', updatedAt: now })
          .where(
            and(
              eq(playbookItems.organizationId, org),
              inArray(
                playbookItems.id,
                beaten.map((b) => b.id),
              ),
            ),
          );
      if (retire && !beaten.some((b) => b.id === retire.id))
        await tx
          .update(playbookItems)
          .set({ status: 'expired', updatedAt: now })
          .where(
            and(
              eq(playbookItems.organizationId, org),
              eq(playbookItems.id, retire.id),
            ),
          );
      // The item carries the candidate's evidence.
      await tx.execute(sql`
        INSERT INTO evidence_links (organization_id, subject_kind, subject_id, evidence_kind, evidence_id, note)
        SELECT organization_id, 'item', ${item.id}::uuid, evidence_kind, evidence_id, note FROM evidence_links
        WHERE organization_id = ${org}::uuid AND subject_kind = 'candidate' AND subject_id = ${c.id}::uuid
        ON CONFLICT DO NOTHING`);
      const version = await this.versions.createVersionTx(tx, org, {
        authorKind: c.proposerKind,
        authorId: c.proposerId,
        approverId: actor.userId,
        candidateId: c.id,
        changeSummary: `${proposal.kind}: ${proposal.doText}`,
        addItemIds: [item.id],
        removeItemIds: [
          ...beaten.map((b) => b.id),
          ...(retire ? [retire.id] : []),
        ],
        rollout: opts.rollout ?? 'live',
        evaluationId: ev?.id ?? null,
        evalScore: ev?.score ?? null,
      });
      await finish(
        {
          status: 'approved',
          appliedItemId: item.id,
          appliedVersionId: version.id,
        },
        'approved',
      );
      return {
        outcome: 'approved' as const,
        version,
        item,
        supersededIds: beaten.map((b) => b.id),
        retiredId: retire?.id ?? null,
      };
    });

    await logLearningChange(this.db, actor, {
      action:
        result.outcome === 'conflict'
          ? 'candidate_conflict'
          : `candidate_${result.outcome}`,
      resource: 'learning_candidate',
      resourceId: id,
      agentVersionId: (result as any).version?.id ?? null,
      details: {
        outcome: result.outcome,
        versionNo: (result as any).version?.versionNo ?? null,
        evaluationId: opts.evaluationId ?? null,
      },
    });
    if ((result as any).version) {
      const v = (result as any).version;
      await logLearningChange(this.db, actor, {
        action: 'version_created',
        resource: 'agent_version',
        resourceId: v.id,
        agentVersionId: v.id,
        details: {
          versionNo: v.versionNo,
          rolloutPercent: v.rolloutPercent,
          candidateId: id,
        },
      });
    }
    if (result.outcome === 'approved' && (result as any).fact)
      await this.saveFactToMemory(actor, (result as any).fact);
    return {
      outcome: result.outcome,
      conflictId: (result as any).conflictId ?? null,
      versionId: (result as any).version?.id ?? null,
      versionNo: (result as any).version?.versionNo ?? null,
      itemId: (result as any).item?.id ?? null,
      supersededIds: (result as any).supersededIds ?? [],
      retiredId: (result as any).retiredId ?? null,
      candidate: await this.getCandidate(org, id),
    };
  }

  /** Best effort: the approved business fact also goes to the trusted org memory (agent memory v2). */
  private async saveFactToMemory(
    actor: LearningActor,
    fact: { key: string; value: string },
  ) {
    if (!actor.userId) return;
    try {
      const { MemoryService } = await import('../memory/memory.service.js');
      const memory = this.moduleRef.get(MemoryService, { strict: false });
      await memory.add(
        {
          organizationId: actor.organizationId,
          userId: actor.userId,
          role: actor.role,
        },
        {
          scopeKind: 'org',
          text: fact.value,
          memType: 'semantic',
          slotKey: fact.key,
          pinned: true,
        },
      );
    } catch (err) {
      this.logger.warn(
        `fact not copied to memory for ${actor.organizationId}: ${(err as Error)?.message}`,
      );
    }
  }

  async reject(actor: LearningActor, id: string, reason?: string | null) {
    await this.assertOn(actor.organizationId);
    const org = actor.organizationId;
    const settings = await this.settings.get(org);
    await withOrg(this.db, org, async (tx) => {
      const c = await this.loadOpen(tx, org, id, [
        'pending_approval',
        'deferred',
        'conflict',
      ]);
      this.assertDecide(
        settings,
        c,
        actor,
        await this.evidenceCount(tx, org, id),
      );
      const now = new Date();
      await tx
        .update(learningCandidates)
        .set({
          status: 'rejected',
          decidedAt: now,
          updatedAt: now,
          note: reason ?? c.note,
        })
        .where(
          and(
            eq(learningCandidates.organizationId, org),
            eq(learningCandidates.id, id),
          ),
        );
      await tx.insert(learningApprovals).values({
        organizationId: org,
        candidateId: id,
        decision: 'rejected',
        deciderKind: actor.kind,
        deciderId: actor.userId,
        deciderRole: actor.role,
        reason: reason ?? null,
      });
      await tx
        .update(learningConflicts)
        .set({
          status: 'keep_existing',
          resolvedBy: actor.userId,
          resolvedAt: now,
        })
        .where(
          and(
            eq(learningConflicts.organizationId, org),
            eq(learningConflicts.candidateId, id),
            eq(learningConflicts.status, 'open'),
          ),
        );
    });
    await logLearningChange(this.db, actor, {
      action: 'candidate_rejected',
      resource: 'learning_candidate',
      resourceId: id,
      details: { reason: reason ?? null },
    });
    return this.getCandidate(org, id);
  }

  /** "Later": stays waiting with a review date (default in 7 days). */
  async defer(
    actor: LearningActor,
    id: string,
    opts: { reviewAt?: string | null; reason?: string | null } = {},
  ) {
    await this.assertOn(actor.organizationId);
    const org = actor.organizationId;
    const settings = await this.settings.get(org);
    const reviewAt = opts.reviewAt
      ? new Date(opts.reviewAt)
      : new Date(Date.now() + 7 * 86400_000);
    if (Number.isNaN(reviewAt.getTime()))
      throw new BadRequestException('Pick a valid date');
    await withOrg(this.db, org, async (tx) => {
      const c = await this.loadOpen(tx, org, id);
      this.assertDecide(
        settings,
        c,
        actor,
        await this.evidenceCount(tx, org, id),
      );
      await tx
        .update(learningCandidates)
        .set({ status: 'deferred', reviewAt, updatedAt: new Date() })
        .where(
          and(
            eq(learningCandidates.organizationId, org),
            eq(learningCandidates.id, id),
          ),
        );
      await tx.insert(learningApprovals).values({
        organizationId: org,
        candidateId: id,
        decision: 'deferred',
        deciderKind: actor.kind,
        deciderId: actor.userId,
        deciderRole: actor.role,
        reason: opts.reason ?? null,
      });
    });
    await logLearningChange(this.db, actor, {
      action: 'candidate_deferred',
      resource: 'learning_candidate',
      resourceId: id,
      details: { reviewAt: reviewAt.toISOString() },
    });
    return this.getCandidate(org, id);
  }

  /** Owner answers an open conflict: keep the live item, use the new one instead, or keep both. */
  async resolveConflict(
    actor: LearningActor,
    conflictId: string,
    decision: 'keep_existing' | 'use_new' | 'both',
    opts: Pick<ApproveOptions, 'retireItemId' | 'rollout'> = {},
  ) {
    await this.assertOn(actor.organizationId);
    if (actor.kind === 'ai' || !actor.userId || !isOwner(actor.role))
      throw new ForbiddenException(
        'Only the owner can settle two instructions that disagree',
      );
    if (!['keep_existing', 'use_new', 'both'].includes(decision))
      throw new BadRequestException('Pick keep_existing, use_new or both');
    const org = actor.organizationId;
    const conflict = await withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .select()
        .from(learningConflicts)
        .where(
          and(
            eq(learningConflicts.organizationId, org),
            eq(learningConflicts.id, conflictId),
          ),
        )
        .limit(1);
      if (!row) throw new NotFoundException('Question not found');
      if (row.status !== 'open')
        throw new BadRequestException('This question was already answered');
      await tx
        .update(learningConflicts)
        .set({
          status: decision,
          resolvedBy: actor.userId,
          resolvedAt: new Date(),
        })
        .where(
          and(
            eq(learningConflicts.organizationId, org),
            eq(learningConflicts.id, conflictId),
          ),
        );
      return row;
    });
    await logLearningChange(this.db, actor, {
      action: 'conflict_resolved',
      resource: 'learning_conflict',
      resourceId: conflictId,
      details: { decision },
    });
    if (decision === 'keep_existing')
      return this.reject(
        actor,
        conflict.candidateId,
        'The owner kept the live instruction',
      );
    const c = await this.getCandidate(org, conflict.candidateId);
    const others = (c.proposal?.conflictsWith ?? []).filter(
      (x: string) => x !== conflict.activeItemId,
    );
    return this.approve(
      actor,
      conflict.candidateId,
      {
        ...opts,
        edit:
          decision === 'use_new'
            ? {
                supersedesId: conflict.activeItemId,
                conflictsWith: [...others, conflict.activeItemId],
              }
            : { conflictsWith: others },
      },
      ['conflict'],
    );
  }

  /** Take an item out of the live playbook (a new version without it). */
  async retireItem(
    actor: LearningActor,
    itemId: string,
    reason?: string | null,
  ) {
    await this.assertOn(actor.organizationId);
    if (actor.kind === 'ai' || !actor.userId || !isOwnerOrAdmin(actor.role))
      throw new ForbiddenException(
        'Only the owner or an admin can retire what the AI learned',
      );
    const org = actor.organizationId;
    const version = await withOrg(this.db, org, async (tx) => {
      const live = await this.liveItemRows(tx, org);
      const item = live.find((r) => r.id === itemId);
      if (!item)
        throw new NotFoundException('This item is not in the live playbook');
      await tx
        .update(playbookItems)
        .set({ status: 'expired', updatedAt: new Date() })
        .where(
          and(
            eq(playbookItems.organizationId, org),
            eq(playbookItems.id, itemId),
          ),
        );
      return this.versions.createVersionTx(tx, org, {
        authorKind: actor.kind,
        authorId: actor.userId,
        approverId: actor.userId,
        changeSummary: `Retired: ${String(item.doText).slice(0, 200)}`,
        removeItemIds: [itemId],
        rollout: 'live',
      });
    });
    await logLearningChange(this.db, actor, {
      action: 'item_retired',
      resource: 'playbook_item',
      resourceId: itemId,
      agentVersionId: version.id,
      details: { versionNo: version.versionNo, reason: reason ?? null },
    });
    return { itemId, versionId: version.id, versionNo: version.versionNo };
  }

  /**
   * Tier 1 auto-apply (P12 calls this after a passed replay). Only with the owner's setting on, only tier 1
   * wording, only a passed evaluation; goes live for 10 % of conversations first. Decided by the system
   * (the setting is the owner's standing decision), never by the AI that proposed it.
   */
  async maybeAutoApply(
    organizationId: string,
    candidateId: string,
    evaluationId: string,
  ) {
    if (!(await this.isOn(organizationId)))
      return { applied: false, reason: 'module_off' };
    const settings = await this.settings.get(organizationId);
    if (!settings.tier1AutoApply)
      return { applied: false, reason: 'setting_off' };
    const c = await this.getCandidate(organizationId, candidateId);
    // Passed = the P0 run finished with zero hard-limit failures and a score not below the live version's.
    const evaluation = await withOrg(this.db, organizationId, async (tx) => {
      const ev = await loadEvaluation(tx, organizationId, evaluationId);
      const [live] = await tx
        .select({ evalScore: agentVersions.evalScore })
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, organizationId),
            eq(agentVersions.status, 'live'),
          ),
        )
        .limit(1);
      return {
        ...ev,
        liveScore: live?.evalScore == null ? null : Number(live.evalScore),
      };
    });
    if (!evaluationPassed(evaluation))
      return { applied: false, reason: 'not_passed' };
    if (
      c.riskTier !== 1 ||
      c.learningClass !== 'style' ||
      c.status !== 'pending_approval'
    )
      return { applied: false, reason: 'not_tier1' };
    const actor = SYSTEM_ACTOR(organizationId);
    const result = await withOrg(this.db, organizationId, async (tx) => {
      const live = await this.liveItemRows(tx, organizationId);
      if (live.some((r) => r.signature === c.signature)) return null;
      if (
        !capCheck({
          activeCount: live.length,
          cap: settings.playbookCap,
          adds: 1,
          removes: 0,
        }).ok
      )
        return null;
      const p = c.proposal;
      const [item] = await tx
        .insert(playbookItems)
        .values({
          organizationId,
          kind: p.kind ?? 'style',
          ...whenColumns(cleanWhen(p.when)),
          doText: p.doText,
          source: c.source,
          sourceActorKind: c.proposerKind,
          sourceActorId: c.proposerId,
          authority: approvedItemAuthority(c.authority, {}),
          riskTier: 1,
          status: 'active',
          signature: c.signature,
          candidateId: c.id,
        })
        .returning();
      const version = await this.versions.createVersionTx(tx, organizationId, {
        authorKind: c.proposerKind,
        authorId: c.proposerId,
        approverId: null,
        candidateId: c.id,
        changeSummary: `style (auto, 10%): ${p.doText}`,
        addItemIds: [item.id],
        rollout: 10,
        evaluationId: evaluation.id,
        evalScore: evaluation.score,
      });
      const now = new Date();
      await tx
        .update(learningCandidates)
        .set({
          status: 'approved',
          appliedItemId: item.id,
          appliedVersionId: version.id,
          decidedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(learningCandidates.organizationId, organizationId),
            eq(learningCandidates.id, c.id),
          ),
        );
      await tx.insert(learningApprovals).values({
        organizationId,
        candidateId: c.id,
        decision: 'auto_applied',
        deciderKind: 'system',
        evaluationId: evaluation.id,
        reason: 'Tier 1 auto-apply is on and the test passed',
      });
      return version;
    });
    if (!result) return { applied: false, reason: 'cap_or_known' };
    await logLearningChange(this.db, actor, {
      action: 'candidate_auto_applied',
      resource: 'learning_candidate',
      resourceId: candidateId,
      agentVersionId: result.id,
      details: { versionNo: result.versionNo, evaluationId: evaluation.id },
    });
    return { applied: true, versionId: result.id };
  }

  // ───────────────────────────── Lists ─────────────────────────────

  async getCandidate(organizationId: string, id: string) {
    const settings = await this.settings.get(organizationId);
    return withOrg(this.db, organizationId, async (tx) => {
      const [c] = await tx
        .select()
        .from(learningCandidates)
        .where(
          and(
            eq(learningCandidates.organizationId, organizationId),
            eq(learningCandidates.id, id),
          ),
        )
        .limit(1);
      if (!c) throw new NotFoundException('Learning change not found');
      const [ev, decisions] = await Promise.all([
        tx
          .select()
          .from(evidenceLinks)
          .where(
            and(
              eq(evidenceLinks.organizationId, organizationId),
              eq(evidenceLinks.subjectKind, 'candidate'),
              eq(evidenceLinks.subjectId, id),
            ),
          ),
        tx
          .select()
          .from(learningApprovals)
          .where(
            and(
              eq(learningApprovals.organizationId, organizationId),
              eq(learningApprovals.candidateId, id),
            ),
          )
          .orderBy(learningApprovals.createdAt),
      ]);
      return this.candidateView(settings, c, ev, decisions);
    });
  }

  private candidateView(
    settings: LearningSettings,
    c: any,
    ev: any[],
    decisions: any[],
  ) {
    return {
      id: c.id,
      source: c.source,
      inputText: c.inputText,
      understood: c.understood,
      learningClass: c.learningClass,
      proposal: c.proposal,
      riskTier: c.riskTier,
      authority: c.authority,
      status: c.status,
      signature: c.signature,
      proposerKind: c.proposerKind,
      proposerId: c.proposerId,
      proposerRole: c.proposerRole,
      previousRejectedId: c.previousRejectedId,
      legacyReviewId: c.legacyReviewId,
      appliedItemId: c.appliedItemId,
      appliedVersionId: c.appliedVersionId,
      note: c.note,
      reviewAt: c.reviewAt,
      decidedAt: c.decidedAt,
      createdAt: c.createdAt,
      whoCanApprove: whoCanDecide(settings, c),
      evidence: ev.map((e) => ({
        kind: e.evidenceKind,
        id: e.evidenceId,
        note: e.note,
      })),
      decisions: decisions.map((d) => ({
        decision: d.decision,
        deciderKind: d.deciderKind,
        deciderId: d.deciderId,
        deciderRole: d.deciderRole,
        evaluationId: d.evaluationId,
        reason: d.reason,
        edit: d.edit,
        at: d.createdAt,
      })),
    };
  }

  async listCandidates(
    organizationId: string,
    opts: { status?: string[]; limit?: number; source?: string } = {},
  ) {
    const settings = await this.settings.get(organizationId);
    const statuses = opts.status?.length
      ? opts.status
      : ['pending_approval', 'deferred', 'conflict'];
    return withOrg(this.db, organizationId, async (tx) => {
      const conds = [
        eq(learningCandidates.organizationId, organizationId),
        inArray(learningCandidates.status, statuses as any),
      ];
      if (opts.source)
        conds.push(eq(learningCandidates.source, opts.source as any));
      const rows = await tx
        .select()
        .from(learningCandidates)
        .where(and(...conds))
        .orderBy(desc(learningCandidates.createdAt))
        .limit(Math.min(Math.max(1, opts.limit ?? 50), 200));
      if (!rows.length) return [];
      const ids = rows.map((r: any) => r.id);
      const [ev, decisions] = await Promise.all([
        tx
          .select()
          .from(evidenceLinks)
          .where(
            and(
              eq(evidenceLinks.organizationId, organizationId),
              eq(evidenceLinks.subjectKind, 'candidate'),
              inArray(evidenceLinks.subjectId, ids),
            ),
          ),
        tx
          .select()
          .from(learningApprovals)
          .where(
            and(
              eq(learningApprovals.organizationId, organizationId),
              inArray(learningApprovals.candidateId, ids),
            ),
          )
          .orderBy(learningApprovals.createdAt),
      ]);
      return rows.map((c: any) =>
        this.candidateView(
          settings,
          c,
          ev.filter((e: any) => e.subjectId === c.id),
          decisions.filter((d: any) => d.candidateId === c.id),
        ),
      );
    });
  }

  /** "What it knows": the live version's playbook and facts, with the cap. */
  async listPlaybook(organizationId: string) {
    const settings = await this.settings.get(organizationId);
    return withOrg(this.db, organizationId, async (tx) => {
      const [live] = await tx
        .select()
        .from(agentVersions)
        .where(
          and(
            eq(agentVersions.organizationId, organizationId),
            eq(agentVersions.status, 'live'),
          ),
        )
        .limit(1);
      const rows = await this.liveItemRows(tx, organizationId);
      return {
        version: live
          ? {
              id: live.id,
              versionNo: live.versionNo,
              rolloutPercent: live.rolloutPercent,
            }
          : null,
        cap: settings.playbookCap,
        activeCount: rows.length,
        items: rows.map(toItemView),
        businessFacts: live?.businessFacts ?? [],
        handbookTopics: (live?.handbook ?? []).map((h: any) => ({
          topic: h.topic,
          title: h.title,
        })),
      };
    });
  }

  async listConflicts(organizationId: string, status: string = 'open') {
    return withOrg<any[]>(this.db, organizationId, (tx) =>
      tx
        .select()
        .from(learningConflicts)
        .where(
          and(
            eq(learningConflicts.organizationId, organizationId),
            eq(learningConflicts.status, status),
          ),
        )
        .orderBy(desc(learningConflicts.createdAt))
        .limit(100),
    );
  }

  /** For P4 / P12: the reply used these items (counts `last_used_at`). */
  async markUsed(organizationId: string, itemIds: string[]) {
    if (!itemIds?.length) return;
    await withOrg(this.db, organizationId, (tx) =>
      tx
        .update(playbookItems)
        .set({ lastUsedAt: new Date() })
        .where(
          and(
            eq(playbookItems.organizationId, organizationId),
            inArray(playbookItems.id, itemIds),
          ),
        ),
    );
  }

  /** For P7 / P12: an episode outcome says the item helped or hurt. */
  async recordEffect(
    organizationId: string,
    itemId: string,
    effect: 'helped' | 'hurt',
  ) {
    await withOrg(this.db, organizationId, (tx) =>
      tx
        .update(playbookItems)
        .set(
          effect === 'helped'
            ? { helpedCount: sql`${playbookItems.helpedCount} + 1` }
            : { hurtCount: sql`${playbookItems.hurtCount} + 1` },
        )
        .where(
          and(
            eq(playbookItems.organizationId, organizationId),
            eq(playbookItems.id, itemId),
          ),
        ),
    );
  }

  // ───────────────────────────── Coaching (old Coach screen) ─────────────────────────────

  /**
   * The Coach's drafted rule, routed through the candidate checks (signature, duplicates, tier,
   * evidence) instead of a direct insert into ai_learning_reviews. Used only while learningV3 is on.
   */
  /**
   * F5: propose an exact change of the briefing or one handbook topic (teaching, the reflector's
   * briefing run, MCP). Waits for approval like any tier-2 change; on approval the before text is
   * replaced by the after text exactly (`applyBriefingEdit`).
   */
  async proposeBriefingEdit(
    actor: LearningActor,
    edit: BriefingEdit & { reason: string },
    evidence: Array<{ kind: string; id: string; note?: string | null }> = [],
  ): Promise<CreateOutcome> {
    await this.assertOn(actor.organizationId);
    const org = actor.organizationId;
    const reason = String(edit.reason ?? '').trim();
    if (!reason) throw new BadRequestException('Write in a few words what you changed');
    if (!String(edit.after ?? '').trim() && !String(edit.before ?? '').trim())
      throw new BadRequestException('Write the new text');
    const briefingEdit: BriefingEdit = {
      target: edit.target === 'handbook' ? 'handbook' : 'briefing',
      topic: edit.topic ?? null,
      title: edit.title ?? null,
      before: String(edit.before ?? ''),
      after: String(edit.after ?? ''),
    };
    const signature = learningSignature({
      learningClass: 'briefing_edit',
      kind: null as any,
      when: {},
      doText: `${briefingEdit.target}:${briefingEdit.topic ?? ''}:${briefingEdit.before}=>${briefingEdit.after}`,
    });
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .insert(learningCandidates)
        .values({
          organizationId: org,
          source: actor.kind === 'ai' ? 'ai_inferred' : 'owner_instruction',
          inputText: reason.slice(0, 10000),
          understood: { learningClass: 'briefing_edit', doText: reason, summary: reason } as any,
          learningClass: 'briefing_edit',
          proposal: { kind: null, when: {}, doText: reason.slice(0, 2000), briefingEdit, scope: 'org' },
          riskTier: 2,
          authority: authorityFor({
            learningClass: 'briefing_edit',
            source: actor.kind === 'ai' ? 'ai_inferred' : 'owner_instruction',
            proposerKind: actor.kind,
            proposerRole: actor.role,
          } as any),
          status: 'pending_approval',
          signature,
          proposerKind: actor.kind,
          proposerId: actor.userId,
          proposerRole: actor.role,
        })
        .onConflictDoNothing()
        .returning();
      if (!row) return { outcome: 'already_pending' as const, candidate: null };
      const ev = evidence.filter((e) => e?.id && EVIDENCE_KINDS.has(e.kind as any));
      if (ev.length)
        await tx
          .insert(evidenceLinks)
          .values(ev.map((e) => ({ organizationId: org, subjectKind: 'candidate', subjectId: row.id, evidenceKind: e.kind, evidenceId: String(e.id), note: e.note ?? null })))
          .onConflictDoNothing();
      return { outcome: 'created' as const, candidate: row };
    });
  }

  async createFromCoaching(
    organizationId: string,
    draft: {
      ruleType?: string;
      category?: string | null;
      ruleName?: string;
      proposedRule: string;
      rationale?: string | null;
      feedbackText?: string | null;
      conversationId?: string | null;
      messageId?: string | null;
      sessionId?: string | null;
      mistakeId?: string | null;
    },
  ): Promise<CreateOutcome> {
    const type = String(draft.ruleType || 'behavior_rule');
    const cat = String(draft.category || '').toLowerCase();
    const learningClass =
      type === 'negotiation_rule' || type === 'escalation_rule'
        ? 'policy'
        : cat === 'tone'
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
    const evidence: EvidenceRef[] = [];
    if (draft.conversationId)
      evidence.push({ kind: 'conversation', id: draft.conversationId });
    if (draft.messageId)
      evidence.push({ kind: 'message', id: draft.messageId });
    if (draft.sessionId)
      evidence.push({ kind: 'coaching_session', id: draft.sessionId });
    if (draft.mistakeId)
      evidence.push({ kind: 'ai_mistake', id: draft.mistakeId });
    return this.createCandidate(
      { organizationId, userId: null, role: 'system', kind: 'ai' },
      {
        source: 'coaching',
        inputText:
          [draft.feedbackText, draft.rationale].filter(Boolean).join('\n\n') ||
          draft.proposedRule,
        understood: {
          learningClass,
          kind,
          when: cleanWhen(null),
          doText: String(draft.proposedRule).slice(0, 2000),
          claim: false,
          permissionChange: false,
          conflictsWith: [],
          summary: draft.ruleName || String(draft.proposedRule).slice(0, 200),
        },
        evidence,
        conversationId: draft.conversationId ?? null,
      },
    );
  }
}

/**
 * The refusal as a fixed English sentence in a literal throw, so web and app can translate it (repo rule:
 * server errors stay fixed sentences). Same texts as canDecide's reasons.
 */
function throwDecisionRefusal(reason: string): never {
  switch (reason) {
    case 'You proposed this change, so someone else has to approve it.':
      throw new ForbiddenException(
        'You proposed this change, so someone else has to approve it.',
      );
    case 'Only the owner can approve prices, discounts, promises and claims.':
      throw new ForbiddenException(
        'Only the owner can approve prices, discounts, promises and claims.',
      );
    case 'A product or legal claim needs evidence attached before it can be approved.':
      throw new ForbiddenException(
        'A product or legal claim needs evidence attached before it can be approved.',
      );
    case 'Only the owner or an admin can approve a change to how the AI sells.':
      throw new ForbiddenException(
        'Only the owner or an admin can approve a change to how the AI sells.',
      );
    case 'Only the owner can approve a change to how the AI sells.':
      throw new ForbiddenException(
        'Only the owner can approve a change to how the AI sells.',
      );
    case 'Only the owner or an admin can approve this change.':
      throw new ForbiddenException(
        'Only the owner or an admin can approve this change.',
      );
    default:
      throw new ForbiddenException(
        'Only a person can approve, reject or roll back what the AI learns. Open AI training in Leadhood.',
      );
  }
}

/** A P0 evaluation run of this org (org filter + RLS through withOrg). */
async function loadEvaluation(tx: any, organizationId: string, id: string) {
  const [ev] = await tx
    .select({
      id: evaluations.id,
      status: evaluations.status,
      score: evaluations.score,
      hardLimitFailures: evaluations.hardLimitFailures,
    })
    .from(evaluations)
    .where(
      and(
        eq(evaluations.organizationId, organizationId),
        eq(evaluations.id, id),
      ),
    )
    .limit(1);
  if (!ev) throw new NotFoundException('Evaluation not found');
  return ev as {
    id: string;
    status: string;
    score: number | null;
    hardLimitFailures: number;
  };
}

/** Tier 1 auto-apply gate: a finished run, zero hard-limit failures, score not below the live version. */
export function evaluationPassed(ev: {
  status: string;
  score: number | null;
  hardLimitFailures: number;
  liveScore?: number | null;
}): boolean {
  if (ev.status !== 'done' || ev.hardLimitFailures > 0 || ev.score == null)
    return false;
  return ev.liveScore == null || ev.score >= ev.liveScore;
}
