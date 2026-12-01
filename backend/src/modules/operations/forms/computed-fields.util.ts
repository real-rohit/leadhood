/**
 * Answers the server fills, not the worker: running numbers (type=autonumber) and
 * totals over linked entries (type=rollup). Pure helpers; DB work lives in
 * RecordRollupService and the submit path.
 */
import type {
  OpsAutoNumberConfig,
  OpsFieldDefinition,
  OpsFieldShowIf,
  OpsRollupConfig,
} from '../../../core/database/schema/operations.js';
import {
  evaluateFormula,
  extractFormulaRefs,
  orderFormulaFields,
} from '../utils/formula.util.js';

export const COMPUTED_FIELD_TYPES = new Set(['autonumber', 'rollup']);

export function isComputedFieldType(type: string | undefined): boolean {
  return !!type && COMPUTED_FIELD_TYPES.has(type);
}

/** Top-level questions of one type (computed answers live at the top level only). */
export function topFieldsOfType(
  fields: OpsFieldDefinition[] | null | undefined,
  type: 'autonumber' | 'rollup',
): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f.type === type && f.key) out.push(f);
      // Non-repeating groups are layout only; their answers sit at the top level.
      if (f.type === 'group' && !f.repeatFromField && f.repeatMode !== 'manual')
        walk(f.fields);
    }
  };
  walk(fields ?? []);
  return out;
}

export function formatAutoNumber(
  cfg: OpsAutoNumberConfig | undefined,
  n: number,
): string {
  const pad = Math.min(Math.max(Math.trunc(cfg?.pad ?? 4), 1), 12);
  return `${cfg?.prefix ?? ''}${String(n).padStart(pad, '0')}`;
}

export function autoNumberStart(cfg: OpsAutoNumberConfig | undefined): number {
  const start = Math.trunc(Number(cfg?.start ?? 1));
  return Number.isFinite(start) && start > 0 ? start : 1;
}

/** Answer as the rollup and gate rules read it: lookup objects → their value or id. */
export function plainAnswer(raw: unknown): unknown {
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as {
      value?: unknown;
      submissionId?: unknown;
      label?: unknown;
    };
    if (rec.value != null && rec.value !== '') return rec.value;
    if (rec.label != null && rec.label !== '') return rec.label;
    if (typeof rec.submissionId === 'string') return rec.submissionId;
  }
  return raw;
}

/** Text of a scalar answer; objects and lists give '' (never "[object Object]"). */
export function asText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return '';
}

export function numericAnswer(raw: unknown): number | null {
  const v = plainAnswer(raw);
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Same what-if ops as show-if (eq / neq / in / truthy / falsy). */
export function matchesShowIf(
  rule: OpsFieldShowIf | null | undefined,
  payload: Record<string, unknown>,
): boolean {
  if (!rule?.field) return true;
  const raw = plainAnswer(payload[rule.field]);
  const op = rule.op ?? 'eq';
  const empty =
    raw === undefined || raw === null || raw === '' || raw === false;
  const same = (a: unknown, b: unknown) =>
    asText(a).trim().toLowerCase() === asText(b).trim().toLowerCase();
  switch (op) {
    case 'truthy':
      return !empty;
    case 'falsy':
      return empty;
    case 'neq':
      return !same(raw, rule.value);
    case 'in': {
      const list = Array.isArray(rule.value) ? rule.value : [rule.value];
      const vals = Array.isArray(raw) ? raw : [raw];
      return vals.some((v) => list.some((x) => same(v, x)));
    }
    default:
      if (Array.isArray(raw)) return raw.some((v) => same(v, rule.value));
      return same(raw, rule.value);
  }
}

export interface RollupChild {
  payload: Record<string, unknown>;
  createdAt: Date | string;
}

/** Fold linked entries. Empty sum/count = 0; empty latest/min/max = null. */
export function computeRollup(
  cfg: OpsRollupConfig,
  children: RollupChild[],
): number | string | null {
  const kept = children.filter((c) =>
    matchesShowIf(cfg.filter, c.payload ?? {}),
  );
  if (cfg.op === 'count') return kept.length;
  const key = cfg.valueKey ?? '';
  if (cfg.op === 'latest') {
    const sorted = [...kept].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    for (const c of sorted) {
      const v = plainAnswer(c.payload?.[key]);
      if (v !== undefined && v !== null && v !== '') {
        return typeof v === 'number' || typeof v === 'string' ? v : asText(v);
      }
    }
    return null;
  }
  const nums = kept
    .map((c) => numericAnswer(c.payload?.[key]))
    .filter((n): n is number => n != null);
  if (cfg.op === 'sum') return round(nums.reduce((a, b) => a + b, 0));
  if (!nums.length) return null;
  return round(cfg.op === 'min' ? Math.min(...nums) : Math.max(...nums));
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * Re-run top-level formulas that (directly or through another formula) use a
 * rollup, so "To source = Ordered − Own stock − Sourced" follows new entries.
 */
export function recomputeDependentFormulas(
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
  changedKeys: Set<string>,
): Record<string, unknown> {
  const formulas = collectTopFormulas(fields);
  if (!formulas.length || !changedKeys.size) return payload;
  let ordered: OpsFieldDefinition[];
  try {
    ordered = orderFormulaFields(formulas, () => undefined);
  } catch {
    return payload;
  }
  const dirty = new Set(changedKeys);
  const out = { ...payload };
  for (const f of ordered) {
    const refs = extractFormulaRefs(f.expression).flatMap((r) =>
      r.kind === 'key' ? [r.key] : [],
    );
    if (!refs.some((k) => dirty.has(k))) continue;
    const res = evaluateFormula(f.expression ?? '', numericView(out));
    const next = res.ok ? res.value : null;
    if (out[f.key] !== next) {
      if (next == null) delete out[f.key];
      else out[f.key] = next;
    }
    dirty.add(f.key);
  }
  return out;
}

function collectTopFormulas(
  fields: OpsFieldDefinition[],
): OpsFieldDefinition[] {
  const out: OpsFieldDefinition[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f.type === 'formula' && f.key && f.expression?.trim()) out.push(f);
      if (f.type === 'group' && !f.repeatFromField && f.repeatMode !== 'manual')
        walk(f.fields);
    }
  };
  walk(fields);
  return out;
}

function numericView(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) out[k] = plainAnswer(v);
  return out;
}

/** Keep the stored computed answers on an edit (workers never type them). */
export function keepComputedAnswers(
  fields: OpsFieldDefinition[],
  prev: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of [
    ...topFieldsOfType(fields, 'autonumber'),
    ...topFieldsOfType(fields, 'rollup'),
  ]) {
    if (prev[f.key] !== undefined) out[f.key] = prev[f.key];
  }
  return out;
}

/** Drop anything typed into computed questions before validation. */
export function stripComputedAnswers(
  fields: OpsFieldDefinition[],
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const keys = [
    ...topFieldsOfType(fields, 'autonumber'),
    ...topFieldsOfType(fields, 'rollup'),
  ].map((f) => f.key);
  if (!keys.length) return payload;
  const out = { ...payload };
  for (const k of keys) delete out[k];
  return out;
}

/** Builder check: a rollup names a form, its link question and (unless count) an answer. */
export function rollupConfigProblem(f: OpsFieldDefinition): string | null {
  const r = f.rollup;
  const label = f.label || f.key;
  // Still being set up in the builder: saved, but it adds up nothing yet.
  if (!r?.formId) return null;
  if (!r.linkKey)
    return `Total "${label}" needs the question on that form that links to this entry`;
  if (!['sum', 'count', 'latest', 'min', 'max'].includes(r.op)) {
    return `Total "${label}" has an unknown kind (use sum, count, latest, min or max)`;
  }
  if (r.op !== 'count' && !r.valueKey)
    return `Total "${label}" needs the answer to add up`;
  return null;
}
