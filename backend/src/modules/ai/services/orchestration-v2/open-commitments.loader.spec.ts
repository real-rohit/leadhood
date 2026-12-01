import {
  COMMITMENT_MAX_AGE_DAYS,
  isCustomerCommitmentTask,
  isLiveProforma,
  loadOpenCommitments,
} from './open-commitments.loader';

const NOW = new Date('2026-11-03T06:00:00Z');

/** Every string chunk and bound parameter of a drizzle SQL tree, flattened (for where-clause assertions). */
function sqlParts(node: unknown, out: unknown[] = [], seen = new WeakSet<object>()): unknown[] {
  if (!node || typeof node !== 'object' || seen.has(node)) return out;
  seen.add(node);
  const n = node as Record<string, unknown>;
  // A raw template value (sql`${'x'}`) sits in queryChunks as a primitive, not a Param.
  if (Array.isArray(n.queryChunks)) for (const c of n.queryChunks) (c && typeof c === 'object' ? sqlParts(c, out, seen) : c !== undefined && out.push(c));
  if ('value' in n) {
    const v = n.value;
    if (Array.isArray(v)) out.push(...v);
    else if (v !== undefined && !(typeof v === 'object' && v !== null)) out.push(v);
    else if (v instanceof Date) out.push(v);
    else if (v && typeof v === 'object') sqlParts(v, out, seen);
  }
  if (!('queryChunks' in n) && !('value' in n)) for (const v of Object.values(n)) if (v && typeof v === 'object') sqlParts(v, out, seen);
  return out;
}

/**
 * Fake drizzle: `select()` calls resolve, in order, to the rows given for tasks → follow-ups →
 * proformas (→ memory). Every builder method returns the same thenable; `where` args
 * are recorded per query so the spec can look at the clause.
 */
function makeDb(rows: { tasks?: unknown[]; followups?: unknown[]; proformas?: unknown[] }) {
  const results = [rows.tasks ?? [], rows.followups ?? [], rows.proformas ?? [], [{ aiMemory: {} }]];
  const wheres: unknown[] = [];
  let n = 0;
  const select = jest.fn(() => {
    const idx = n++;
    const result = results[idx] ?? [];
    const chain: any = {};
    for (const m of ['from', 'leftJoin', 'orderBy', 'limit']) chain[m] = jest.fn(() => chain);
    chain.where = jest.fn((w: unknown) => {
      wheres[idx] = w;
      return chain;
    });
    chain.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej);
    chain.catch = (rej: (e: unknown) => unknown) => Promise.resolve(result).catch(rej);
    return chain;
  });
  return { db: { select }, wheres };
}

describe('isCustomerCommitmentTask', () => {
  it('keeps human / owner tasks, drops FMS, help slips, escalation tasks and the customer-waiting reminder', () => {
    expect(isCustomerCommitmentTask({ taskType: null, title: 'Send Alaska White photos and rate' })).toBe(true);
    expect(isCustomerCommitmentTask({ taskType: 'human_owned_follow_up', title: 'Call back' })).toBe(true);
    expect(isCustomerCommitmentTask({ taskType: 'ai_scheduled', title: 'Send quote by Friday' })).toBe(true);
    expect(isCustomerCommitmentTask({ taskType: 'fms', title: 'Cutting' })).toBe(false);
    expect(isCustomerCommitmentTask({ taskType: 'help_slip', title: 'Need rate approval' })).toBe(false);
    expect(isCustomerCommitmentTask({ taskType: 'escalation_follow_up', title: 'Follow up: Ravi — AI paused' })).toBe(false);
    expect(isCustomerCommitmentTask({ taskType: 'escalation', title: 'Angry customer' })).toBe(false);
    expect(isCustomerCommitmentTask({ taskType: 'ai_scheduled', title: 'Customer is waiting for a reply — Ramesh' })).toBe(false);
  });
});

describe('isLiveProforma', () => {
  const fresh = new Date(NOW.getTime() - 2 * 24 * 3600_000);
  it('a deleted, old (> 60 days) or stale-draft proforma is history, a recent one is live', () => {
    expect(isLiveProforma({ status: 'sent', updatedAt: fresh }, NOW)).toBe(true);
    expect(isLiveProforma({ status: 'sent', updatedAt: fresh, deletedAt: fresh }, NOW)).toBe(false);
    expect(isLiveProforma({ status: 'sent', updatedAt: new Date(NOW.getTime() - (COMMITMENT_MAX_AGE_DAYS + 1) * 24 * 3600_000) }, NOW)).toBe(false);
    expect(isLiveProforma({ status: 'draft', updatedAt: fresh }, NOW)).toBe(true);
    expect(isLiveProforma({ status: 'draft', updatedAt: new Date(NOW.getTime() - 8 * 24 * 3600_000) }, NOW)).toBe(false);
    expect(isLiveProforma({ status: 'sent', updatedAt: null }, NOW)).toBe(false);
  });
});

describe('loadOpenCommitments', () => {
  it('system tasks (escalation_follow_up, "Customer is waiting for a reply") never become open commitments; remarks carry their date', async () => {
    const { db, wheres } = makeDb({
      tasks: [
        { title: 'Follow up: Ravi — AI paused', taskType: 'escalation_follow_up', dueAt: null, status: 'todo', metadata: null, assigneeName: 'Ravi' },
        { title: 'Customer is waiting for a reply — Ravi', taskType: 'ai_scheduled', dueAt: null, status: 'todo', metadata: null, assigneeName: null },
        {
          title: 'Send Alaska White photos and rate',
          taskType: null,
          dueAt: new Date('2026-11-04T05:00:00Z'),
          status: 'todo',
          metadata: { remarks: 'wants 2000 sqft', remarksUpdatedAt: '2026-11-02T09:00:00Z' },
          assigneeName: 'Ravi',
        },
      ],
    });
    const out = await loadOpenCommitments(db, 'org', 'lead-1', { memory: {}, now: NOW });
    expect(out.openTasks).toEqual([
      {
        title: 'Send Alaska White photos and rate',
        dueAt: new Date('2026-11-04T05:00:00Z'),
        status: 'todo',
        remarks: 'wants 2000 sqft',
        remarksAt: '2026-11-02T09:00:00Z',
        assigneeName: 'Ravi',
      },
    ]);
    // The SQL itself excludes them too (the post-filter is the belt to the query's braces).
    const taskWhere = sqlParts(wheres[0]).map(String).join(' ');
    expect(taskWhere).toContain("NOT LIKE 'escalation%'");
    expect(taskWhere).toContain('Customer is waiting for a reply%');
    expect(taskWhere).toContain('fms');
    expect(taskWhere).toContain('help_slip');
  });

  it('excludeFollowupId leaves the follow-up being sent out of "already planned"', async () => {
    const { db, wheres } = makeDb({
      followups: [{ subject: 'Visit confirm kar dein?', dueAt: new Date('2026-11-04T05:00:00Z'), status: 'scheduled', type: 'human_initiated' }],
    });
    await loadOpenCommitments(db, 'org', 'lead-1', { memory: {}, now: NOW, excludeFollowupId: 'fu-77' });
    expect(sqlParts(wheres[1])).toContain('fu-77');
    const plain = makeDb({});
    await loadOpenCommitments(plain.db, 'org', 'lead-1', { memory: {}, now: NOW });
    expect(sqlParts(plain.wheres[1])).not.toContain('fu-77');
  });

  it('proformas: deleted / aged rows are filtered in SQL and again by isLiveProforma; a stale draft renders nothing', async () => {
    const { db, wheres } = makeDb({
      proformas: [
        {
          number: 'PI-1',
          status: 'draft',
          grandTotal: '1000',
          currency: 'INR',
          validUntil: null,
          updatedAt: new Date(NOW.getTime() - 10 * 24 * 3600_000),
          deletedAt: null,
          kind: 'proforma',
        },
      ],
    });
    const out = await loadOpenCommitments(db, 'org', 'lead-1', { memory: {}, now: NOW });
    expect(out.latestProforma).toBeNull();
    const proformaWhere = sqlParts(wheres[2]).map(String).join(' ');
    expect(proformaWhere).toContain('is null');
    expect(sqlParts(wheres[2]).some((p) => p instanceof Date && p.getTime() === NOW.getTime() - COMMITMENT_MAX_AGE_DAYS * 24 * 3600_000)).toBe(true);
  });
});
