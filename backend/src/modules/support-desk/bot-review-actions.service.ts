import { Injectable, Logger } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { and, desc, eq, gte, lt } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { botReviewVerdicts, type BotReviewVerdictKind } from '../../core/database/schema/bot_review.js';
import { brainV3Turns } from '../../core/database/schema/brain_v3.js';
import { agentVersions } from '../../core/database/schema/learning.js';
import { EvolutionApiClient } from '../evolution/providers/evolution-api.client.js';
import { bt } from '../block-bot/group-bot-lang.js';
import { withOrg } from '../learning/learning-db.util.js';
import { whoCanDecide } from '../learning/learning-rules.util.js';
import type { LearningActor } from '../learning/contracts.js';
import { clip, type BotReviewRef } from './bot-review.util.js';
import type { ReviewAction } from './bot-review-v3.util.js';
import { rememberSent } from './support-desk.util.js';

/** A tenant member found by the group sender's phone. */
export type ReviewMember = { id: string; name: string; role: string };

export type ReviewGroup = { id: string; group_jid: string; provider_instance_id: string };

/** The message in the group the action came from (for the quoted reply). */
export type ReviewSource = { messageId: string; participantJid: string; phone: string; name: string | null; fromMe?: boolean; text: string };

const TTL = 14 * 86400;
const WRONG_WAIT_SECONDS = 30 * 60;

export const candidateRefKey = (groupId: string, waId: string) => `sd:review:cand:${groupId}:${waId}`;
export const versionRefKey = (groupId: string, waId: string) => `sd:review:ver:${groupId}:${waId}`;
export const pollRefKey = (groupId: string, pollId: string) => `sd:review:poll:${groupId}:${pollId}`;
export const wrongWaitKey = (groupId: string, phone: string) => `sd:review:wrong:${groupId}:${phone}`;

/**
 * The learning actor for a group member: the owner speaks as the owner, everyone else as staff. Who
 * may approve is then P9's rule (canDecide): never an AI, never the proposer (except the owner's own
 * teaching), owner-only tiers.
 */
export function reviewActorFor(org: string, member: ReviewMember): LearningActor {
  return { organizationId: org, userId: member.id, role: member.role, kind: String(member.role).toLowerCase() === 'owner' ? 'owner' : 'staff' };
}

/**
 * A group's approver list: empty = anyone the learning core allows (owner / admins by tier); else the
 * member must be listed by id or by phone (last 10 digits). The learning core still checks the tier.
 */
export function approverAllowed(approvers: { userIds: string[]; phones: string[] } | null | undefined, memberId: string, phone: string): boolean {
  const ids = approvers?.userIds ?? [];
  const phones = approvers?.phones ?? [];
  if (!ids.length && !phones.length) return true;
  const tail = (x: string) => String(x || '').replace(/\D/g, '').slice(-10);
  return ids.map((x) => x.toLowerCase()).includes(memberId.toLowerCase()) || (!!tail(phone) && phones.some((p) => tail(p) === tail(phone)));
}

/** What a "wrong" teaches: the customer's words, the AI's reply and the team's right answer. */
export function correctionText(o: { who: string; customerText: string; reply: string; rightAnswer: string; engine?: string }): string {
  return [
    `The team marked the AI's reply as wrong on a bot review card (${o.who}).`,
    `Customer wrote: "${clip(o.customerText, 600) || '—'}"`,
    `AI replied: "${clip(o.reply, 1200) || '(nothing was sent)'}"`,
    `Right answer from the team: "${clip(o.rightAnswer, 2000)}"`,
  ].join('\n');
}

/** What a member's own instruction in the review group teaches (no card, so no chat or reply). */
export function instructionText(o: { who: string; instruction: string }): string {
  return [
    `A team member gave the AI a standing instruction in the bot review group (${o.who}). Keep every part of it (when it applies, what to ask, what to send, and any price rule).`,
    `Instruction: "${clip(o.instruction, 4000)}"`,
  ].join('\n');
}

/**
 * Bot review v2 (F3) card actions: correct (positive signal), wrong + the right answer (a P9
 * learning candidate for the new AI), give to a person (pause + hand-over task like v3's own
 * hand-over), and the yes / no / undo decisions on a candidate from the group. Old-pipeline cards
 * never come here (their corrections stay with the support AI's rule-review flow).
 */
@Injectable()
export class BotReviewActionsService {
  private readonly logger = new Logger(BotReviewActionsService.name);

  constructor(
    private readonly db: DatabaseService,
    private readonly redis: RedisService,
    private readonly evolution: EvolutionApiClient,
    private readonly moduleRef: ModuleRef,
  ) {}

  /** Services handed in directly (tests); otherwise they are found lazily (no import cycle at start-up). */
  private readonly given = new Map<string, any>();
  use(services: Record<string, unknown>) {
    for (const [k, v] of Object.entries(services)) this.given.set(k, v);
    return this;
  }

  private async lazy<T>(load: () => Promise<any>, name: string): Promise<T | null> {
    if (this.given.has(name)) return this.given.get(name) as T;
    try {
      const mod = await load();
      return (this.moduleRef.get(mod[name], { strict: false }) as T) ?? null;
    } catch (err: any) {
      this.logger.warn(`${name} not found: ${err?.message || err}`);
      return null;
    }
  }

  private candidates() {
    return this.lazy<any>(() => import('../learning/learning-candidates.service.js'), 'LearningCandidatesService');
  }
  private versions() {
    return this.lazy<any>(() => import('../learning/learning-versions.service.js'), 'LearningVersionsService');
  }
  private learningSettings() {
    return this.lazy<any>(() => import('../learning/learning-settings.service.js'), 'LearningSettingsService');
  }
  private inbox() {
    return this.lazy<any>(() => import('../inbox/inbox.service.js'), 'InboxService');
  }
  private ledger() {
    return this.lazy<any>(() => import('../ledger/ledger.service.js'), 'LedgerService');
  }

  // ───────────────────────────── Card actions ─────────────────────────────

  /** One action on a v3 card. Replies in the group (quoting the person) and returns what happened. */
  async handle(o: {
    group: ReviewGroup;
    tenantOrg: string;
    ref: BotReviewRef;
    source: ReviewSource;
    member: ReviewMember | null;
    action: ReviewAction;
    rest: string;
    via: 'text' | 'poll' | 'button';
  }): Promise<{ outcome: string; candidateId?: string | null }> {
    if (!o.member) {
      await this.reply(o.group, o.source, bt('sd.review.ack.notMember'));
      return { outcome: 'not_member' };
    }
    if (o.ref.tenantOrgId !== o.tenantOrg) return { outcome: 'wrong_workspace' };
    try {
      if (o.action === 'correct') return await this.markCorrect(o);
      if (o.action === 'person') return await this.giveToPerson(o);
      if (!o.rest.trim()) return await this.askRightAnswer(o);
      return await this.proposeCorrection({ ...o, rightAnswer: o.rest.trim() });
    } catch (err: any) {
      this.logger.warn(`bot review action ${o.action} failed: ${err?.message || err}`);
      await this.reply(o.group, o.source, bt('sd.review.ack.failed', { reason: clip(String(err?.message || err), 200) }));
      return { outcome: 'failed' };
    }
  }

  /** A "wrong" without the answer waits for it (from the same person) for 30 minutes. */
  async waitingRightAnswer(groupId: string, phone: string): Promise<BotReviewRef | null> {
    if (!phone) return null;
    const raw = await this.redis.get(wrongWaitKey(groupId, phone)).catch(() => null);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as BotReviewRef;
    } catch {
      return null;
    }
  }

  private async markCorrect(o: Parameters<BotReviewActionsService['handle']>[0]) {
    const turn = await this.turnRow(o.tenantOrg, o.ref.turnRowId);
    await this.saveVerdict(o, 'correct', { outcome: 'saved' });
    void (await this.ledger())?.append({
      organizationId: o.tenantOrg,
      type: 'owner_correction',
      conversationId: o.ref.conversationId,
      actorKind: o.member!.role === 'owner' ? 'owner' : 'staff',
      actorId: o.member!.id,
      sourceRef: o.ref.turnRowId ? `brain_v3_turns:${o.ref.turnRowId}` : o.ref.messageId ? `messages:${o.ref.messageId}` : null,
      turnId: turn?.turnId ?? null,
      payload: { verdict: 'correct', engine: o.ref.engine ?? 'old', source: 'bot_review', via: o.via },
      dedupeKey: `bot_review_correct:${o.ref.turnRowId || o.ref.messageId}:${o.member!.id}`,
    });
    // A good example the owner can approve (P9 example_chat), only from an owner / admin, never twice.
    let example = false;
    if (['owner', 'admin'].includes(String(o.member!.role).toLowerCase()) && o.ref.engine === 'v3' && o.ref.reply) {
      const svc = await this.candidates();
      if (svc && (await svc.isOn(o.tenantOrg))) {
        const doText = `Good reply to follow. Customer: "${clip(o.ref.customerText, 300)}" → reply: "${clip(o.ref.reply, 600)}"`;
        const res = await svc
          .teach(reviewActorFor(o.tenantOrg, o.member!), {
            inputKind: 'example_chat',
            text: `Marked correct on a bot review card by ${o.member!.name}.\n${doText}`,
            conversationId: o.ref.conversationId,
            evidence: this.evidence(o.ref, null),
            understood: { learningClass: 'approach', kind: 'example_chat', doText, summary: 'A reply the team marked correct, kept as an example.', when: {} },
          })
          .catch((err: any) => {
            this.logger.warn(`good example not saved: ${err?.message || err}`);
            return null;
          });
        example = res?.outcome === 'created';
      }
    }
    await this.reply(o.group, o.source, bt(example ? 'sd.review.ack.correctExample' : 'sd.review.ack.correct'));
    return { outcome: example ? 'example_created' : 'saved' };
  }

  private async askRightAnswer(o: Parameters<BotReviewActionsService['handle']>[0]) {
    const waitRef: BotReviewRef = { ...o.ref, expect: 'right_answer' };
    await this.redis.set(wrongWaitKey(o.group.id, o.source.phone), JSON.stringify(waitRef), WRONG_WAIT_SECONDS);
    const id = await this.reply(o.group, o.source, bt('sd.review.ask.rightAnswer'));
    // A reply to the question counts as a reply to the card, with the answer expected.
    if (id) await this.redis.set(`sd:review:ref:${o.group.id}:${id}`, JSON.stringify(waitRef), TTL);
    return { outcome: 'asked_right_answer' };
  }

  /** Wrong + the right answer → a P9 learning candidate (proposer = this staff member). */
  async proposeCorrection(o: Parameters<BotReviewActionsService['handle']>[0] & { rightAnswer: string }) {
    await this.redis.del(wrongWaitKey(o.group.id, o.source.phone)).catch(() => undefined);
    const verdictId = await this.saveVerdict(o, 'wrong', { rightAnswer: o.rightAnswer, reason: o.rightAnswer, outcome: 'saved' });
    void (await this.ledger())?.append({
      organizationId: o.tenantOrg,
      type: 'owner_correction',
      conversationId: o.ref.conversationId,
      actorKind: o.member!.role === 'owner' ? 'owner' : 'staff',
      actorId: o.member!.id,
      sourceRef: o.ref.turnRowId ? `brain_v3_turns:${o.ref.turnRowId}` : o.ref.messageId ? `messages:${o.ref.messageId}` : null,
      payload: { verdict: 'wrong', engine: o.ref.engine ?? 'old', source: 'bot_review', via: o.via, verdictId },
      dedupeKey: verdictId ? `bot_review_wrong:${verdictId}` : null,
    });
    const svc = await this.candidates();
    if (!svc || !(await svc.isOn(o.tenantOrg))) {
      await this.updateVerdict(o.tenantOrg, verdictId, { outcome: 'learning_off' });
      await this.reply(o.group, o.source, bt('sd.review.ack.learningOff'));
      return { outcome: 'learning_off' };
    }
    const actor = reviewActorFor(o.tenantOrg, o.member!);
    const res: any = await svc.teach(actor, {
      inputKind: 'corrected_reply',
      text: correctionText({ who: `${o.member!.name}, ${o.member!.role}`, customerText: o.ref.customerText, reply: o.ref.reply, rightAnswer: o.rightAnswer }),
      messageId: o.ref.messageId || null,
      correctedText: o.rightAnswer,
      conversationId: o.ref.conversationId,
      evidence: this.evidence(o.ref, verdictId, o.rightAnswer),
    });
    const { outcome, candidateId, lesson } = await this.postLessonAck(o, res, o.rightAnswer);
    await this.updateVerdict(o.tenantOrg, verdictId, { outcome, candidateId, reason: lesson });
    return { outcome, candidateId };
  }

  /**
   * A member's own instruction written in the group (not a reply to a review card), e.g. "whenever a
   * lead comes, ask the timeline and budget first": a P9 learning candidate from an instruction, with
   * the same lesson message (an owner / admin replies yes to it).
   */
  async teachInstruction(o: { group: ReviewGroup; tenantOrg: string; source: ReviewSource; member: ReviewMember; instruction: string }) {
    const svc = await this.candidates();
    if (!svc || !(await svc.isOn(o.tenantOrg))) {
      await this.reply(o.group, o.source, bt('sd.review.ack.learningOff'));
      return { outcome: 'learning_off', candidateId: null };
    }
    const actor = reviewActorFor(o.tenantOrg, o.member);
    const res: any = await svc.teach(actor, {
      inputKind: 'instruction',
      text: instructionText({ who: `${o.member.name}, ${o.member.role}`, instruction: o.instruction }),
      evidence: [],
    });
    const { outcome, candidateId } = await this.postLessonAck(o, res, o.instruction);
    return { outcome, candidateId };
  }

  /** The lesson message after teach(): what was understood and who approves; keeps the ref for "yes". */
  private async postLessonAck(o: { group: ReviewGroup; tenantOrg: string; source: ReviewSource }, res: any, fallback: string) {
    const outcome = String(res?.outcome || 'failed');
    const cand = res?.candidate ?? null;
    const lesson = clip(cand?.proposal?.doText ?? cand?.understood?.doText ?? res?.item?.doText ?? fallback, 300);
    let text: string;
    if (outcome === 'created' || outcome === 'blocked_by_authority') {
      const settings = await (await this.learningSettings())?.get(o.tenantOrg).catch(() => null);
      const who = whoCanDecide(settings ?? { tier2Approvers: 'owner' }, { riskTier: Number(cand?.riskTier ?? 2), learningClass: cand?.learningClass ?? 'approach' });
      text =
        outcome === 'created'
          ? bt('sd.review.ack.candidate', { lesson, who: bt(who === 'owner' ? 'sd.review.who.owner' : 'sd.review.who.ownerAdmin') })
          : bt('sd.review.ack.candidateBlocked', { lesson });
    } else if (outcome === 'already_known') text = bt('sd.review.ack.candidateKnown', { lesson });
    else if (outcome === 'already_pending') text = bt('sd.review.ack.candidatePending');
    else if (outcome === 'already_rejected') text = bt('sd.review.ack.candidateRejected');
    else text = bt('sd.review.ack.failed', { reason: outcome });
    const id = await this.reply(o.group, o.source, text);
    if (id && cand?.id && (outcome === 'created' || outcome === 'blocked_by_authority')) {
      await this.redis.set(candidateRefKey(o.group.id, id), JSON.stringify({ tenantOrg: o.tenantOrg, candidateId: cand.id }), TTL);
    }
    return { outcome, candidateId: (cand?.id as string | undefined) ?? null, lesson };
  }

  /** Give to a person: pause the AI on the chat with a hand-over task, as v3's own hand-over does. */
  private async giveToPerson(o: Parameters<BotReviewActionsService['handle']>[0]) {
    const inbox = await this.inbox();
    if (!inbox) throw new Error('Inbox is not available');
    const reason = clip(`The team asked for a person from the bot review group (${o.member!.name})${o.rest ? `: ${o.rest}` : ''}`, 500);
    await inbox.pauseAi(o.tenantOrg, null, o.ref.conversationId, reason, 'paused_by_system', { escalationCategory: 'handoff', createHumanTask: true });
    await this.saveVerdict(o, 'person', { reason: o.rest || null, outcome: 'handover' });
    void (await this.ledger())?.append({
      organizationId: o.tenantOrg,
      type: 'handoff',
      conversationId: o.ref.conversationId,
      actorKind: o.member!.role === 'owner' ? 'owner' : 'staff',
      actorId: o.member!.id,
      sourceRef: o.ref.turnRowId ? `brain_v3_turns:${o.ref.turnRowId}` : null,
      payload: { source: 'bot_review', engine: o.ref.engine ?? 'old', via: o.via },
    });
    await this.reply(o.group, o.source, bt('sd.review.ack.person'));
    return { outcome: 'handover' };
  }

  // ───────────────────────────── Decisions (yes / no / undo) ─────────────────────────────

  /**
   * An owner / admin decides a candidate from the group ("yes" / "no" to the lesson message, or
   * "undo" to the approval message). The learning core checks who may decide (never the proposer,
   * never an AI, owner-only tiers).
   */
  async decide(o: {
    group: ReviewGroup;
    tenantOrg: string;
    source: ReviewSource;
    member: ReviewMember | null;
    candidateId?: string | null;
    versionRef?: { previousVersionId: string | null } | null;
    decision: 'approve' | 'reject' | 'undo';
    /** F3 per-group approvers (own Bot review groups); both empty = the learning core's rule alone. */
    approvers?: { userIds: string[]; phones: string[] } | null;
  }): Promise<{ outcome: string; versionNo?: number | null; error?: string }> {
    if (!o.member) {
      await this.reply(o.group, o.source, bt('sd.review.ack.notMember'));
      return { outcome: 'not_member' };
    }
    if (!approverAllowed(o.approvers, o.member.id, o.source.phone)) {
      await this.reply(o.group, o.source, bt('sd.review.ack.notApprover'));
      return { outcome: 'not_approver' };
    }
    const actor = reviewActorFor(o.tenantOrg, o.member);
    try {
      if (o.decision === 'undo') {
        const to = o.versionRef?.previousVersionId;
        if (!to) return { outcome: 'nothing_to_undo' };
        const versions = await this.versions();
        await versions.rollback(actor, to, 'Undo from the bot review group');
        const no = await this.versionNo(o.tenantOrg, to);
        await this.reply(o.group, o.source, bt('sd.review.ack.undone', { version: no ?? '?' }));
        return { outcome: 'rolled_back', versionNo: no };
      }
      const svc = await this.candidates();
      if (!svc || !o.candidateId) return { outcome: 'not_found' };
      if (o.decision === 'reject') {
        await svc.reject(actor, o.candidateId, 'Turned down in the bot review group');
        await this.reply(o.group, o.source, bt('sd.review.ack.rejected'));
        return { outcome: 'rejected' };
      }
      const previous = await this.liveVersionId(o.tenantOrg);
      const res: any = await svc.approve(actor, o.candidateId, {});
      if (res?.outcome === 'approved' || res?.outcome === 'approved_policy') {
        const id = await this.reply(o.group, o.source, bt('sd.review.ack.approved', { version: res.versionNo ?? '?' }));
        if (id && previous) await this.redis.set(versionRefKey(o.group.id, id), JSON.stringify({ tenantOrg: o.tenantOrg, previousVersionId: previous }), TTL);
        return { outcome: 'approved', versionNo: res.versionNo ?? null };
      }
      if (res?.outcome === 'conflict') {
        await this.reply(o.group, o.source, bt('sd.review.ack.conflict'));
        return { outcome: 'conflict' };
      }
      await this.reply(o.group, o.source, bt('sd.review.ack.failed', { reason: String(res?.outcome || 'not approved') }));
      return { outcome: String(res?.outcome || 'failed') };
    } catch (err: any) {
      const reason = clip(String(err?.response?.message || err?.message || err), 200);
      await this.reply(o.group, o.source, bt('sd.review.ack.failed', { reason }));
      return { outcome: 'refused', error: reason };
    }
  }

  // ───────────────────────────── Verdicts (RLS: always inside withOrg) ─────────────────────────────

  private async saveVerdict(
    o: { tenantOrg: string; group: ReviewGroup; ref: BotReviewRef; member: ReviewMember | null; source: ReviewSource; via: string },
    verdict: BotReviewVerdictKind,
    extra: { rightAnswer?: string | null; reason?: string | null; outcome: string },
  ): Promise<string | null> {
    const uuid = (v: unknown) => (typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? v : null);
    try {
      return await withOrg(this.db.db, o.tenantOrg, async (tx) => {
        const [row] = await tx
          .insert(botReviewVerdicts)
          .values({
            organizationId: o.tenantOrg,
            groupId: o.group.id,
            conversationId: uuid(o.ref.conversationId),
            messageId: uuid(o.ref.messageId),
            customerMessageId: uuid(o.ref.customerMessageId),
            turnRowId: uuid(o.ref.turnRowId),
            engine: o.ref.engine === 'v3' ? 'v3' : 'old',
            verdict,
            rightAnswer: extra.rightAnswer ? clip(extra.rightAnswer, 4000) : null,
            reason: extra.reason ? clip(extra.reason, 300) : null,
            actorUserId: o.member?.id ?? null,
            actorPhone: o.source.phone ? o.source.phone.slice(0, 20) : null,
            actorRole: o.member?.role ?? null,
            via: o.via,
            outcome: extra.outcome,
          })
          .returning({ id: botReviewVerdicts.id });
        return row?.id ?? null;
      });
    } catch (err: any) {
      this.logger.warn(`bot review verdict not saved: ${err?.message || err}`);
      return null;
    }
  }

  private async updateVerdict(org: string, id: string | null, patch: { outcome?: string; candidateId?: string | null; reason?: string | null }) {
    if (!id) return;
    await withOrg(this.db.db, org, (tx) =>
      tx
        .update(botReviewVerdicts)
        .set({
          ...(patch.outcome ? { outcome: patch.outcome.slice(0, 32) } : {}),
          ...(patch.candidateId !== undefined ? { candidateId: patch.candidateId } : {}),
          ...(patch.reason ? { reason: clip(patch.reason, 300) } : {}),
        })
        .where(and(eq(botReviewVerdicts.organizationId, org), eq(botReviewVerdicts.id, id))),
    ).catch((err: any) => this.logger.warn(`bot review verdict not updated: ${err?.message || err}`));
  }

  /** Correct / wrong / person counts and the wrong reasons of one workspace between two instants. */
  async verdictCounts(org: string, from: Date, to: Date): Promise<{ correct: number; wrong: number; person: number; wrongReasons: string[] }> {
    const rows = await withOrg(this.db.db, org, (tx) =>
      tx
        .select({ verdict: botReviewVerdicts.verdict, reason: botReviewVerdicts.reason })
        .from(botReviewVerdicts)
        .where(
          and(
            eq(botReviewVerdicts.organizationId, org),
            eq(botReviewVerdicts.engine, 'v3'),
            gte(botReviewVerdicts.createdAt, from),
            lt(botReviewVerdicts.createdAt, to),
          ),
        )
        .orderBy(desc(botReviewVerdicts.createdAt))
        .limit(2000),
    );
    const out = { correct: 0, wrong: 0, person: 0, wrongReasons: [] as string[] };
    for (const r of rows as Array<{ verdict: BotReviewVerdictKind; reason: string | null }>) {
      out[r.verdict]++;
      if (r.verdict === 'wrong' && r.reason) out.wrongReasons.push(r.reason);
    }
    return out;
  }

  // ───────────────────────────── Helpers ─────────────────────────────

  private evidence(ref: BotReviewRef, verdictId: string | null, staffText?: string) {
    const ev: Array<{ kind: any; id: string; note?: string | null }> = [];
    if (ref.customerMessageId) ev.push({ kind: 'message', id: ref.customerMessageId, note: 'customer message' });
    if (ref.turnRowId) ev.push({ kind: 'brain_v3_turn', id: ref.turnRowId, note: 'brain v3 turn' });
    if (verdictId) ev.push({ kind: 'bot_review_verdict', id: verdictId, note: staffText ? clip(staffText, 500) : 'bot review verdict' });
    return ev;
  }

  private async turnRow(org: string, id: string | null | undefined): Promise<{ turnId: string | null } | null> {
    if (!id) return null;
    const [r] = await this.db.db
      .select({ turnId: brainV3Turns.turnId })
      .from(brainV3Turns)
      .where(and(eq(brainV3Turns.organizationId, org), eq(brainV3Turns.id, id)))
      .limit(1);
    return r ?? null;
  }

  private async liveVersionId(org: string): Promise<string | null> {
    const rows = await withOrg<any[]>(this.db.db, org, (tx) =>
      tx
        .select({ id: agentVersions.id })
        .from(agentVersions)
        .where(and(eq(agentVersions.organizationId, org), eq(agentVersions.status, 'live')))
        .limit(1),
    ).catch(() => []);
    return rows[0]?.id ?? null;
  }

  private async versionNo(org: string, id: string): Promise<number | null> {
    const rows = await withOrg<any[]>(this.db.db, org, (tx) =>
      tx
        .select({ n: agentVersions.versionNo })
        .from(agentVersions)
        .where(and(eq(agentVersions.organizationId, org), eq(agentVersions.id, id)))
        .limit(1),
    ).catch(() => []);
    return rows[0]?.n ?? null;
  }

  /** A reply in the group quoting the person's message; returns its WhatsApp id. */
  async reply(group: ReviewGroup, source: ReviewSource, text: string): Promise<string | null> {
    const quoted = { id: source.messageId, participant: source.fromMe ? undefined : source.participantJid, fromMe: source.fromMe, text: source.text };
    let res: any = await this.evolution.sendText(group.provider_instance_id, group.group_jid, text, quoted).catch(() => null);
    if (!res?.key?.id) res = await this.evolution.sendText(group.provider_instance_id, group.group_jid, text).catch(() => null);
    const id = res?.key?.id ? String(res.key.id) : null;
    await rememberSent(this.redis, id);
    return id;
  }
}

