import type { OpsFieldDefinition } from '../../../core/database/schema/operations.js';
import {
  numericUnitAnswerKey,
  parseFormNumber,
  parseNumericUnits,
} from '../utils/numeric-units.util.js';

/**
 * Form data health: what is wrong with a form's saved entries after the form
 * changed — entries still on an old version of the questions, numbers stored
 * as text, numbers without their unit, answers under questions the form no
 * longer has, and numbers far off the usual (a kg value in a ton question).
 * Pure functions; the forms service reads the rows and saves the fixes.
 */

const UNIT = '__unit';
const NUMERIC = new Set(['number', 'integer']);

/** A repeat slot key (blade_2, a__2__b) back to its question key. */
export function slotBase(key: string): string {
  return key.replace(/__\d+__/g, '__n__').replace(/_\d+$/, '');
}

/** Every question of a form by key, nested ones included. */
export function fieldsByKey(
  fields: OpsFieldDefinition[] | null | undefined,
): Map<string, OpsFieldDefinition> {
  const out = new Map<string, OpsFieldDefinition>();
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      if (f?.key) out.set(f.key, f);
      if (f?.fields?.length) walk(f.fields);
    }
  };
  walk(fields ?? []);
  return out;
}

function fieldOf(map: Map<string, OpsFieldDefinition>, key: string) {
  return map.get(key) ?? map.get(slotBase(key));
}

/** The parts of the questions that change how an answer is read. */
export function questionsShape(
  fields: OpsFieldDefinition[] | null | undefined,
): string {
  const out: unknown[] = [];
  const walk = (list: OpsFieldDefinition[] | undefined) => {
    for (const f of list ?? []) {
      out.push([f.key, f.type, f.unit ?? null, f.options ?? null]);
      if (f.fields?.length) walk(f.fields);
    }
  };
  walk(fields ?? []);
  return JSON.stringify(out);
}

/** Saved with other questions than the form has today. */
export function onOldVersion(
  snapshot: OpsFieldDefinition[] | null | undefined,
  current: OpsFieldDefinition[],
): boolean {
  return questionsShape(snapshot) !== questionsShape(current);
}

const isInternal = (key: string) =>
  key.startsWith('__') || key.endsWith(UNIT);

const isBlank = (v: unknown) =>
  v === undefined ||
  v === null ||
  (typeof v === 'string' && v.trim() === '') ||
  (Array.isArray(v) && v.length === 0);

export interface EntryProblems {
  /** Number questions holding text: the number it reads as, or null when it does not. */
  textNumbers: { key: string; value: string; number: number | null }[];
  /** Number questions with an answer but no unit picked. */
  missingUnits: string[];
  /** Answers under questions today's form does not have. */
  orphanKeys: string[];
}

/** What is wrong with one entry, measured against today's questions. */
export function entryProblems(
  payload: Record<string, unknown>,
  fields: OpsFieldDefinition[],
): EntryProblems {
  const map = fieldsByKey(fields);
  const out: EntryProblems = { textNumbers: [], missingUnits: [], orphanKeys: [] };
  for (const [key, value] of Object.entries(payload ?? {})) {
    if (isInternal(key)) continue;
    const f = fieldOf(map, key);
    if (!f) {
      if (!isBlank(value)) out.orphanKeys.push(key);
      continue;
    }
    if (!NUMERIC.has(f.type) || isBlank(value)) continue;
    if (typeof value === 'string') {
      const n = parseFormNumber(value);
      out.textNumbers.push({
        key,
        value,
        number: Number.isFinite(n) ? n : null,
      });
    }
    const units = parseNumericUnits(f.unit);
    if (units.length && isBlank(payload[numericUnitAnswerKey(key)]))
      out.missingUnits.push(key);
  }
  return out;
}

/**
 * The entry's answers as today's form wants them: number text that reads as a
 * number becomes the number, and a number without a unit gets the question's
 * first unit (what the fill form shows by default). Anything else is left as is.
 */
export function fixedPayload(
  payload: Record<string, unknown>,
  fields: OpsFieldDefinition[],
): Record<string, unknown> {
  const map = fieldsByKey(fields);
  const out: Record<string, unknown> = { ...(payload ?? {}) };
  const p = entryProblems(payload, fields);
  for (const t of p.textNumbers) {
    if (t.number === null) continue;
    const f = fieldOf(map, t.key);
    out[t.key] = f?.type === 'integer' ? Math.trunc(t.number) : t.number;
  }
  for (const key of p.missingUnits) {
    const units = parseNumericUnits(fieldOf(map, key)?.unit);
    if (units[0]) out[numericUnitAnswerKey(key)] = units[0];
  }
  return out;
}

export interface Outlier {
  submissionId: string;
  key: string;
  value: number;
  unit: string | null;
  /** The usual value of this question in this unit. */
  usual: number;
  /** Divide by this (1000 = kg written in a ton question); <1 = multiply. */
  factor: number;
}

const OUTLIER_RATIO = 20;
const MIN_SAMPLE = 8;

/**
 * Numbers far off the usual answer of the same question in the same unit —
 * 20× bigger or smaller than the median of at least 8 answers. The factor is
 * the nearest power of 1000 (kg ↔ ton, g ↔ kg), or of 10 when that is closer.
 */
export function findOutliers(
  rows: { id: string; payload: Record<string, unknown> }[],
  fields: OpsFieldDefinition[],
): Outlier[] {
  const map = fieldsByKey(fields);
  const groups = new Map<
    string,
    { id: string; key: string; value: number; unit: string | null }[]
  >();
  for (const r of rows) {
    for (const [key, raw] of Object.entries(r.payload ?? {})) {
      if (isInternal(key)) continue;
      const f = fieldOf(map, key);
      if (!f || !NUMERIC.has(f.type)) continue;
      const value = parseFormNumber(raw);
      if (!Number.isFinite(value) || value <= 0) continue;
      const units = parseNumericUnits(f.unit);
      const picked = String(r.payload[numericUnitAnswerKey(key)] ?? '').trim();
      const unit = picked || units[0] || null;
      const g = `${f.key}|${unit ?? ''}`;
      groups.set(g, [...(groups.get(g) ?? []), { id: r.id, key, value, unit }]);
    }
  }
  const out: Outlier[] = [];
  for (const list of groups.values()) {
    if (list.length < MIN_SAMPLE) continue;
    const sorted = list.map((x) => x.value).sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    const usual =
      sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    if (!(usual > 0)) continue;
    for (const x of list) {
      const ratio = x.value / usual;
      if (ratio < OUTLIER_RATIO && ratio > 1 / OUTLIER_RATIO) continue;
      const exp = Math.log10(ratio);
      const by1000 = Math.round(exp / 3) * 3;
      const by10 = Math.round(exp);
      const power = Math.abs(exp - by1000) <= 0.5 ? by1000 : by10;
      out.push({
        submissionId: x.id,
        key: x.key,
        value: x.value,
        unit: x.unit,
        usual: Math.round(usual * 1000) / 1000,
        factor: 10 ** power,
      });
    }
  }
  return out;
}

/** A number divided by the factor, without float dust (18670 / 1000 = 18.67). */
export function scaled(value: number, factor: number): number {
  return Number((value / factor).toPrecision(12));
}
