import { PgDialect } from 'drizzle-orm/pg-core';
import { CatalogKnowledgeRepository } from './catalog-knowledge.repository.js';

/**
 * Tenant isolation of the catalog knowledge tables. Every repository call must (1) set
 * app.current_org_id for the row-level security policy before any query, and (2) filter every
 * read / update / delete by organization_id itself, and write the caller's org on every insert,
 * whatever the input says. The fake transaction records each query; the real SQL is drizzle's.
 */
const dialect = new PgDialect();
const ORG_A = '11111111-1111-4111-8111-111111111111';
const ORG_B = '22222222-2222-4222-8222-222222222222';
const ROW = '33333333-3333-4333-8333-333333333333';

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
        res(
          op === 'insert'
            ? [{ id: ROW }]
            : [{ id: ROW, organizationId: ORG_A }],
        ),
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
    delete: () => chain('delete'),
  };
  const database = {
    db: { transaction: async (fn: (t: any) => Promise<unknown>) => fn(tx) },
  } as any;
  return { log, repo: new CatalogKnowledgeRepository(database) };
}

const audit = { actorId: null, via: 'web' };

describe('CatalogKnowledgeRepository tenant isolation', () => {
  const calls: Array<
    [string, (r: CatalogKnowledgeRepository, org: string) => Promise<unknown>]
  > = [
    ['list', (r, org) => r.list(org, 'entry', 'approved')],
    ['get', (r, org) => r.get(org, 'alias', ROW)],
    [
      'insert',
      (r, org) =>
        r.insert(
          org,
          'entry',
          { organizationId: ORG_B, name: 'x', nameKey: 'x' },
          audit,
        ),
    ],
    [
      'update',
      (r, org) =>
        r.update(
          org,
          'fit_rule',
          ROW,
          { notes: 'n' },
          { ...audit, action: 'update' },
        ),
    ],
    ['remove', (r, org) => r.remove(org, 'alias', ROW, audit)],
    ['approvedIndex', (r, org) => r.approvedIndex(org)],
    ['previewIndex', (r, org) => r.previewIndex(org)],
    ['liveProducts', (r, org) => r.liveProducts(org, [ROW])],
    ['varietyProducts', (r, org) => r.varietyProducts(org, 'kota')],
    ['searchProducts', (r, org) => r.searchProducts(org, 'grey')],
    ['category', (r, org) => r.category(org, ROW)],
    ['missGroups', (r, org) => r.missGroups(org, 30)],
    ['counts', (r, org) => r.counts(org)],
    ['history', (r, org) => r.history(org, 'entry', ROW)],
  ];

  it.each(calls)(
    '%s sets the RLS org first and scopes every query to it',
    async (_n, call) => {
      const { log, repo } = fakeDb();
      await call(repo, ORG_A);
      expect(log[0].op).toBe('execute');
      expect(log[0].sql).toContain("set_config('app.current_org_id'");
      expect(log[0].params).toEqual([ORG_A]);
      const scoped = log
        .slice(1)
        .filter((r) => r.op.endsWith('.where') || r.op === 'execute');
      for (const rec of scoped) {
        expect(rec.sql).toMatch(/organization_id"? = \$\d/);
        expect(rec.params).toContain(ORG_A);
        expect(rec.params).not.toContain(ORG_B);
      }
      for (const rec of log.filter((r) => r.op === 'insert.values'))
        expect(rec.values.organizationId).toBe(ORG_A);
      expect(
        scoped.length + log.filter((r) => r.op === 'insert.values').length,
      ).toBeGreaterThan(0);
    },
  );

  it('approvedIndex asks only for approved rows', async () => {
    const { log, repo } = fakeDb();
    await repo.approvedIndex(ORG_A);
    const wheres = log.filter((r) => r.op === 'select.where');
    expect(wheres).toHaveLength(2);
    for (const w of wheres) {
      expect(w.sql).toContain('"status" = $');
      expect(w.params).toContain('approved');
      expect(w.params).not.toContain('draft');
    }
  });

  it('every write leaves an audit row with the same org', async () => {
    const { log, repo } = fakeDb();
    await repo.insert(ORG_A, 'entry', { name: 'x', nameKey: 'x' }, audit);
    const inserts = log.filter((r) => r.op === 'insert.values');
    expect(inserts).toHaveLength(2);
    expect(inserts[1].values).toMatchObject({
      organizationId: ORG_A,
      action: 'create',
      itemKind: 'entry',
    });
  });

  it('refuses an org id that is not a uuid', async () => {
    const { repo } = fakeDb();
    await expect(repo.list('', 'entry')).rejects.toThrow('uuid');
    await expect(repo.list("x' or '1'='1", 'entry')).rejects.toThrow('uuid');
  });

  it('a non-uuid row id returns nothing without a query', async () => {
    const { log, repo } = fakeDb();
    expect(await repo.get(ORG_A, 'entry', 'nope')).toBeNull();
    expect(await repo.remove(ORG_A, 'entry', 'nope', audit)).toBe(false);
    expect(log).toHaveLength(0);
  });
});
