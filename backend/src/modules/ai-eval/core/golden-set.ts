import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  GOLDEN_PATTERNS,
  HARD_LIMITS,
  type GoldenPattern,
  type GoldenScenario,
  type GoldenSet,
} from './eval.types.js';

export const CURRENT_GOLDEN_VERSION = 'v1';

/**
 * Where the bundled golden set lives (scripts/ai-eval/build-golden-bundle.mjs writes it). The
 * backend image ships src/, so the path relative to the working directory works in the container
 * and locally; the path next to this file covers ts-jest and the CLI build.
 */
function candidatePaths(version: string): string[] {
  const file = `golden-set.${version}.json`;
  const here = typeof __dirname === 'string' ? __dirname : process.cwd();
  return [
    process.env.AI_EVAL_GOLDEN_FILE || '',
    join(process.cwd(), 'src/modules/ai-eval/golden', file),
    join(process.cwd(), 'backend/src/modules/ai-eval/golden', file),
    resolve(here, '../golden', file),
    resolve(here, '../../../../../src/modules/ai-eval/golden', file),
  ].filter(Boolean);
}

/** sha256 over the scenarios sorted by id: the same as scripts/ai-eval/golden-hash.mjs. */
export function goldenSha256(scenarios: GoldenScenario[]): string {
  const sorted = [...scenarios].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

/** Problems that make a scenario unusable (empty list = fine). */
export function validateScenario(s: GoldenScenario): string[] {
  const p: string[] = [];
  if (!s.id) p.push('missing id');
  if (!(GOLDEN_PATTERNS as readonly string[]).includes(s.pattern))
    p.push(`unknown pattern ${s.pattern}`);
  if (!Array.isArray(s.history)) p.push('history is not a list');
  if (s.mode === 'reply' && !s.customerTurn?.length)
    p.push('reply scenario without a customer turn');
  if (!s.mustDo?.length && !s.mustNot?.length) p.push('no must do / must not');
  for (const h of s.hardLimits || [])
    if (!(HARD_LIMITS as readonly string[]).includes(h))
      p.push(`unknown hard limit ${h}`);
  return p;
}

const loaded = new Map<string, GoldenSet>();

export function loadGoldenSet(version = CURRENT_GOLDEN_VERSION): GoldenSet {
  const hit = loaded.get(version);
  if (hit) return hit;
  const path = candidatePaths(version).find((p) => existsSync(p));
  if (!path)
    throw new Error(
      `Golden set ${version} not found. Run node scripts/ai-eval/build-golden-bundle.mjs ${version}`,
    );
  const set = JSON.parse(readFileSync(path, 'utf8')) as GoldenSet;
  const bad = set.scenarios
    .map((s) => [s.id, validateScenario(s)] as const)
    .filter(([, e]) => e.length);
  if (bad.length)
    throw new Error(
      `Golden set ${version} has invalid scenarios: ${bad.map(([id, e]) => `${id}: ${e.join(', ')}`).join('; ')}`,
    );
  if (goldenSha256(set.scenarios) !== set.sha256)
    throw new Error(`Golden set ${version} hash does not match its scenarios`);
  loaded.set(version, set);
  return set;
}

export interface GoldenSelection {
  patterns?: GoldenPattern[];
  scenarioIds?: string[];
  /** Take at most this many, spread over the patterns (round robin), for a cheap smaller run. */
  limit?: number;
}

export function selectScenarios(
  set: GoldenSet,
  sel: GoldenSelection = {},
): GoldenScenario[] {
  let rows = set.scenarios;
  if (sel.scenarioIds?.length) {
    const ids = new Set(sel.scenarioIds);
    rows = rows.filter((s) => ids.has(s.id));
  }
  if (sel.patterns?.length) {
    const ps = new Set<string>(sel.patterns);
    rows = rows.filter((s) => ps.has(s.pattern));
  }
  if (!sel.limit || sel.limit >= rows.length) return rows;
  // Round robin over patterns so a small sample still covers every pattern.
  const byPattern = new Map<string, GoldenScenario[]>();
  for (const s of rows) {
    if (!byPattern.has(s.pattern)) byPattern.set(s.pattern, []);
    byPattern.get(s.pattern)!.push(s);
  }
  const lists = [...byPattern.values()];
  const out: GoldenScenario[] = [];
  for (let i = 0; out.length < sel.limit; i++) {
    let added = false;
    for (const l of lists) {
      if (i < l.length && out.length < sel.limit) {
        out.push(l[i]);
        added = true;
      }
    }
    if (!added) break;
  }
  return out;
}

export function goldenSummary(set: GoldenSet) {
  const counts: Record<string, number> = {};
  for (const s of set.scenarios)
    counts[s.pattern] = (counts[s.pattern] || 0) + 1;
  return {
    version: set.version,
    createdAt: set.createdAt,
    source: set.source,
    sha256: set.sha256,
    scenarios: set.scenarios.length,
    counts,
  };
}
