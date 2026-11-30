import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  DISCOVERY_FAMILIES,
  PHOTO_KINDS,
  type DiscoveryCase,
  type DiscoveryFamily,
  type DiscoveryGoldenSet,
} from './discovery-eval.types.js';

export const CURRENT_DISCOVERY_VERSION = 'd1';

/**
 * The discovery golden set bundle (scripts/ai-eval/discovery/golden/05-bundle.mjs writes it from
 * the fixtures). Same search order as the chat golden set: the container ships src/.
 */
function candidatePaths(version: string): string[] {
  const file = `discovery-golden.${version}.json`;
  const here = typeof __dirname === 'string' ? __dirname : process.cwd();
  return [
    process.env.AI_EVAL_DISCOVERY_FILE || '',
    join(process.cwd(), 'src/modules/ai-eval/discovery/golden', file),
    join(process.cwd(), 'backend/src/modules/ai-eval/discovery/golden', file),
    resolve(here, 'golden', file),
    resolve(here, '../../../../../src/modules/ai-eval/discovery/golden', file),
  ].filter(Boolean);
}

/** sha256 over the cases sorted by id (same as scripts/ai-eval/discovery/golden/lib/hash.mjs). */
export function discoverySha256(cases: DiscoveryCase[]): string {
  const sorted = [...cases].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

/** Problems that make a case unusable (empty list = fine). */
export function validateDiscoveryCase(
  c: DiscoveryCase,
  catalogIds: Set<string>,
): string[] {
  const p: string[] = [];
  if (!c.id) p.push('missing id');
  if (!(DISCOVERY_FAMILIES as readonly string[]).includes(c.family))
    p.push(`unknown family ${c.family}`);
  if (c.photoKind && !(PHOTO_KINDS as readonly string[]).includes(c.photoKind))
    p.push(`unknown photo kind ${c.photoKind}`);
  if (c.modality === 'photo' && !c.request.photo?.storageKey)
    p.push('photo case without a photo');
  if (c.modality === 'voice' && !c.request.voiceTranscript)
    p.push('voice case without a transcript');
  const e = c.expected;
  if (e.kind === 'exact') {
    if (!e.productIds.length) p.push('exact case without products');
    for (const id of e.productIds)
      if (!catalogIds.has(id)) p.push(`unknown product ${id}`);
  } else if (e.kind === 'must_have') {
    for (const id of e.preferredIds)
      if (!catalogIds.has(id)) p.push(`unknown product ${id}`);
  } else if (e.kind === 'not_stocked') {
    if (!e.askedFor) p.push('not_stocked case without askedFor');
    for (const id of e.substituteIds)
      if (!catalogIds.has(id)) p.push(`unknown product ${id}`);
  } else p.push('unknown expected kind');
  const text = [
    ...c.context.map((m) => m.text),
    c.request.text,
    c.request.voiceTranscript || '',
    c.summary,
  ].join('\n');
  const phones = (text.match(/\+?\d[\d\s-]{8,}\d/g) || []).filter(
    (m) => m.replace(/\D/g, '').length >= 10,
  );
  if (phones.length) p.push('looks like a phone number');
  if (/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(text)) p.push('looks like an email');
  return p;
}

const loaded = new Map<string, DiscoveryGoldenSet>();

export function loadDiscoverySet(
  version = CURRENT_DISCOVERY_VERSION,
): DiscoveryGoldenSet {
  const hit = loaded.get(version);
  if (hit) return hit;
  const path = candidatePaths(version).find((p) => existsSync(p));
  if (!path) throw new Error(`Discovery golden set ${version} not found`);
  const set = JSON.parse(readFileSync(path, 'utf8')) as DiscoveryGoldenSet;
  const sha = discoverySha256(set.cases);
  if (set.sha256 && set.sha256 !== sha)
    throw new Error(
      `Discovery golden set ${version}: sha256 does not match its cases`,
    );
  loaded.set(version, { ...set, sha256: sha });
  return loaded.get(version)!;
}

export function selectDiscoveryCases(
  set: DiscoveryGoldenSet,
  opts: {
    families?: DiscoveryFamily[];
    modality?: string;
    limit?: number;
    minConfidence?: 'high' | 'medium' | 'low';
  } = {},
): DiscoveryCase[] {
  const rank = { high: 3, medium: 2, low: 1 } as const;
  let cases = set.cases.filter(
    (c) =>
      (!opts.families?.length || opts.families.includes(c.family)) &&
      (!opts.modality || c.modality === opts.modality) &&
      (!opts.minConfidence ||
        rank[c.label.confidence] >= rank[opts.minConfidence]),
  );
  if (opts.limit && opts.limit < cases.length) {
    // Spread the limit over families (round robin), stable order.
    const byFam = new Map<string, DiscoveryCase[]>();
    for (const c of cases)
      byFam.set(c.family, [...(byFam.get(c.family) || []), c]);
    const out: DiscoveryCase[] = [];
    while (out.length < opts.limit) {
      let added = false;
      for (const list of byFam.values()) {
        const c = list.shift();
        if (c && out.length < opts.limit) {
          out.push(c);
          added = true;
        }
      }
      if (!added) break;
    }
    cases = out;
  }
  return cases;
}

export function discoveryGoldenSummary(set: DiscoveryGoldenSet) {
  const count = (k: (c: DiscoveryCase) => string | null) => {
    const m: Record<string, number> = {};
    for (const c of set.cases) {
      const v = k(c);
      if (v) m[v] = (m[v] || 0) + 1;
    }
    return m;
  };
  return {
    version: set.version,
    sha256: set.sha256,
    createdAt: set.createdAt,
    cases: set.cases.length,
    catalogLots: set.catalog.length,
    byFamily: count((c) => c.family),
    byModality: count((c) => c.modality),
    byExpected: count((c) => c.expected.kind),
    byConfidence: count((c) => c.label.confidence),
    byPhotoKind: count((c) => c.photoKind),
    verifiedByPerson: set.cases.filter((c) => !!c.label.verifiedBy).length,
  };
}
