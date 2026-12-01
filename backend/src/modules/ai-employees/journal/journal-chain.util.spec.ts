import {
  argsHashOf,
  canonicalJson,
  chainHash,
  rowDigest,
  verifyChainRows,
  type ChainRow,
  type JournalDigestFields,
} from './journal-chain.util.js';

const base = (n: number): JournalDigestFields => ({
  organizationId: 'org',
  employeeId: 'emp',
  runId: null,
  stepNo: n,
  actorKind: 'ai_employee',
  actorUserId: 'u1',
  kind: 'write',
  tool: 'add_lead_note',
  tier: 1,
  grantId: null,
  holdId: null,
  leadId: null,
  argsHash: 'h',
  before: null,
  after: { n, nested: { b: 2, a: 1 } },
  result: null,
  undo: null,
  createdAt: new Date(1_700_000_000_000 + n * 1000),
});

function chain(count: number): ChainRow[] {
  const rows: ChainRow[] = [];
  let prev: string | null = null;
  for (let i = 1; i <= count; i++) {
    const f = base(i);
    const digest = rowDigest(f);
    const hash = chainHash(prev, digest);
    rows.push({
      ...f,
      seq: i,
      rowDigest: digest,
      prevHash: prev,
      hash,
      erasedAt: null,
    });
    prev = hash;
  }
  return rows;
}

describe('journal hash chain', () => {
  it('canonical JSON ignores key order (jsonb reorders keys)', () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [{ y: 1, x: 2 }] } })).toBe(
      canonicalJson({ a: { c: [{ x: 2, y: 1 }], d: 2 }, b: 1 }),
    );
  });

  it('argsHash ignores confirm and key order', () => {
    expect(argsHashOf({ leadId: 'l', content: 'x', confirm: true })).toBe(
      argsHashOf({ content: 'x', leadId: 'l' }),
    );
    expect(argsHashOf({ leadId: 'l' })).not.toBe(argsHashOf({ leadId: 'm' }));
  });

  it('a good chain verifies', () => {
    expect(verifyChainRows(chain(5))).toBeNull();
  });

  it('a changed row breaks the digest at that row', () => {
    const rows = chain(5);
    rows[2] = { ...rows[2], after: { n: 99 } };
    expect(verifyChainRows(rows)).toEqual({ seq: 3, problem: 'digest' });
  });

  it('a deleted row breaks the link', () => {
    const rows = chain(5);
    rows.splice(1, 1);
    expect(verifyChainRows(rows)).toEqual({ seq: 3, problem: 'link' });
  });

  it('a recomputed row digest still breaks the hash', () => {
    const rows = chain(3);
    const changed = { ...rows[1], tool: 'delete_lead' };
    rows[1] = { ...changed, rowDigest: rowDigest(changed) };
    expect(verifyChainRows(rows)).toEqual({ seq: 2, problem: 'hash' });
  });

  it('an erased (DPDP) row keeps its digest and the chain holds', () => {
    const rows = chain(4);
    rows[1] = { ...rows[1], after: null, before: null, erasedAt: new Date() };
    expect(verifyChainRows(rows)).toBeNull();
  });

  it("checks a page from the previous page's last hash", () => {
    const rows = chain(6);
    expect(verifyChainRows(rows.slice(3), rows[2].hash)).toBeNull();
    expect(verifyChainRows(rows.slice(3), null)).toEqual({
      seq: 4,
      problem: 'link',
    });
  });
});
