/**
 * Hash chain of the AI Employees v2 journal (API doc §3 "Journal"): per employee, in `seq` order,
 * `hash = sha256(prev_hash + row_digest)` and `row_digest = sha256(canonical JSON of the row)`.
 * Pure: no Nest, no database (the journal service and the nightly verify both use it).
 */
import { createHash } from 'node:crypto';

/** JSON with sorted object keys, so the same value always gives the same text (jsonb reorders keys). */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(normalizeJson(value)));
}

/** What the value looks like after a jsonb round trip (Dates → ISO strings, undefined dropped). */
export function normalizeJson<T = unknown>(value: T): T | null {
  if (value === undefined) return null;
  return JSON.parse(JSON.stringify(value)) as T;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

export const sha256 = (text: string) =>
  createHash('sha256').update(text).digest('hex');

/** Hash of a tool call's arguments (`confirm` left out: it never changes what the call does). */
export function argsHashOf(
  args: Record<string, unknown> | null | undefined,
): string {
  const { confirm: _confirm, ...rest } = args || {};
  return sha256(canonicalJson(rest));
}

/** The fields a row's digest covers (everything stored except seq, the hashes and erased_at). */
export interface JournalDigestFields {
  organizationId: string;
  employeeId: string;
  runId: string | null;
  stepNo: number | null;
  actorKind: string;
  actorUserId: string | null;
  kind: string;
  tool: string | null;
  tier: number | null;
  grantId: string | null;
  holdId: string | null;
  leadId: string | null;
  argsHash: string | null;
  before: unknown;
  after: unknown;
  result: unknown;
  undo: unknown;
  createdAt: Date | string;
}

export function rowDigest(row: JournalDigestFields): string {
  const createdAt =
    row.createdAt instanceof Date
      ? row.createdAt.toISOString()
      : new Date(row.createdAt).toISOString();
  return sha256(
    canonicalJson({
      organizationId: row.organizationId,
      employeeId: row.employeeId,
      runId: row.runId ?? null,
      stepNo: row.stepNo ?? null,
      actorKind: row.actorKind,
      actorUserId: row.actorUserId ?? null,
      kind: row.kind,
      tool: row.tool ?? null,
      tier: row.tier ?? null,
      grantId: row.grantId ?? null,
      holdId: row.holdId ?? null,
      leadId: row.leadId ?? null,
      argsHash: row.argsHash ?? null,
      before: row.before ?? null,
      after: row.after ?? null,
      result: row.result ?? null,
      undo: row.undo ?? null,
      createdAt,
    }),
  );
}

export const chainHash = (prevHash: string | null, digest: string) =>
  sha256(`${prevHash ?? ''}${digest}`);

export interface ChainRow extends JournalDigestFields {
  seq: number;
  rowDigest: string;
  prevHash: string | null;
  hash: string;
  erasedAt: Date | string | null;
}

export type ChainBreak = {
  seq: number;
  /** digest: the row's content changed; link: prev_hash does not point at the row before; hash: hash wrong. */
  problem: 'digest' | 'link' | 'hash';
};

/**
 * Checks one employee's rows in seq order. An erased row (DPDP) keeps its stored digest, so only
 * its content check is skipped; the links still have to hold.
 */
export function verifyChainRows(
  rows: ChainRow[],
  startPrevHash: string | null = null,
): ChainBreak | null {
  let prev = startPrevHash;
  for (const row of rows) {
    if ((row.prevHash ?? null) !== (prev ?? null))
      return { seq: row.seq, problem: 'link' };
    if (!row.erasedAt && rowDigest(row) !== row.rowDigest)
      return { seq: row.seq, problem: 'digest' };
    if (chainHash(row.prevHash, row.rowDigest) !== row.hash)
      return { seq: row.seq, problem: 'hash' };
    prev = row.hash;
  }
  return null;
}
