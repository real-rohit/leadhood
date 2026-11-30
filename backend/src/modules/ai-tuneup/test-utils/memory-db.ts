import { randomUUID } from 'node:crypto';
import { SQL } from 'drizzle-orm';
import { aiTuneupRuns, aiTuneupTasks, organizationMemberships, organizations } from '../../../core/database/schema/index.js';
import { fakeDb, type Responder } from './fake-db.js';

type Row = Record<string, any>;
const STATUSES = new Set(['pending', 'in_progress', 'done', 'skipped', 'nothing_to_do', 'open']);

function params(q: unknown): unknown[] {
  const out: unknown[] = [];
  const walk = (c: unknown) => {
    if (c instanceof SQL) c.queryChunks.forEach(walk);
    else if (Array.isArray(c)) c.forEach(walk); // inArray(...) keeps the raw value list as one chunk
    else if (typeof c === 'string' || typeof c === 'number') out.push(c); // raw template values (e.g. a JSON string)
    else if (c && typeof c === 'object' && 'queryChunks' in (c as any)) ((c as any).queryChunks as unknown[]).forEach(walk);
    else if (c && typeof c === 'object' && 'value' in (c as any) && !Array.isArray((c as any).value) && !('name' in (c as any))) out.push((c as any).value);
  };
  walk(q);
  return out;
}

function tableOf(col: any): { table: any; key: string } | null {
  for (const table of [aiTuneupRuns, aiTuneupTasks, organizations, organizationMemberships]) {
    for (const key of Object.keys(table)) if ((table as any)[key] === col) return { table, key };
  }
  return null;
}

/**
 * A tiny in-memory drizzle stand-in for the exact call shapes AiTuneupService uses: runs, tasks and
 * the org row, with ON CONFLICT DO NOTHING on the two unique keys. Raw `execute(sql)` answers come
 * from `responders` (same as fakeDb).
 */
export function memoryDb(opts: { org: Row; responders?: Responder[]; memberships?: Row[] }) {
  const store = { orgs: [opts.org] as Row[], runs: [] as Row[], tasks: [] as Row[], memberships: (opts.memberships ?? []) as Row[] };
  const raw = fakeDb(opts.responders ?? []);

  const rowsFor = (table: any): Row[] =>
    table === aiTuneupRuns
      ? store.runs
      : table === aiTuneupTasks
        ? store.tasks
        : table === organizations
          ? store.orgs
          : table === organizationMemberships
            ? store.memberships
            : [];

  /** memberships: organization_id = ? AND user_id IN (?…) AND blocked_at IS NULL. */
  const matchesMembership = (row: Row, cond: unknown) => {
    const ps = params(cond).filter((p) => typeof p === 'string') as string[];
    return ps.includes(row.organizationId) && ps.includes(row.userId) && !row.blockedAt;
  };

  const matches = (row: Row, cond: unknown, joined?: Row) => {
    if (!cond) return true;
    const ps = params(cond);
    const ids = [row.id, row.runId, row.organizationId, joined?.id].filter(Boolean);
    const idParams = ps.filter((p) => typeof p === 'string' && !STATUSES.has(p) && !/^\d{4}-\d{2}-\d{2}$/.test(p));
    const statusParams = ps.filter((p) => typeof p === 'string' && STATUSES.has(p));
    const dateParams = ps.filter((p) => typeof p === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p));
    if (!idParams.every((p) => ids.includes(p))) return false;
    if (statusParams.length && !statusParams.includes(row.status)) return false;
    if (dateParams.length && !dateParams.includes(row.weekStart)) return false;
    return true;
  };

  const project = (row: Row, cols: Row | undefined, joined?: Row) => {
    if (!cols) return { ...row };
    const out: Row = {};
    for (const [k, col] of Object.entries(cols)) {
      const t = tableOf(col);
      // A computed column (e.g. organizationNameSql) answers from the row field of the same alias.
      if (!t) out[k] = row[k];
      else if (t.table === aiTuneupRuns && joined) out[k] = joined[t.key];
      else out[k] = row[t.key];
    }
    return out;
  };

  const select = (cols?: Row) => {
    const q: Row = { table: null, cond: null, limit: Infinity, join: false };
    const run = () => {
      let rows = rowsFor(q.table);
      const withJoin = (r: Row) => (q.join && q.table === aiTuneupTasks ? store.runs.find((x) => x.id === r.runId) : undefined);
      rows = rows.filter((r) => (q.table === organizationMemberships ? matchesMembership(r, q.cond) : matches(r, q.cond, withJoin(r))));
      if (q.table === aiTuneupTasks) rows = [...rows].sort((a, b) => a.position - b.position);
      return rows.slice(0, q.limit).map((r) => project(r, cols, withJoin(r)));
    };
    const chain: any = {
      from(table: any) {
        q.table = table;
        return chain;
      },
      innerJoin() {
        q.join = true;
        return chain;
      },
      leftJoin() {
        return chain;
      },
      where(cond: unknown) {
        q.cond = cond;
        return chain;
      },
      orderBy() {
        return chain;
      },
      limit(n: number) {
        q.limit = n;
        return chain;
      },
      then(res: any, rej: any) {
        return Promise.resolve().then(run).then(res, rej);
      },
    };
    return chain;
  };

  const insert = (table: any) => ({
    values(v: Row | Row[]) {
      const list = Array.isArray(v) ? v : [v];
      const exec = () => {
        for (const item of list) {
          if (table === aiTuneupRuns) {
            if (store.runs.some((r) => r.organizationId === item.organizationId && r.weekStart === item.weekStart)) continue;
            store.runs.push({ id: randomUUID(), status: 'open', health: {}, healthComputedAt: null, notifiedAt: null, remindedAt: null, completedAt: null, agentRuns: 0, createdAt: new Date(), updatedAt: new Date(), ...item });
          } else if (table === aiTuneupTasks) {
            if (store.tasks.some((t) => t.runId === item.runId && t.key === item.key)) continue;
            store.tasks.push({ id: randomUUID(), status: 'pending', findings: {}, decision: null, result: null, runStartedAt: null, doneBy: null, doneAt: null, createdAt: new Date(), updatedAt: new Date(), ...item });
          }
        }
        return [];
      };
      const chain: any = {
        onConflictDoNothing() {
          return chain;
        },
        returning() {
          return chain;
        },
        then(res: any, rej: any) {
          return Promise.resolve().then(exec).then(res, rej);
        },
      };
      return chain;
    },
  });

  const update = (table: any) => ({
    set(values: Row) {
      let cond: unknown = null;
      const exec = () => {
        const hit = rowsFor(table).filter((r) => matches(r, cond));
        for (const r of hit) {
          for (const [k, v] of Object.entries(values)) {
            if (v instanceof SQL) {
              if (k === 'agentRuns') r.agentRuns = (r.agentRuns || 0) + 1;
              else if (k === 'settings') {
                // COALESCE(settings,'{}') || {aiTuneup: next}
                const json = params(v).find((p) => typeof p === 'string' && String(p).startsWith('{'));
                r.settings = { ...(r.settings || {}), ...(json ? JSON.parse(String(json)) : {}) };
              }
            } else r[k] = v;
          }
        }
        return hit.map((r) => ({ ...r }));
      };
      const chain: any = {
        where(c: unknown) {
          cond = c;
          return chain;
        },
        returning() {
          return chain;
        },
        then(res: any, rej: any) {
          return Promise.resolve().then(exec).then(res, rej);
        },
      };
      return chain;
    },
  });

  const db: any = {
    store,
    calls: raw.calls,
    select,
    insert,
    update,
    execute: raw.execute,
    transaction: async (fn: (tx: any) => Promise<unknown>) => fn(db),
  };
  return db;
}
