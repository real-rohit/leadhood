import { Injectable, Logger, Optional } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { and, desc, eq, gt, inArray, isNull, lt, notInArray, or, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import { aiUsageLogs } from '../../../core/database/schema/ai.js';
import { aiCreditTopups } from '../../../core/database/schema/ai_credits.js';
import { studioRunCharges, type StudioRunChargeRow } from '../../../core/database/schema/studio_credits.js';
import { AiCreditsService } from '../../ai/services/ai-credits.service.js';
import { aiCallContext } from '../../ai/services/ai-call-context.js';
import { StudioEventsService } from './studio-events.service.js';
import {
  STUDIO_REFUND_OPERATION,
  STUDIO_RUN_STUCK_CODE,
  STUDIO_RUN_STUCK_MS,
  chargedCredits,
  expiringPacks,
  normalizeIdempotencyKey,
  refundLines,
  type StudioRunKind,
  type StudioRunStatus,
  type UsageLine,
} from './studio-credits.util.js';

export interface BeginRunInput {
  organizationId: string;
  userId?: string | null;
  projectId?: string | null;
  kind: StudioRunKind;
  targetId?: string | null;
  idempotencyKey?: unknown;
  /** What the person agreed to, in credits; or in USD (converted at today's rate). */
  estimateCredits?: number;
  estimateUsd?: number;
  prevStatus?: string | null;
  meta?: Record<string, unknown>;
}

export interface StudioRunView {
  id: string;
  kind: string;
  status: string;
  estimateCredits: number;
  actualCredits: number | null;
  refundedCredits: number;
  errorCode: string | null;
  createdAt: string;
  finishedAt: string | null;
  refundedAt: string | null;
}

const num = (v: unknown) => Number(v) || 0;

/**
 * Credits of confirmed Video Studio runs (PRD v2.1):
 * - FR-26 one run per idempotency key: begin() finds the run a double click / retry already made.
 * - FR-08 estimate vs actual per run (actual = the run's charges in ai_usage_logs).
 * - FR-25 a failed / cancelled / stuck run gets its credits back as its own ledger line
 *   (ai_usage_logs, operation video_studio_refund, negative credits, metadata.refundOfRunId),
 *   at most once (refunded_at is claimed before the line is written).
 */
@Injectable()
export class StudioCreditsService {
  private readonly logger = new Logger(StudioCreditsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly events: StudioEventsService,
    @Optional() private readonly credits?: AiCreditsService,
  ) {}

  private get db() {
    return this.database.db;
  }

  /** Runs `fn` with the run id stamped on every AI usage row it writes. */
  withRun<T>(organizationId: string, runId: string | null | undefined, fn: () => Promise<T>): Promise<T> {
    if (!runId) return fn();
    const parent = aiCallContext.getStore();
    return aiCallContext.run({ ...(parent ?? {}), organizationId, studioRunId: runId }, fn);
  }

  async findByKey(organizationId: string, key: string): Promise<StudioRunChargeRow | null> {
    const [row] = await this.db
      .select()
      .from(studioRunCharges)
      .where(and(eq(studioRunCharges.organizationId, organizationId), eq(studioRunCharges.idempotencyKey, key)))
      .limit(1);
    return row ?? null;
  }

  /** A run with a key the client sent before: the caller returns the run it already started. */
  async existing(organizationId: string, rawKey: unknown): Promise<StudioRunChargeRow | null> {
    const key = normalizeIdempotencyKey(rawKey, () => '');
    if (key.startsWith('auto:')) return null;
    const found = await this.findByKey(organizationId, key);
    if (found && (found.status === 'failed' || found.status === 'cancelled')) {
      // That run ended without its result (and was refunded): a retry with the same key is a new
      // run. The old row keeps its history under a retired key.
      await this.db
        .update(studioRunCharges)
        .set({ idempotencyKey: `${key.slice(0, 80)}#${found.id}`, updatedAt: new Date() })
        .where(eq(studioRunCharges.id, found.id));
      return null;
    }
    return found;
  }

  /** Records a confirmed run. duplicate = a run with this key already exists (it is returned). */
  async begin(input: BeginRunInput): Promise<{ run: StudioRunChargeRow; duplicate: boolean }> {
    const key = normalizeIdempotencyKey(input.idempotencyKey, randomUUID);
    let estimate = Math.max(0, input.estimateCredits ?? 0);
    if (!estimate && (input.estimateUsd ?? 0) > 0 && this.credits) {
      estimate = await this.credits.creditsFor(input.estimateUsd ?? 0, 'platform').catch(() => 0);
    }
    const [row] = await this.db
      .insert(studioRunCharges)
      .values({
        organizationId: input.organizationId,
        userId: input.userId ?? null,
        projectId: input.projectId ?? null,
        kind: input.kind,
        targetId: input.targetId ?? null,
        idempotencyKey: key,
        status: 'queued',
        estimateCredits: estimate.toFixed(4),
        prevStatus: input.prevStatus ?? null,
        meta: input.meta ?? {},
      })
      .onConflictDoNothing()
      .returning();
    if (!row) {
      const found = await this.findByKey(input.organizationId, key);
      if (found) return { run: found, duplicate: true };
      throw new Error('Studio run not saved');
    }
    await this.events.track({
      organizationId: input.organizationId,
      userId: input.userId,
      projectId: input.projectId,
      event: 'run_confirmed',
      step: input.kind,
      props: { runId: row.id, estimateCredits: num(row.estimateCredits) },
    });
    return { run: row, duplicate: false };
  }

  async attachJob(runId: string, jobId: string): Promise<void> {
    await this.db
      .update(studioRunCharges)
      .set({ jobId, updatedAt: new Date() })
      .where(eq(studioRunCharges.id, runId));
  }

  /** Drops a run whose job could not be queued (nothing ran, nothing to refund). */
  async discard(runId: string): Promise<void> {
    await this.db.delete(studioRunCharges).where(and(eq(studioRunCharges.id, runId), eq(studioRunCharges.status, 'queued')));
  }

  async get(runId: string | null | undefined): Promise<StudioRunChargeRow | null> {
    if (!runId) return null;
    const [row] = await this.db.select().from(studioRunCharges).where(eq(studioRunCharges.id, runId)).limit(1);
    return row ?? null;
  }

  /** The job started. Null when the run was cancelled meanwhile (the job must not run). */
  async markRunning(runId: string | null | undefined): Promise<StudioRunChargeRow | null | 'none'> {
    if (!runId) return 'none';
    const [row] = await this.db
      .update(studioRunCharges)
      .set({ status: 'running', startedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(studioRunCharges.id, runId), inArray(studioRunCharges.status, ['queued', 'running'])))
      .returning();
    return row ?? null;
  }

  /** The open run of a project (newest), if any. */
  async openRun(organizationId: string, projectId: string, kinds?: StudioRunKind[]): Promise<StudioRunChargeRow | null> {
    const [row] = await this.db
      .select()
      .from(studioRunCharges)
      .where(
        and(
          eq(studioRunCharges.organizationId, organizationId),
          eq(studioRunCharges.projectId, projectId),
          inArray(studioRunCharges.status, ['queued', 'running']),
          ...(kinds?.length ? [inArray(studioRunCharges.kind, kinds)] : []),
        ),
      )
      .orderBy(desc(studioRunCharges.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** Open runs of one kind on one target (a clip or translation). */
  async openRunsFor(organizationId: string, kind: StudioRunKind, targetId: string): Promise<StudioRunChargeRow[]> {
    return this.db
      .select()
      .from(studioRunCharges)
      .where(
        and(
          eq(studioRunCharges.organizationId, organizationId),
          eq(studioRunCharges.kind, kind),
          eq(studioRunCharges.targetId, targetId),
          inArray(studioRunCharges.status, ['queued', 'running']),
        ),
      );
  }

  /** The usage rows that belong to a run (stamped with its id, or of its clip / translation). */
  private async usageOf(run: StudioRunChargeRow): Promise<UsageLine[]> {
    const conds = [sql`${aiUsageLogs.metadata}->>'studioRunId' = ${run.id}`];
    if (run.targetId && run.kind === 'clip') conds.push(sql`${aiUsageLogs.metadata}->>'assetId' = ${run.targetId}`);
    if (run.targetId && run.kind === 'translation') {
      conds.push(sql`${aiUsageLogs.metadata}->>'translationId' = ${run.targetId}`);
    }
    const rows = await this.db
      .select({ billedBy: aiUsageLogs.billedBy, credits: aiUsageLogs.credits })
      .from(aiUsageLogs)
      .where(
        and(
          eq(aiUsageLogs.organizationId, run.organizationId),
          sql`${aiUsageLogs.createdAt} >= ${run.createdAt.toISOString()}::timestamptz`,
          sql`${aiUsageLogs.operationType} <> ${STUDIO_REFUND_OPERATION}`,
          or(...conds),
        ),
      );
    return rows.map((r) => ({ billedBy: r.billedBy, credits: num(r.credits) }));
  }

  /**
   * The run ended. Saves what it cost and, when it failed or was cancelled, gives the credits
   * back. Only the first finish counts (a second one returns null and changes nothing).
   */
  async finish(
    runId: string | null | undefined,
    outcome: Exclude<StudioRunStatus, 'queued' | 'running'>,
    errorCode?: string | null,
  ): Promise<StudioRunChargeRow | null> {
    if (!runId) return null;
    const [row] = await this.db
      .update(studioRunCharges)
      .set({ status: outcome, errorCode: errorCode ? String(errorCode).slice(0, 60) : null, finishedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(studioRunCharges.id, runId), inArray(studioRunCharges.status, ['queued', 'running'])))
      .returning();
    if (!row) return null;
    let actual = 0;
    try {
      actual = chargedCredits(await this.usageOf(row));
      await this.db.update(studioRunCharges).set({ actualCredits: actual.toFixed(4) }).where(eq(studioRunCharges.id, row.id));
    } catch (err) {
      this.logger.warn(`Studio run ${row.id}: actual cost not read: ${(err as Error).message}`);
    }
    const base = { organizationId: row.organizationId, userId: row.userId, projectId: row.projectId, step: row.kind };
    await this.events.track({
      ...base,
      event: 'estimate_vs_actual',
      props: { runId: row.id, outcome, estimateCredits: num(row.estimateCredits), actualCredits: actual },
    });
    if (outcome === 'failed') {
      await this.events.track({ ...base, event: 'run_failed', errorCode: errorCode ?? 'unknown', props: { runId: row.id } });
    }
    if (outcome !== 'done') await this.refund(row.id);
    return { ...row, actualCredits: actual.toFixed(4) };
  }

  /**
   * Gives a failed / cancelled run its credits back, once. refunded_at is claimed first; when the
   * ledger write fails the claim is undone so the sweeper tries again a few minutes later.
   */
  async refund(runId: string): Promise<number> {
    const [run] = await this.db
      .update(studioRunCharges)
      .set({ refundedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(studioRunCharges.id, runId),
          isNull(studioRunCharges.refundedAt),
          inArray(studioRunCharges.status, ['failed', 'cancelled']),
        ),
      )
      .returning();
    if (!run) return 0;
    try {
      const lines = refundLines(await this.usageOf(run), num(run.refundedCredits));
      if (!lines.length) return 0;
      const inserted = await this.db
        .insert(aiUsageLogs)
        .values(
          lines.map((l) => ({
            organizationId: run.organizationId,
            userId: run.userId,
            provider: 'self_hosted' as const,
            model: 'refund',
            operationType: STUDIO_REFUND_OPERATION,
            costEstimate: '0',
            credits: (-l.credits).toFixed(4),
            billedBy: l.billedBy,
            metadata: {
              refundOfRunId: run.id,
              projectId: run.projectId,
              kind: run.kind,
              reason: run.status === 'cancelled' ? 'cancelled' : run.errorCode || 'failed',
            },
          })),
        )
        .returning({ id: aiUsageLogs.id });
      const total = Math.round(lines.reduce((s, l) => s + l.credits, 0) * 10_000) / 10_000;
      await this.db
        .update(studioRunCharges)
        .set({
          refundedCredits: (num(run.refundedCredits) + total).toFixed(4),
          refundLogIds: [...(run.refundLogIds ?? []), ...inserted.map((i) => i.id)],
          updatedAt: new Date(),
        })
        .where(eq(studioRunCharges.id, run.id));
      for (const l of lines) await this.credits?.unrecord(run.organizationId, l.credits, l.billedBy);
      await this.events.track({
        organizationId: run.organizationId,
        userId: run.userId,
        projectId: run.projectId,
        event: 'refund',
        step: run.kind,
        errorCode: run.errorCode,
        props: { runId: run.id, credits: total },
      });
      this.logger.log(`Studio run ${run.id} (${run.kind}) refunded ${total} credits`);
      return total;
    } catch (err) {
      await this.db
        .update(studioRunCharges)
        .set({ refundedAt: null })
        .where(eq(studioRunCharges.id, run.id))
        .catch(() => undefined);
      this.logger.error(`Studio run ${run.id}: refund failed (tried again by the sweeper): ${(err as Error).message}`);
      return 0;
    }
  }

  /**
   * Every few minutes: open runs nobody moved for 20 minutes whose job is gone are failed as
   * stuck (and refunded); failed / cancelled runs whose refund did not go through get it now.
   * Returns the stuck runs (the caller stops their projects).
   */
  async sweep(liveJobIds: string[]): Promise<StudioRunChargeRow[]> {
    const cutoff = new Date(Date.now() - STUDIO_RUN_STUCK_MS);
    const stale = await this.db
      .select()
      .from(studioRunCharges)
      .where(
        and(
          inArray(studioRunCharges.status, ['queued', 'running']),
          inArray(studioRunCharges.kind, ['process', 'render', 'clip']),
          lt(studioRunCharges.updatedAt, cutoff),
          ...(liveJobIds.length
            ? [or(isNull(studioRunCharges.jobId), notInArray(studioRunCharges.jobId, liveJobIds))!]
            : []),
        ),
      )
      .limit(200);
    const stopped: StudioRunChargeRow[] = [];
    for (const run of stale) {
      const done = await this.finish(run.id, 'failed', STUDIO_RUN_STUCK_CODE).catch(() => null);
      if (done) stopped.push(done);
    }
    const owed = await this.db
      .select({ id: studioRunCharges.id })
      .from(studioRunCharges)
      .where(
        and(
          inArray(studioRunCharges.status, ['failed', 'cancelled']),
          isNull(studioRunCharges.refundedAt),
          gt(studioRunCharges.finishedAt, new Date(Date.now() - 7 * 24 * 3600 * 1000)),
        ),
      )
      .limit(200);
    for (const r of owed) await this.refund(r.id).catch(() => 0);
    return stopped;
  }

  async setTarget(runId: string, targetId: string): Promise<void> {
    await this.db
      .update(studioRunCharges)
      .set({ targetId, updatedAt: new Date() })
      .where(eq(studioRunCharges.id, runId));
  }

  /** A clip run ends with its clip: ready = done; failed / refused = failed (refunded). */
  async settleClip(runId: string | null | undefined, assetStatus: string): Promise<void> {
    if (!runId) return;
    if (assetStatus === 'ready') await this.finish(runId, 'done');
    else if (assetStatus === 'failed' || assetStatus === 'refused') await this.finish(runId, 'failed', `clip_${assetStatus}`);
  }

  /** Closes the open runs of one clip / translation (the job that ended it has no run id). */
  async finishFor(
    organizationId: string,
    kind: StudioRunKind,
    targetId: string,
    outcome: 'done' | 'failed',
    errorCode?: string | null,
  ): Promise<void> {
    for (const run of await this.openRunsFor(organizationId, kind, targetId)) {
      await this.finish(run.id, outcome, errorCode);
    }
  }

  /** Progress of a project's running edit / render: its run is alive. */
  async touchProject(organizationId: string, projectId: string): Promise<void> {
    await this.db
      .update(studioRunCharges)
      .set({ updatedAt: new Date() })
      .where(
        and(
          eq(studioRunCharges.organizationId, organizationId),
          eq(studioRunCharges.projectId, projectId),
          eq(studioRunCharges.status, 'running'),
        ),
      )
      .catch(() => undefined);
  }

  /** Keeps a long run from looking stuck (progress of the AI edit / render). */
  async touch(runId: string | null | undefined): Promise<void> {
    if (!runId) return;
    await this.db
      .update(studioRunCharges)
      .set({ updatedAt: new Date() })
      .where(and(eq(studioRunCharges.id, runId), inArray(studioRunCharges.status, ['queued', 'running'])))
      .catch(() => undefined);
  }

  view(row: StudioRunChargeRow): StudioRunView {
    return {
      id: row.id,
      kind: row.kind,
      status: row.status,
      estimateCredits: num(row.estimateCredits),
      actualCredits: row.actualCredits === null ? null : num(row.actualCredits),
      refundedCredits: num(row.refundedCredits),
      errorCode: row.errorCode,
      createdAt: row.createdAt.toISOString(),
      finishedAt: row.finishedAt?.toISOString() ?? null,
      refundedAt: row.refundedAt?.toISOString() ?? null,
    };
  }

  async runsOf(organizationId: string, projectId: string, limit = 20): Promise<StudioRunView[]> {
    const rows = await this.db
      .select()
      .from(studioRunCharges)
      .where(and(eq(studioRunCharges.organizationId, organizationId), eq(studioRunCharges.projectId, projectId)))
      .orderBy(desc(studioRunCharges.createdAt))
      .limit(limit);
    return rows.map((r) => this.view(r));
  }

  /** Top-up packs that expire in the next 30 days ("X credits expire on <date>"). */
  async expiring(organizationId: string): Promise<Array<{ credits: number; expiresAt: string }>> {
    const rows = await this.db
      .select({ left: aiCreditTopups.creditsLeft, expiresAt: aiCreditTopups.expiresAt })
      .from(aiCreditTopups)
      .where(
        and(
          eq(aiCreditTopups.organizationId, organizationId),
          eq(aiCreditTopups.status, 'paid'),
          gt(aiCreditTopups.creditsLeft, '0'),
        ),
      );
    return expiringPacks(
      rows.map((r) => ({ creditsLeft: num(r.left), expiresAt: r.expiresAt })),
      new Date(),
    );
  }
}
