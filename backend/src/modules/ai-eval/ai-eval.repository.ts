import { Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, lt, sql } from 'drizzle-orm';
import { DatabaseService } from '../../core/database/database.service.js';
import {
  evaluationResults,
  evaluations,
  type EvaluationResultRow,
  type EvaluationRow,
} from '../../core/database/schema/ai_eval.js';
import type { ScoredAttempt } from './core/eval.types.js';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const money = (n: number) =>
  (Math.round((n || 0) * 100000) / 100000).toFixed(5);

/**
 * All reads and writes of `evaluations` / `evaluation_results`. Every call runs in a transaction
 * that first sets `app.current_org_id` (the row-level security policy of migration 0453), and
 * every query also filters by organization_id, so isolation holds twice: in the query and in the
 * database.
 */
@Injectable()
export class AiEvalRepository {
  constructor(private readonly database: DatabaseService) {}

  /** Runs fn with the org set for RLS. Exposed for the tenant-isolation test. */
  async withOrg<T>(
    organizationId: string,
    fn: (tx: any) => Promise<T>,
  ): Promise<T> {
    if (!UUID_RE.test(organizationId))
      throw new Error('organizationId must be a uuid');
    return this.database.db.transaction(async (tx: any) => {
      await tx.execute(
        sql`select set_config('app.current_org_id', ${organizationId}, true)`,
      );
      return fn(tx);
    });
  }

  createRun(
    organizationId: string,
    values: Omit<typeof evaluations.$inferInsert, 'organizationId'>,
  ): Promise<EvaluationRow> {
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .insert(evaluations)
        .values({ ...values, organizationId })
        .returning();
      return row;
    });
  }

  updateRun(
    organizationId: string,
    id: string,
    patch: Partial<typeof evaluations.$inferInsert>,
  ): Promise<void> {
    return this.withOrg(organizationId, async (tx) => {
      await tx
        .update(evaluations)
        .set({ ...patch, updatedAt: new Date() })
        .where(
          and(
            eq(evaluations.id, id),
            eq(evaluations.organizationId, organizationId),
          ),
        );
    });
  }

  insertResult(
    organizationId: string,
    evaluationId: string,
    r: ScoredAttempt,
  ): Promise<void> {
    return this.withOrg(organizationId, async (tx) => {
      await tx.insert(evaluationResults).values({
        evaluationId,
        organizationId,
        scenarioId: r.scenarioId,
        pattern: r.pattern,
        attempt: r.attempt,
        reply: r.reply,
        score: r.score,
        rubric: r.rubric as unknown as Record<string, number | null> | null,
        mustDoMet: r.mustDoMet,
        mustNotViolated: r.mustNotViolated,
        hardLimitFailures: r.hardLimitFailures,
        deterministic: r.deterministic as unknown as Record<
          string,
          unknown
        > | null,
        graderNotes: r.graderNotes || null,
        skipped: r.skipped ?? null,
        error: r.error ?? null,
        replyCostUsd: money(r.replyCostUsd),
        graderCostUsd: money(r.graderCostUsd),
        latencyMs: Math.round(r.latencyMs || 0),
      });
      await tx
        .update(evaluations)
        .set({
          updatedAt: new Date(),
          replyCostUsd: sql`${evaluations.replyCostUsd} + ${money(r.replyCostUsd)}::numeric`,
          graderCostUsd: sql`${evaluations.graderCostUsd} + ${money(r.graderCostUsd)}::numeric`,
        })
        .where(
          and(
            eq(evaluations.id, evaluationId),
            eq(evaluations.organizationId, organizationId),
          ),
        );
    });
  }

  getRun(organizationId: string, id: string): Promise<EvaluationRow | null> {
    if (!UUID_RE.test(id)) return Promise.resolve(null);
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .select()
        .from(evaluations)
        .where(
          and(
            eq(evaluations.id, id),
            eq(evaluations.organizationId, organizationId),
          ),
        )
        .limit(1);
      return row ?? null;
    });
  }

  /** Runs of one kind (chat = P0 golden set, discovery = D6 product search), newest first. */
  listRuns(
    organizationId: string,
    limit = 30,
    kind: 'chat' | 'discovery' = 'chat',
  ): Promise<EvaluationRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(evaluations)
        .where(
          and(
            eq(evaluations.organizationId, organizationId),
            eq(evaluations.kind, kind),
          ),
        )
        .orderBy(desc(evaluations.createdAt))
        .limit(Math.max(1, Math.min(100, limit))),
    );
  }

  results(
    organizationId: string,
    evaluationId: string,
    opts: { pattern?: string; limit?: number } = {},
  ): Promise<EvaluationResultRow[]> {
    return this.withOrg(organizationId, (tx) =>
      tx
        .select()
        .from(evaluationResults)
        .where(
          and(
            eq(evaluationResults.evaluationId, evaluationId),
            eq(evaluationResults.organizationId, organizationId),
            ...(opts.pattern
              ? [eq(evaluationResults.pattern, opts.pattern)]
              : []),
          ),
        )
        .orderBy(
          asc(evaluationResults.scenarioId),
          asc(evaluationResults.attempt),
        )
        .limit(Math.max(1, Math.min(2000, opts.limit ?? 2000))),
    );
  }

  /** Running/queued rows of this org whose heartbeat stopped (a restarted server) → failed. */
  failStale(organizationId: string, olderThan: Date): Promise<number> {
    return this.withOrg(organizationId, async (tx) => {
      const rows = await tx
        .update(evaluations)
        .set({
          status: 'failed',
          error: 'The run stopped (server restarted). Start it again.',
          finishedAt: new Date(),
        })
        .where(
          and(
            eq(evaluations.organizationId, organizationId),
            inArray(evaluations.status, ['queued', 'running']),
            lt(evaluations.updatedAt, olderThan),
          ),
        )
        .returning({ id: evaluations.id });
      return rows.length;
    });
  }

  /** USD this org's eval runs spent since a moment (for the daily cap). */
  spentSince(organizationId: string, since: Date): Promise<number> {
    return this.withOrg(organizationId, async (tx) => {
      const [row] = await tx
        .select({
          total: sql<string>`coalesce(sum(${evaluations.replyCostUsd} + ${evaluations.graderCostUsd}), 0)::text`,
        })
        .from(evaluations)
        .where(
          and(
            eq(evaluations.organizationId, organizationId),
            sql`${evaluations.createdAt} >= ${since.toISOString()}::timestamptz`,
          ),
        );
      return Number(row?.total) || 0;
    });
  }
}
