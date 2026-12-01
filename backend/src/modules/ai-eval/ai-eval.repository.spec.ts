import { PgDialect } from 'drizzle-orm/pg-core';
import { AiEvalRepository } from './ai-eval.repository.js';
import type { ScoredAttempt } from './core/eval.types.js';

/**
 * Tenant isolation of the evaluations tables. Every repository call must (1) set
 * app.current_org_id for the row-level security policy before any query, and (2) filter every
 * read / update by organization_id itself, and write the caller's org on every insert, whatever
 * the input says. The fake transaction records each query; the real SQL is rendered by drizzle.
 */
const dialect = new PgDialect();
const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const RUN = '33333333-3333-4333-8333-333333333333';

type Rec = { op: string; sql?: string; params?: unknown[]; values?: any };

function fakeDb() {
  const log: Rec[] = [];
  const render = (cond: any) => {
    const q = dialect.sqlToQuery(cond);
    return { sql: q.sql, params: q.params };
  };
  const chain = (op: string): any => {
    const c: any = {
      from: () => c,
      orderBy: () => c,
      limit: () => c,
      set: (v: any) => (log.push({ op: `${op}.set`, values: v }), c),
      values: (v: any) => (log.push({ op: `${op}.values`, values: v }), c),
      returning: () => c,
      where: (cond: any) => (
        log.push({ op: `${op}.where`, ...render(cond) }),
        c
      ),
      then: (res: (v: any) => void) =>
        res(op === 'insert' ? [{ id: RUN }] : []),
    };
    return c;
  };
  const tx = {
    execute: async (q: any) => {
      log.push({ op: 'execute', ...render(q) });
      return [];
    },
    select: () => chain('select'),
    insert: () => chain('insert'),
    update: () => chain('update'),
  };
  const database = {
    db: { transaction: async (fn: (t: any) => Promise<unknown>) => fn(tx) },
  } as any;
  return { log, repo: new AiEvalRepository(database) };
}

const attempt: ScoredAttempt = {
  scenarioId: 'v1-repeat_reply-001',
  pattern: 'repeat_reply',
  attempt: 1,
  reply: 'x',
  score: 50,
  rubric: null,
  mustDoMet: [],
  mustNotViolated: [],
  hardLimitFailures: [],
  deterministic: null,
  graderNotes: '',
  replyCostUsd: 0,
  graderCostUsd: 0.01,
  latencyMs: 0,
};

describe('AiEvalRepository tenant isolation', () => {
  const calls: Array<
    [string, (r: AiEvalRepository, org: string) => Promise<unknown>]
  > = [
    ['listRuns', (r, org) => r.listRuns(org)],
    ['getRun', (r, org) => r.getRun(org, RUN)],
    ['results', (r, org) => r.results(org, RUN, { pattern: 'repeat_reply' })],
    ['updateRun', (r, org) => r.updateRun(org, RUN, { status: 'done' })],
    ['insertResult', (r, org) => r.insertResult(org, RUN, attempt)],
    ['failStale', (r, org) => r.failStale(org, new Date())],
    ['spentSince', (r, org) => r.spentSince(org, new Date())],
    [
      'createRun',
      (r, org) =>
        r.createRun(org, {
          organizationId: ORG_B,
          replyPath: 'recorded',
          goldenVersion: 'v1',
          graderModel: 'm',
          graderVersion: 'g1',
          budgetUsd: '1',
        } as any),
    ],
  ];

  it.each(calls)(
    '%s sets the RLS org first and scopes every query to it',
    async (_name, call) => {
      const { log, repo } = fakeDb();
      await call(repo, ORG_A);
      expect(log[0].op).toBe('execute');
      expect(log[0].sql).toContain("set_config('app.current_org_id'");
      expect(log[0].params).toEqual([ORG_A]);
      for (const rec of log.slice(1)) {
        if (rec.op.endsWith('.where')) {
          expect(rec.sql).toMatch(/"organization_id" = \$\d/);
          expect(rec.params).toContain(ORG_A);
          expect(rec.params).not.toContain(ORG_B);
        }
        if (rec.op === 'insert.values')
          expect(rec.values.organizationId).toBe(ORG_A);
      }
      expect(
        log.some((r) => r.op.endsWith('.where') || r.op === 'insert.values'),
      ).toBe(true);
    },
  );

  it('refuses an org id that is not a uuid (no RLS bypass with an empty or crafted value)', async () => {
    const { repo } = fakeDb();
    await expect(repo.listRuns('')).rejects.toThrow('uuid');
    await expect(repo.listRuns("x' or '1'='1")).rejects.toThrow('uuid');
  });

  it('getRun with a non-uuid id returns null without a query', async () => {
    const { log, repo } = fakeDb();
    expect(await repo.getRun(ORG_A, 'nope')).toBeNull();
    expect(log).toHaveLength(0);
  });
});
