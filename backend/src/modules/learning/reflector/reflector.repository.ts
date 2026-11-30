import { Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { DatabaseService } from '../../../core/database/database.service.js';
import {
  lessonHypotheses,
  reflectorRuns,
} from '../../../core/database/schema/index.js';
import { withOrg } from '../learning-db.util.js';

type RunInsert = typeof reflectorRuns.$inferInsert;
type HypInsert = typeof lessonHypotheses.$inferInsert;

/**
 * Reflector runs and lesson hypotheses. Every query carries the org filter and runs inside `withOrg`
 * (app.current_org_id), so row-level security of migration 0460 is a second wall.
 */
@Injectable()
export class ReflectorRepository {
  constructor(private readonly database: DatabaseService) {}

  private get db() {
    return this.database.db;
  }

  createRun(org: string, v: Omit<RunInsert, 'organizationId'>) {
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .insert(reflectorRuns)
        .values({ ...v, organizationId: org })
        .returning();
      return row;
    });
  }

  updateRun(org: string, id: string, v: Partial<RunInsert>) {
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .update(reflectorRuns)
        .set(v)
        .where(
          and(eq(reflectorRuns.organizationId, org), eq(reflectorRuns.id, id)),
        )
        .returning();
      return row;
    });
  }

  getRun(org: string, id: string) {
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .select()
        .from(reflectorRuns)
        .where(
          and(eq(reflectorRuns.organizationId, org), eq(reflectorRuns.id, id)),
        )
        .limit(1);
      return row ?? null;
    });
  }

  listRuns(org: string, opts: { kind?: string; limit?: number } = {}) {
    return withOrg<any[]>(this.db, org, async (tx) => {
      const conds = [eq(reflectorRuns.organizationId, org)];
      if (opts.kind) conds.push(eq(reflectorRuns.kind, opts.kind));
      return tx
        .select()
        .from(reflectorRuns)
        .where(and(...conds))
        .orderBy(desc(reflectorRuns.createdAt))
        .limit(Math.min(Math.max(1, opts.limit ?? 20), 100));
    });
  }

  lastRunAt(org: string, kind: string, dryRun: boolean): Promise<Date | null> {
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .select({ at: reflectorRuns.createdAt })
        .from(reflectorRuns)
        .where(
          and(
            eq(reflectorRuns.organizationId, org),
            eq(reflectorRuns.kind, kind),
            eq(reflectorRuns.dryRun, dryRun),
          ),
        )
        .orderBy(desc(reflectorRuns.createdAt))
        .limit(1);
      return row?.at ?? null;
    });
  }

  insertHypotheses(
    org: string,
    rows: Array<Omit<HypInsert, 'organizationId'>>,
  ) {
    if (!rows.length) return Promise.resolve([] as any[]);
    return withOrg<any[]>(this.db, org, async (tx) =>
      tx
        .insert(lessonHypotheses)
        .values(rows.map((r) => ({ ...r, organizationId: org })))
        .returning(),
    );
  }

  updateHypothesis(org: string, id: string, v: Partial<HypInsert>) {
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .update(lessonHypotheses)
        .set({ ...v, updatedAt: new Date() })
        .where(
          and(
            eq(lessonHypotheses.organizationId, org),
            eq(lessonHypotheses.id, id),
          ),
        )
        .returning();
      return row ?? null;
    });
  }

  getHypothesis(org: string, id: string) {
    return withOrg(this.db, org, async (tx) => {
      const [row] = await tx
        .select()
        .from(lessonHypotheses)
        .where(
          and(
            eq(lessonHypotheses.organizationId, org),
            eq(lessonHypotheses.id, id),
          ),
        )
        .limit(1);
      return row ?? null;
    });
  }

  hypothesesOfRun(org: string, runId: string) {
    return withOrg<any[]>(this.db, org, async (tx) =>
      tx
        .select()
        .from(lessonHypotheses)
        .where(
          and(
            eq(lessonHypotheses.organizationId, org),
            eq(lessonHypotheses.runId, runId),
          ),
        )
        .orderBy(lessonHypotheses.createdAt),
    );
  }

  byCandidates(org: string, candidateIds: string[]) {
    if (!candidateIds.length) return Promise.resolve([] as any[]);
    return withOrg<any[]>(this.db, org, async (tx) =>
      tx
        .select()
        .from(lessonHypotheses)
        .where(
          and(
            eq(lessonHypotheses.organizationId, org),
            inArray(lessonHypotheses.candidateId, candidateIds),
          ),
        ),
    );
  }

  listHypotheses(
    org: string,
    opts: { status?: string[]; kind?: string; limit?: number } = {},
  ) {
    return withOrg<any[]>(this.db, org, async (tx) => {
      const conds = [eq(lessonHypotheses.organizationId, org)];
      if (opts.status?.length)
        conds.push(inArray(lessonHypotheses.status, opts.status));
      if (opts.kind) conds.push(eq(lessonHypotheses.kind, opts.kind));
      return tx
        .select()
        .from(lessonHypotheses)
        .where(and(...conds))
        .orderBy(desc(lessonHypotheses.createdAt))
        .limit(Math.min(Math.max(1, opts.limit ?? 50), 200));
    });
  }

  /** Open (not dry-run) hypotheses with this signature: the same lesson is not tested twice at once. */
  openBySignature(org: string, signature: string) {
    return withOrg(this.db, org, async (tx) => {
      const rows = await tx
        .select({
          id: lessonHypotheses.id,
          status: lessonHypotheses.status,
          sampleSize: lessonHypotheses.sampleSize,
          dryRun: reflectorRuns.dryRun,
        })
        .from(lessonHypotheses)
        .innerJoin(reflectorRuns, eq(reflectorRuns.id, lessonHypotheses.runId))
        .where(
          and(
            eq(lessonHypotheses.organizationId, org),
            eq(lessonHypotheses.signature, signature),
            eq(reflectorRuns.dryRun, false),
          ),
        )
        .orderBy(desc(lessonHypotheses.createdAt))
        .limit(5);
      return rows;
    });
  }

  /** Orgs that switched the weekly job on (the job then checks the learning switch and the schedule). */
  async orgsWithJobOn(kind: 'reflector' | 'briefing'): Promise<string[]> {
    const key = kind === 'briefing' ? 'briefingRunEnabled' : 'enabled';
    const rows: any = await this.db.execute(
      sql`select id from organizations where settings->'learningReflector'->>${key} = 'true'`,
    );
    return (rows.rows ?? rows).map((r: any) => String(r.id));
  }

  /** Running regression probes, to finish them when the golden-set runs are done. */
  running(org: string) {
    return withOrg<any[]>(this.db, org, async (tx) =>
      tx
        .select()
        .from(lessonHypotheses)
        .where(
          and(
            eq(lessonHypotheses.organizationId, org),
            eq(lessonHypotheses.status, 'regression_running'),
          ),
        ),
    );
  }
}
